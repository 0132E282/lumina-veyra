//! Contract tests against the fake provider (TST fixtures for TASK-005). Mock evidence only.
use lumina_veyra_connectors::contracts::*;
use lumina_veyra_store::{Store, StoreError};

fn store() -> Store {
    let s = Store::open_in_memory().unwrap();
    s.insert_account("a1", "fake", "email", "u1", "One").unwrap();
    s.insert_account("a2", "fake", "email", "u2", "Two").unwrap();
    s
}

fn conv(id: &str) -> RemoteConversation {
    RemoteConversation { remote_id: id.into(), subject: Some("s".into()), last_activity_at: 1, unread: None }
}
fn msg(id: &str, c: &str) -> RemoteMessage {
    RemoteMessage { remote_id: id.into(), conversation_remote_id: c.into(), text: "t".into(), remote_at: 1 }
}
fn page(acc: &str, c: Vec<RemoteConversation>, m: Vec<RemoteMessage>, next: &str, complete: bool) -> RemotePage {
    RemotePage { account_id: acc.into(), conversations: c, messages: m, tombstones: vec![], next_cursor: Some(next.into()), is_complete: complete }
}
#[test]
fn pagination_cursor_and_replay_are_idempotent() {
    let s = store();
    let mut p = FakeProvider::default();
    p.pages.insert("".into(), page("a1", vec![conv("c1")], vec![msg("m1", "c1")], "p2", false));
    p.pages.insert("p2".into(), page("a1", vec![], vec![msg("m2", "c1")], "p3", true));
    assert_eq!(sync_once(&s, &p, "a1", "inbox", 1).unwrap(), SyncOutcome::Applied { more: true });
    assert_eq!(s.sync_cursor("a1", "inbox").unwrap().as_deref(), Some("p2"));
    // Provider replays the same remote events for the same cursor (e.g. redelivery).
    let mut replay = FakeProvider::default();
    replay.pages.insert("p2".into(), p.pages["p2"].clone());
    assert_eq!(sync_once(&s, &replay, "a1", "inbox", 2).unwrap(), SyncOutcome::Applied { more: false });
    assert_eq!(s.sync_cursor("a1", "inbox").unwrap().as_deref(), Some("p3"));
    assert_eq!(s.message_count("a1").unwrap(), 2, "replayed events upsert, never duplicate");
    // Replaying the first page for a cursor that already moved on is not applied twice.
    let mut stale = FakeProvider::default();
    stale.pages.insert("p3".into(), page("a1", vec![conv("c1")], vec![msg("m1", "c1"), msg("m2", "c1")], "p3", true));
    sync_once(&s, &stale, "a1", "inbox", 5).unwrap();
    assert_eq!(s.message_count("a1").unwrap(), 2);
}

#[test]
fn tombstone_deletes_only_within_the_syncing_account() {
    let s = store();
    let mut p = FakeProvider::default();
    p.pages.insert("".into(), page("a1", vec![conv("c1")], vec![msg("m1", "c1")], "x", true));
    sync_once(&s, &p, "a1", "inbox", 1).unwrap();
    let mut q = FakeProvider::default();
    q.pages.insert("".into(), page("a2", vec![conv("c1")], vec![msg("m1", "c1")], "x", true));
    sync_once(&s, &q, "a2", "inbox", 1).unwrap();
    let mut t = FakeProvider::default();
    let mut tp = page("a1", vec![], vec![], "y", true);
    tp.tombstones = vec!["m1".into()];
    t.pages.insert("x".into(), tp);
    sync_once(&s, &t, "a1", "inbox", 9).unwrap();
    assert_eq!(s.deleted_message_count("a1").unwrap(), 1);
    assert_eq!(s.deleted_message_count("a2").unwrap(), 0, "same remote id in another account is untouched");
}

