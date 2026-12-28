//! Outbox: confirmation snapshot hash, immutable send intent (one per draft revision) and the
//! unknown -> reconcile state machine. `unknown` can never go back to a send; only reconcile.

use lumina_veyra_store::{sha256_hex, Store, StoreError};
use lumina_veyra_store::rusqlite::{params, OptionalExtension};

#[derive(Debug, PartialEq, Eq)]
pub enum OutboxError {
    NotFound,
    AccountMismatch,
    /// Draft changed after the user confirmed (or hash wrong): ask for a new confirmation.
    ConfirmationStale,
    InvalidTransition { from: String },
    Store(String),
}

impl From<StoreError> for OutboxError {
    fn from(e: StoreError) -> Self {
        match e {
            StoreError::NotFound => OutboxError::NotFound,
            other => OutboxError::Store(other.to_string()),
        }
    }
}
impl From<lumina_veyra_store::rusqlite::Error> for OutboxError {
    fn from(e: lumina_veyra_store::rusqlite::Error) -> Self {
        OutboxError::Store(e.to_string())
    }
}

/// What the user sees and confirms: account, recipients, body and the draft revision.
pub fn confirmation_hash(account_id: &str, draft_id: &str, revision: i64, recipients: &str, body: &str) -> String {
    sha256_hex(format!("{account_id}\u{1f}{draft_id}\u{1f}{revision}\u{1f}{recipients}\u{1f}{body}").as_bytes())
}

