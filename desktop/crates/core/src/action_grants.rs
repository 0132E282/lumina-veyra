//! Approval = grant + schedule + job intent in ONE transaction, bound to the exact target payload,
//! artifact and schedule hashes. Any later change yields a different hash and the grant stops verifying.

use crate::post_validation::{validate_target_tx, TargetIssue};
use crate::posts::payload_hash_tx;
use lumina_veyra_store::rusqlite::{params, OptionalExtension, Transaction};
use lumina_veyra_store::{sha256_hex, Store};

#[derive(Debug, Clone)]
pub struct ScheduleRequest {
    pub grant_id: String,
    pub schedule_id: String,
    pub job_id: String,
    pub target_id: String,
    pub due_at_utc: i64,
    pub timezone: String,
    pub wall_time: String,
    /// "local" (this app dispatches) or "remote" (provider schedules). Exactly one authority.
    pub execution_mode: String,
    /// "run_once" or "skip"
    pub misfire_policy: String,
    pub expires_at: i64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum GrantError {
    Invalid(Vec<TargetIssue>),
    BadState(String),
    ScheduleExists,
    BadMode,
    Store(String),
}

#[derive(Debug, PartialEq, Eq)]
pub enum GrantCheck {
    Valid,
    Revoked,
    Expired,
    PayloadChanged,
    ScheduleChanged,
    NotFound,
}

pub fn schedule_hash(due: i64, tz: &str, wall: &str, mode: &str, policy: &str) -> String {
    sha256_hex(format!("{due}|{tz}|{wall}|{mode}|{policy}").as_bytes())
}

fn db<T: std::fmt::Debug>(e: T) -> GrantError {
    GrantError::Store(format!("{e:?}"))
}

pub fn approve_schedule(store: &Store, r: &ScheduleRequest, now: i64) -> Result<(), GrantError> {
    if !matches!(r.execution_mode.as_str(), "local" | "remote") || !matches!(r.misfire_policy.as_str(), "run_once" | "skip") {
        return Err(GrantError::BadMode);
    }
    store
        .with_tx(|tx| Ok(approve_tx(tx, r, now)))
        .map_err(db)?
}

fn approve_tx(tx: &Transaction<'_>, r: &ScheduleRequest, now: i64) -> Result<(), GrantError> {
    let state: Option<String> = tx.query_row("SELECT state FROM post_targets WHERE id=?1", [&r.target_id], |e| e.get(0)).optional().map_err(db)?;
    match state.as_deref() {
        None => return Err(GrantError::Invalid(vec![TargetIssue::TargetNotFound])),
        Some("draft") | Some("ready") => {}
        Some(other) => return Err(GrantError::BadState(other.to_owned())),
    }
    let issues = validate_target_tx(tx, &r.target_id).map_err(db)?;
    if !issues.is_empty() {
        return Err(GrantError::Invalid(issues));
    }
    let payload = payload_hash_tx(tx, &r.target_id).map_err(db)?;
    let artifact: Option<String> = tx
        .query_row("SELECT g.settings_hash || ':' || g.project_revision_id FROM post_targets t JOIN render_artifacts g ON g.id=t.artifact_id WHERE t.id=?1", [&r.target_id], |e| e.get(0))
        .optional()
        .map_err(db)?;
    let sched = schedule_hash(r.due_at_utc, &r.timezone, &r.wall_time, &r.execution_mode, &r.misfire_policy);
    tx.execute(
        "INSERT INTO action_grants (id, action, target_id, revision_hash, artifact_hash, schedule_hash, expires_at) VALUES (?1,'publish',?2,?3,?4,?5,?6)",
        params![r.grant_id, r.target_id, payload, artifact, sched, r.expires_at],
    )
    .map_err(db)?;
    tx.execute(
        "INSERT INTO schedules (id, target_id, due_at_utc, timezone, wall_time, execution_mode, misfire_policy, grant_id) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
        params![r.schedule_id, r.target_id, r.due_at_utc, r.timezone, r.wall_time, r.execution_mode, r.misfire_policy, r.grant_id],
    )
    .map_err(|e| if e.to_string().contains("UNIQUE") { GrantError::ScheduleExists } else { db(e) })?;
    tx.execute("UPDATE post_targets SET state='scheduled' WHERE id=?1", [&r.target_id]).map_err(db)?;
    if r.execution_mode == "local" {
        tx.execute(
            "INSERT OR IGNORE INTO jobs (id, kind, resource_id, idempotency_key, run_after) VALUES (?1,'publish',?2,?3,?4)",
            params![r.job_id, r.target_id, format!("publish:{}:{}", r.target_id, r.schedule_id), r.due_at_utc],
        )
        .map_err(db)?;
    }
    let _ = now;
    Ok(())
}

pub fn verify_grant_tx(tx: &Transaction<'_>, grant_id: &str, now: i64) -> Result<GrantCheck, lumina_veyra_store::rusqlite::Error> {
    let g: Option<(String, String, Option<String>, Option<String>, i64, Option<i64>)> = tx
        .query_row("SELECT target_id, revision_hash, artifact_hash, schedule_hash, expires_at, revoked_at FROM action_grants WHERE id=?1", [grant_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
        .optional()?;
    let Some((target, rev_hash, art_hash, sched_hash, expires, revoked)) = g else { return Ok(GrantCheck::NotFound) };
    if revoked.is_some() {
        return Ok(GrantCheck::Revoked);
    }
    if now >= expires {
        return Ok(GrantCheck::Expired);
    }
    let current = payload_hash_tx(tx, &target).map_err(|_| lumina_veyra_store::rusqlite::Error::QueryReturnedNoRows)?;
    let current_art: Option<String> = tx
        .query_row("SELECT g.settings_hash || ':' || g.project_revision_id FROM post_targets t JOIN render_artifacts g ON g.id=t.artifact_id WHERE t.id=?1", [&target], |e| e.get(0))
        .optional()?;
    if current != rev_hash || current_art != art_hash {
        return Ok(GrantCheck::PayloadChanged);
    }
    let sched: Option<(i64, String, String, String, String)> = tx
        .query_row("SELECT due_at_utc, timezone, wall_time, execution_mode, misfire_policy FROM schedules WHERE grant_id=?1 AND state='active'", [grant_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
        .optional()?;
    match sched {
        Some((d, tz, w, m, p)) if Some(schedule_hash(d, &tz, &w, &m, &p)) == sched_hash => Ok(GrantCheck::Valid),
        _ => Ok(GrantCheck::ScheduleChanged),
    }
}

pub fn revoke(store: &Store, grant_id: &str, now: i64) -> Result<(), lumina_veyra_store::StoreError> {
    store.with_tx(|tx| {
        tx.execute("UPDATE action_grants SET revoked_at=?1 WHERE id=?2 AND revoked_at IS NULL", params![now, grant_id])?;
        Ok(())
    })
}