#[test]
fn http_faults_do_not_advance_cursor_and_map_to_states() {
    let s = store();
    let mut p = FakeProvider::default();
    p.pages.insert("".into(), page("a1", vec![conv("c1")], vec![], "n1", true));
    s.set_account_state("a1", "connected", Some("ref")).unwrap();

    p.inject(ProviderError::Unauthorized);
    assert_eq!(sync_once(&s, &p, "a1", "inbox", 1).unwrap(), SyncOutcome::ReauthRequired);
    assert_eq!(s.account_state("a1").unwrap(), "reauth_required");
    assert_eq!(s.account_secret_ref("a1").unwrap().as_deref(), Some("ref"));

    p.inject(ProviderError::RateLimited { retry_after_ms: 1500 });
    assert_eq!(sync_once(&s, &p, "a1", "inbox", 2).unwrap(), SyncOutcome::RateLimited { retry_after_ms: 1500 });

    p.inject(ProviderError::Timeout);
    assert_eq!(sync_once(&s, &p, "a1", "inbox", 3).unwrap(), SyncOutcome::RetryLater);

    p.inject(ProviderError::Forbidden);
    assert_eq!(sync_once(&s, &p, "a1", "inbox", 4).unwrap(), SyncOutcome::Forbidden);
    assert_eq!(s.capability("a1", "read_messages").unwrap().unwrap().0, "unsupported");

    assert_eq!(s.sync_cursor("a1", "inbox").unwrap(), None, "no fault advanced the cursor");
    assert_eq!(sync_once(&s, &p, "a1", "inbox", 5).unwrap(), SyncOutcome::Applied { more: false });
    assert_eq!(s.sync_cursor("a1", "inbox").unwrap().as_deref(), Some("n1"));
}

#[test]
fn send_timeout_is_unknown_then_reconciled_without_blind_retry() {
    let mut p = FakeProvider::default();
    p.timeout_after_commit = true;
    assert_eq!(send_once(&p, "idem-1", "hi"), SendOutcome::Unknown);
    assert_eq!(*p.send_calls.lock().unwrap(), 1, "unknown result must not trigger an automatic second send");
    assert_eq!(reconcile(&p, "idem-1"), ReconcileOutcome::Sent("remote-0".into()));
    assert_eq!(p.sent_count(), 1);
    // Reconcile without evidence -> needs review, still no resend.
    assert_eq!(reconcile(&p, "never-sent"), ReconcileOutcome::NeedsReview);
    assert_eq!(*p.send_calls.lock().unwrap(), 1);
}

#[test]
fn send_idempotency_and_safe_failures() {
    let p = FakeProvider::default();
    let a = send_once(&p, "k", "x");
    let b = send_once(&p, "k", "x");
    assert_eq!(a, b);
    assert_eq!(p.sent_count(), 1, "same idempotency key never creates a second remote message");
    p.inject(ProviderError::RateLimited { retry_after_ms: 10 });
    assert_eq!(send_once(&p, "k2", "x"), SendOutcome::FailedSafe(ProviderError::RateLimited { retry_after_ms: 10 }));
    assert_eq!(p.sent_count(), 1);
}

#[test]
fn account_isolation_wrong_account_items_are_rejected_atomically() {
    let s = store();
    let mut p = FakeProvider::default();
    // Connector bound to a2 returns items claiming a1.
    p.pages.insert("".into(), page("a1", vec![conv("c9")], vec![msg("m9", "c9")], "n", true));
    let err = sync_once(&s, &p, "a2", "inbox", 1).unwrap_err();
    assert!(matches!(err, StoreError::AccountMismatch), "{err}");
    assert_eq!(s.sync_cursor("a2", "inbox").unwrap(), None);
    assert_eq!(s.deleted_message_count("a1").unwrap(), 0);
}

#[test]
fn manifest_never_claims_real_provider_evidence() {
    let m: serde_json::Value = serde_json::from_str(include_str!("../fixtures/providers/manifest.json")).unwrap();
    for f in m["fixtures"].as_array().unwrap() {
        assert_eq!(f["evidenceKind"], "contract-mock", "{}", f["id"]);
    }
    for (_, v) in m["realAccountAcceptance"].as_object().unwrap() {
        assert_eq!(v, "Not Run");
    }
}