/// Current confirmation for a draft (the UI displays the snapshot, then echoes this hash back on send).
pub fn current_confirmation(store: &Store, draft_id: &str) -> Result<(i64, String), OutboxError> {
    store.with_conn(|c| {
        let row: Option<(String, i64, String, String)> = c
            .query_row("SELECT account_id, revision, recipients, body FROM drafts WHERE id=?1", [draft_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .optional()?;
        let (a, rev, rec, body) = row.ok_or(StoreError::NotFound)?;
        Ok((rev, confirmation_hash(&a, draft_id, rev, &rec, &body)))
    })
    .map_err(Into::into)
}

/// Creates the outbox intent for the CURRENT draft revision. Idempotent: double click or retry
/// of the same revision returns the existing operation (created=false).
pub fn queue_send(store: &Store, op_id: &str, draft_id: &str, account_id: &str, confirmed_hash: &str) -> Result<(String, bool), OutboxError> {
    store
        .with_tx(|tx| {
            let row: Option<(String, i64, String, String)> = tx
                .query_row("SELECT account_id, revision, recipients, body FROM drafts WHERE id=?1", [draft_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
                .optional()?;
            let Some((owner, rev, rec, body)) = row else { return Ok(Err(OutboxError::NotFound)) };
            if owner != account_id {
                return Ok(Err(OutboxError::AccountMismatch));
            }
            if confirmation_hash(&owner, draft_id, rev, &rec, &body) != confirmed_hash {
                return Ok(Err(OutboxError::ConfirmationStale));
            }
            let key = format!("send:{draft_id}:{rev}");
            let inserted = tx.execute(
                "INSERT OR IGNORE INTO outbox_operations (id, account_id, draft_id, draft_revision, idempotency_key, snapshot_json)
                 VALUES (?1,?2,?3,?4,?5, json_object('accountId',?2,'recipients',?6,'body',?7,'revision',?4))",
                params![op_id, owner, draft_id, rev, key, rec, body],
            )?;
            let id: String = tx.query_row("SELECT id FROM outbox_operations WHERE idempotency_key=?1", [&key], |r| r.get(0))?;
            Ok(Ok((id, inserted == 1)))
        })?
}

fn transition(store: &Store, op_id: &str, from: &[&str], to: &str, set_dispatched: Option<i64>, remote_id: Option<&str>) -> Result<(), OutboxError> {
    store
        .with_tx(|tx| {
            let cur: Option<String> = tx.query_row("SELECT state FROM outbox_operations WHERE id=?1", [op_id], |r| r.get(0)).optional()?;
            let Some(cur) = cur else { return Ok(Err(OutboxError::NotFound)) };
            if !from.contains(&cur.as_str()) {
                return Ok(Err(OutboxError::InvalidTransition { from: cur }));
            }
            tx.execute(
                "UPDATE outbox_operations SET state=?1, dispatched_at=COALESCE(?2, dispatched_at), remote_id=COALESCE(?3, remote_id) WHERE id=?4 AND state=?5",
                params![to, set_dispatched, remote_id, op_id, cur],
            )?;
            Ok(Ok(()))
        })?
}

/// Must be persisted BEFORE the network call; a crash after this means the result is unknown.
pub fn begin_dispatch(store: &Store, op_id: &str, now: i64) -> Result<(), OutboxError> {
    transition(store, op_id, &["queued", "retry_wait"], "dispatching", Some(now), None)
}
pub fn mark_sent(store: &Store, op_id: &str, remote_id: &str) -> Result<(), OutboxError> {
    transition(store, op_id, &["dispatching", "reconciling"], "sent", None, Some(remote_id))
}
/// Only for failures that definitely happened before the provider accepted anything.
pub fn mark_failed_safe(store: &Store, op_id: &str) -> Result<(), OutboxError> {
    transition(store, op_id, &["dispatching"], "retry_wait", None, None)
}
/// Timeout/crash after dispatch started.
pub fn mark_unknown(store: &Store, op_id: &str) -> Result<(), OutboxError> {
    transition(store, op_id, &["dispatching"], "unknown", None, None)
}
pub fn begin_reconcile(store: &Store, op_id: &str) -> Result<(), OutboxError> {
    transition(store, op_id, &["unknown"], "reconciling", None, None)
}
pub fn needs_review(store: &Store, op_id: &str) -> Result<(), OutboxError> {
    transition(store, op_id, &["reconciling"], "needs_review", None, None)
}

pub const MAX_ATTACHMENT_BYTES: i64 = 25 * 1024 * 1024;
const BLOCKED_EXT: [&str; 12] = ["exe", "bat", "cmd", "com", "scr", "js", "vbs", "msi", "jar", "dll", "ps1", "lnk"];

#[derive(Debug, PartialEq, Eq)]
pub enum AttachmentIssue {
    TooLarge,
    BlockedType,
    BadName,
}

pub fn validate_attachment(name: &str, size: i64) -> Result<(), AttachmentIssue> {
    if name.is_empty() || name.contains(['/', '\\', '\0', '\r', '\n']) || name == "." || name == ".." {
        return Err(AttachmentIssue::BadName);
    }
    if size < 0 || size > MAX_ATTACHMENT_BYTES {
        return Err(AttachmentIssue::TooLarge);
    }
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    if name.contains('.') && BLOCKED_EXT.contains(&ext.as_str()) {
        return Err(AttachmentIssue::BlockedType);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> Store {
        let s = Store::open_in_memory().unwrap();
        s.insert_account("a1", "gmail", "email", "u1", "One").unwrap();
        s.insert_account("a2", "gmail", "email", "u2", "Two").unwrap();
        s.create_draft("d1", "a1", "hello", 1).unwrap();
        s
    }

    #[test]
    fn double_click_creates_single_intent_and_snapshot_is_immutable() {
        let s = setup();
        let (_, h) = current_confirmation(&s, "d1").unwrap();
        let (id1, c1) = queue_send(&s, "op1", "d1", "a1", &h).unwrap();
        let (id2, c2) = queue_send(&s, "op2", "d1", "a1", &h).unwrap();
        assert!(c1 && !c2 && id1 == id2);
        let n = s.with_conn(|c| Ok(c.query_row("SELECT COUNT(*) FROM outbox_operations", [], |r| r.get::<_, i64>(0))?)).unwrap();
        assert_eq!(n, 1);
        let snap: String = s.with_conn(|c| Ok(c.query_row("SELECT snapshot_json FROM outbox_operations", [], |r| r.get(0))?)).unwrap();
        assert!(snap.contains("hello"));
        // Editing the draft later does not change the queued snapshot.
        s.save_draft("d1", "a1", 1, "changed", 2).unwrap();
        let snap2: String = s.with_conn(|c| Ok(c.query_row("SELECT snapshot_json FROM outbox_operations", [], |r| r.get(0))?)).unwrap();
        assert_eq!(snap, snap2);
    }

    #[test]
    fn revision_change_invalidates_confirmation_and_account_is_enforced() {
        let s = setup();
        let (_, h) = current_confirmation(&s, "d1").unwrap();
        s.save_draft("d1", "a1", 1, "edited after confirm", 2).unwrap();
        assert_eq!(queue_send(&s, "op", "d1", "a1", &h).unwrap_err(), OutboxError::ConfirmationStale);
        let (_, h2) = current_confirmation(&s, "d1").unwrap();
        assert_ne!(h, h2);
        assert_eq!(queue_send(&s, "op", "d1", "a2", &h2).unwrap_err(), OutboxError::AccountMismatch, "cannot silently switch account");
        assert!(queue_send(&s, "op", "d1", "a1", &h2).is_ok());
        assert_eq!(queue_send(&s, "op", "nope", "a1", &h2).unwrap_err(), OutboxError::NotFound);
    }

    #[test]
    fn timeout_after_dispatch_is_unknown_and_never_blindly_retried() {
        let s = setup();
        let (_, h) = current_confirmation(&s, "d1").unwrap();
        queue_send(&s, "op", "d1", "a1", &h).unwrap();
        begin_dispatch(&s, "op", 5).unwrap();
        assert!(matches!(begin_dispatch(&s, "op", 6), Err(OutboxError::InvalidTransition { .. })), "no double dispatch");
        mark_unknown(&s, "op").unwrap();
        assert!(matches!(begin_dispatch(&s, "op", 7), Err(OutboxError::InvalidTransition { from }) if from == "unknown"));
        assert!(matches!(mark_failed_safe(&s, "op"), Err(OutboxError::InvalidTransition { .. })));
        assert!(matches!(mark_sent(&s, "op", "r"), Err(OutboxError::InvalidTransition { .. })), "needs reconcile first");
        begin_reconcile(&s, "op").unwrap();
        mark_sent(&s, "op", "remote-1").unwrap();
        // alternate path
        s.create_draft("d2", "a1", "x", 1).unwrap();
        let (_, h) = current_confirmation(&s, "d2").unwrap();
        queue_send(&s, "op2", "d2", "a1", &h).unwrap();
        begin_dispatch(&s, "op2", 1).unwrap();
        mark_unknown(&s, "op2").unwrap();
        begin_reconcile(&s, "op2").unwrap();
        needs_review(&s, "op2").unwrap();
        assert!(begin_dispatch(&s, "op2", 2).is_err());
    }

    #[test]
    fn attachment_validation() {
        assert!(validate_attachment("báo cáo.pdf", 1000).is_ok());
        assert_eq!(validate_attachment("x.EXE", 1), Err(AttachmentIssue::BlockedType));
        assert_eq!(validate_attachment("../etc", 1), Err(AttachmentIssue::BadName));
        assert_eq!(validate_attachment("a.pdf", MAX_ATTACHMENT_BYTES + 1), Err(AttachmentIssue::TooLarge));
    }
}
