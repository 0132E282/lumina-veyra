//! Durable local scheduler. UTC due time + IANA timezone/wall time, grant verification before every
//! dispatch, `dispatching` persisted before the network call, unknown results never retried blindly,
//! cancel races and one execution authority per target (local XOR provider-side).

use crate::action_grants::{verify_grant_tx, GrantCheck};
use chrono::{LocalResult, NaiveDateTime, TimeZone};
use lumina_veyra_store::rusqlite::{params, OptionalExtension};
use lumina_veyra_store::{Store, StoreError};
use std::sync::Mutex;

pub const MISFIRE_GRACE_MS: i64 = 5 * 60 * 1000;
pub const LEASE_MS: i64 = 60 * 1000;
pub const MAX_BACKOFF_MS: i64 = 30 * 60 * 1000;

// ---- time zone conversion ----

#[derive(Debug, PartialEq, Eq)]
pub enum TzError {
    UnknownZone,
    BadWallTime,
    /// Wall time does not exist (DST spring-forward gap): the user must pick another time.
    Nonexistent,
    /// Wall time occurs twice (DST fall-back): the user must choose earlier/later.
    Ambiguous { earlier_utc: i64, later_utc: i64 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fold {
    Earlier,
    Later,
}

/// "YYYY-MM-DD HH:MM" in `tz` -> UTC epoch ms. Ambiguity is resolved only when `fold` is given.
pub fn wall_to_utc(wall: &str, tz: &str, fold: Option<Fold>) -> Result<i64, TzError> {
    let zone: chrono_tz::Tz = tz.parse().map_err(|_| TzError::UnknownZone)?;
    let naive = NaiveDateTime::parse_from_str(wall, "%Y-%m-%d %H:%M").map_err(|_| TzError::BadWallTime)?;
    match zone.from_local_datetime(&naive) {
        LocalResult::Single(t) => Ok(t.timestamp_millis()),
        LocalResult::None => Err(TzError::Nonexistent),
        LocalResult::Ambiguous(a, b) => resolve_fold(a.timestamp_millis(), b.timestamp_millis(), fold),
    }
}

fn resolve_fold(earlier_utc: i64, later_utc: i64, fold: Option<Fold>) -> Result<i64, TzError> {
    match fold {
        Some(Fold::Earlier) => Ok(earlier_utc),
        Some(Fold::Later) => Ok(later_utc),
        None => Err(TzError::Ambiguous { earlier_utc, later_utc }),
    }
}

// ---- dispatch ----

#[derive(Debug, PartialEq, Eq)]
pub enum PublishError {
    /// Definitely rejected before any publish happened.
    Rejected,
    Unauthorized,
    RateLimited,
    Offline,
    /// Request may have been processed.
    Unknown,
}

pub trait Publisher {
    fn publish(&self, target_id: &str, idempotency_key: &str) -> Result<String, PublishError>;
}

#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    Published { target_id: String, remote_id: String },
    SkippedMisfire(String),
    GrantInvalid(String),
    WaitingAuth(String),
    Retry { target_id: String, run_after: i64 },
    Unknown(String),
    Rejected(String),
    /// Cancelled or taken by another instance between claim and dispatch.
    Lost(String),
}

fn retry_state(cancel_pending: bool) -> &'static str {
    if cancel_pending {
        "cancelled"
    } else {
        "retry_wait"
    }
}
fn retry_error_code(error: &PublishError) -> &'static str {
    if *error == PublishError::RateLimited {
        "rate_limited"
    } else {
        "offline"
    }
}

pub struct Scheduler {
    pub store: Store,
    last_now: Mutex<i64>,
}

impl Scheduler {
    pub fn new(store: Store) -> Self {
        Scheduler { store, last_now: Mutex::new(i64::MIN) }
    }

    pub fn is_paused(&self) -> Result<bool, StoreError> {
        self.store.with_conn(|c| {
            let v: Option<String> = c.query_row("SELECT value_json FROM settings WHERE key='scheduler.paused'", [], |r| r.get(0)).optional()?;
            Ok(v.as_deref() == Some("true"))
        })
    }

    pub fn set_paused(&self, paused: bool) -> Result<(), StoreError> {
        self.store.with_tx(|tx| {
            tx.execute("INSERT INTO settings (key, schema_version, value_json) VALUES ('scheduler.paused',1,?1) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json", [if paused { "true" } else { "false" }])?;
            Ok(())
        })
    }

