//! Per-target validation against account state, verified capability, visibility and artifact.
//! Issues are reported per target so one bad target never hides or blocks reasons for another.

use lumina_veyra_store::rusqlite::{OptionalExtension, Transaction};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TargetIssue {
    TargetNotFound,
    AccountNotConnected,
    /// Capability is not `available` (unsupported or unverified), with the stored support value.
    CapabilityUnavailable(String),
    VisibilityMissing,
    ArtifactMissing,
}

pub const PUBLISH_CAPABILITY: &str = "publish_video";

pub fn validate_target_tx(tx: &Transaction<'_>, target_id: &str) -> Result<Vec<TargetIssue>, lumina_veyra_store::rusqlite::Error> {
    let row: Option<(String, Option<String>, Option<String>)> = tx
        .query_row(
            "SELECT account_id, json_extract(variant_json,'$.visibility'), artifact_id FROM post_targets WHERE id=?1",
            [target_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((account, visibility, artifact)) = row else { return Ok(vec![TargetIssue::TargetNotFound]) };
    let mut issues = Vec::new();
    let state: Option<String> = tx.query_row("SELECT state FROM accounts WHERE id=?1", [&account], |r| r.get(0)).optional()?;
    if !matches!(state.as_deref(), Some("connected") | Some("syncing")) {
        issues.push(TargetIssue::AccountNotConnected);
    }
    let cap: Option<String> = tx
        .query_row("SELECT support FROM account_capabilities WHERE account_id=?1 AND capability=?2", [&account, PUBLISH_CAPABILITY], |r| r.get(0))
        .optional()?;
    match cap.as_deref() {
        Some("available") => {}
        other => issues.push(TargetIssue::CapabilityUnavailable(other.unwrap_or("unverified").to_owned())),
    }
    if !matches!(visibility.as_deref(), Some("public") | Some("unlisted") | Some("private")) {
        issues.push(TargetIssue::VisibilityMissing);
    }
    if artifact.is_none() {
        issues.push(TargetIssue::ArtifactMissing);
    }
    Ok(issues)
}