    /// After a restart: expired leases become queued (not dispatched) or unknown (dispatched);
    /// targets of unknown jobs are marked unknown so the UI shows "needs reconcile".
    pub fn recover(&self, now: i64) -> Result<usize, StoreError> {
        let n = self.store.recover_expired_leases(now)?;
        self.store.with_tx(|tx| {
            tx.execute("UPDATE post_targets SET state='unknown' WHERE state='publishing' AND id IN (SELECT resource_id FROM jobs WHERE kind='publish' AND state='unknown')", [])?;
            Ok(())
        })?;
        Ok(n)
    }

    /// Runs at most one due local job. Returns None when nothing is due, paused, or the clock went backwards.
    pub fn run_one(&self, now: i64, owner: &str, publisher: &dyn Publisher) -> Result<Option<Outcome>, StoreError> {
        {
            let mut last = self.last_now.lock().unwrap();
            if now < *last {
                return Ok(None); // clock regressed: do nothing rather than dispatch early/twice
            }
            *last = now;
        }
        if self.is_paused()? {
            return Ok(None);
        }
        let Some(job) = self.store.claim_next_job(now, owner, LEASE_MS)? else { return Ok(None) };
        if job.kind != "publish" {
            // Not ours: give it back untouched.
            self.store.with_tx(|tx| {
                tx.execute("UPDATE jobs SET state='queued', lease_owner=NULL, lease_until=NULL, attempt=attempt-1 WHERE id=?1", [&job.id])?;
                tx.execute("DELETE FROM job_attempts WHERE job_id=?1 AND attempt=?2", params![job.id, job.attempt])?;
                Ok(())
            })?;
            return Ok(None);
        }
        let target = job.resource_id.clone().unwrap_or_default();
        // Phase 1 (one tx): load schedule, verify grant + misfire, claim the target scheduled->publishing,
        // persist dispatch marker. No network inside.
        enum Phase { Go(String), Done(Outcome) }
        let phase = self.store.with_tx(|tx| {
            let sched: Option<(String, i64, String, Option<String>)> = tx
                .query_row("SELECT id, due_at_utc, misfire_policy, grant_id FROM schedules WHERE target_id=?1 AND state='active' AND execution_mode='local'", [&target], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
                .optional()?;
            let finish = |state: &str, code: &str| -> Result<(), StoreError> {
                tx.execute("UPDATE jobs SET state=?1, lease_owner=NULL, lease_until=NULL WHERE id=?2", params![state, job.id])?;
                tx.execute("UPDATE job_attempts SET finished_at=?1, outcome=?2 WHERE job_id=?3 AND attempt=?4", params![now, code, job.id, job.attempt])?;
                Ok(())
            };
            let Some((sched_id, due, policy, grant)) = sched else {
                finish("cancelled", "no_active_schedule")?;
                return Ok(Phase::Done(Outcome::Lost(target.clone())));
            };
            let check = match &grant { Some(g) => verify_grant_tx(tx, g, now)?, None => GrantCheck::NotFound };
            if check != GrantCheck::Valid {
                finish("needs_review", "grant_invalid")?;
                return Ok(Phase::Done(Outcome::GrantInvalid(format!("{check:?}"))));
            }
            if now - due > MISFIRE_GRACE_MS && policy == "skip" {
                tx.execute("UPDATE schedules SET state='cancelled' WHERE id=?1", [&sched_id])?;
                tx.execute("UPDATE post_targets SET state='needs_review' WHERE id=?1 AND state='scheduled'", [&target])?;
                finish("cancelled", "misfire_skipped")?;
                return Ok(Phase::Done(Outcome::SkippedMisfire(target.clone())));
            }
            let moved = tx.execute("UPDATE post_targets SET state='publishing' WHERE id=?1 AND state IN ('scheduled','retry_wait')", [&target])?;
            if moved != 1 {
                finish("cancelled", "target_not_scheduled")?; // cancelled concurrently or owned by someone else
                return Ok(Phase::Done(Outcome::Lost(target.clone())));
            }
            tx.execute("UPDATE job_attempts SET dispatched_at=?1 WHERE job_id=?2 AND attempt=?3", params![now, job.id, job.attempt])?;
            Ok(Phase::Go(sched_id))
        })?;
        let sched_id = match phase {
            Phase::Done(o) => return Ok(Some(o)),
            Phase::Go(s) => s,
        };
        // Network call outside any transaction.
        let result = publisher.publish(&target, &format!("publish:{target}:{sched_id}"));
        let attempt = job.attempt;
        let outcome = self.store.with_tx(|tx| {
            let end = |job_state: &str, code: &str, run_after: Option<i64>| -> Result<(), StoreError> {
                tx.execute("UPDATE jobs SET state=?1, lease_owner=NULL, lease_until=NULL, run_after=COALESCE(?2, run_after) WHERE id=?3", params![job_state, run_after, job.id])?;
                tx.execute("UPDATE job_attempts SET finished_at=?1, outcome=?2, safe_error_code=?2 WHERE job_id=?3 AND attempt=?4", params![now, code, job.id, attempt])?;
                Ok(())
            };
            let cancel_pending: bool = tx.query_row("SELECT cancel_requested_at IS NOT NULL FROM jobs WHERE id=?1", [&job.id], |r| r.get(0))?;
            Ok(match result {
                Ok(remote) => {
                    tx.execute("UPDATE post_targets SET state='published', remote_id=?1 WHERE id=?2", params![remote, target])?;
                    tx.execute("UPDATE schedules SET state='completed' WHERE id=?1", [&sched_id])?;
                    end("succeeded", "ok", None)?;
                    Outcome::Published { target_id: target.clone(), remote_id: remote } // provider already committed even if cancel was requested
                }
                Err(PublishError::Unknown) => {
                    tx.execute("UPDATE post_targets SET state='unknown' WHERE id=?1", [&target])?;
                    end("unknown", "unknown", None)?;
                    Outcome::Unknown(target.clone())
                }
                Err(PublishError::Rejected) => {
                    tx.execute("UPDATE post_targets SET state='failed' WHERE id=?1", [&target])?;
                    end("failed", "rejected", None)?;
                    Outcome::Rejected(target.clone())
                }
                Err(PublishError::Unauthorized) => {
                    tx.execute("UPDATE post_targets SET state='retry_wait' WHERE id=?1", [&target])?;
                    end("waiting_auth", "unauthorized", None)?;
                    Outcome::WaitingAuth(target.clone())
                }
                Err(e @ (PublishError::RateLimited | PublishError::Offline)) => {
                    let backoff = (1000i64 << attempt.clamp(1, 20)).min(MAX_BACKOFF_MS);
                    let state = retry_state(cancel_pending);
                    tx.execute("UPDATE post_targets SET state=?1 WHERE id=?2", params![state, target])?;
                    end(state, retry_error_code(&e), Some(now + backoff))?;
                    Outcome::Retry { target_id: target.clone(), run_after: now + backoff }
                }
            })
        })?;
        Ok(Some(outcome))
    }

    /// Cancel before dispatch -> cancelled. During dispatch -> cancel_pending (outcome decides).
    pub fn cancel(&self, target_id: &str, now: i64) -> Result<CancelOutcome, StoreError> {
        self.store.with_tx(|tx| {
            let state: Option<String> = tx.query_row("SELECT state FROM post_targets WHERE id=?1", [target_id], |r| r.get(0)).optional()?;
            Ok(match state.as_deref() {
                Some("scheduled") | Some("retry_wait") => {
                    tx.execute("UPDATE post_targets SET state='cancelled' WHERE id=?1", [target_id])?;
                    tx.execute("UPDATE schedules SET state='cancelled' WHERE target_id=?1 AND state='active'", [target_id])?;
                    tx.execute("UPDATE jobs SET state='cancelled', lease_owner=NULL, lease_until=NULL, cancel_requested_at=?1 WHERE resource_id=?2 AND kind='publish' AND state IN ('queued','retry_wait','waiting_auth')", params![now, target_id])?;
                    CancelOutcome::Cancelled
                }
                Some("publishing") | Some("uploading") | Some("processing") => {
                    tx.execute("UPDATE post_targets SET state='cancel_pending' WHERE id=?1 AND state IN ('publishing','uploading','processing')", [target_id])?;
                    tx.execute("UPDATE jobs SET cancel_requested_at=?1 WHERE resource_id=?2 AND kind='publish' AND state='running'", params![now, target_id])?;
                    CancelOutcome::Pending
                }
                Some(other) => CancelOutcome::TooLate(other.to_owned()),
                None => CancelOutcome::NotFound,
            })
        })
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum CancelOutcome {
    Cancelled,
    /// A dispatch is in flight; the final state is decided by its result (may still be published).
    Pending,
    TooLate(String),
    NotFound,
}
