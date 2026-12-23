//! Scheduler fixtures (TASK-022) with a MOCK publisher. No provider is contacted.
use lumina_veyra_core::action_grants::*;
use lumina_veyra_core::posts::*;
use lumina_veyra_core::post_validation::TargetIssue;
use lumina_veyra_core::scheduler::*;
use lumina_veyra_store::Store;
use std::cell::{Cell, RefCell};

struct Mock {
    result: RefCell<Vec<Result<String, PublishError>>>,
    calls: Cell<u32>,
}
impl Mock {
    fn new(r: Vec<Result<String, PublishError>>) -> Self { Mock { result: RefCell::new(r), calls: Cell::new(0) } }
}
impl Publisher for Mock {
    fn publish(&self, _t: &str, _k: &str) -> Result<String, PublishError> {
        self.calls.set(self.calls.get() + 1);
        self.result.borrow_mut().remove(0)
    }
}

const DUE: i64 = 1_000_000;

fn setup() -> (Scheduler, String) {
    let s = Store::open_in_memory().unwrap();
    s.insert_account("a1", "youtube", "channel", "u", "Ch").unwrap();
    s.set_account_state("a1", "connected", None).unwrap();
    s.upsert_capability("a1", "publish_video", "available", None, Some(1)).unwrap();
    s.create_project("p", "T", "opencut", "1", 1).unwrap();
    s.save_project_revision("p", 0, 1, "{}", &[], 1).unwrap();
    s.with_tx(|tx| { tx.execute("INSERT INTO render_artifacts (id, project_revision_id, settings_hash) VALUES ('art1','p:1','h1')", [])?; Ok(()) }).unwrap();
    create_post(&s, "post", "T").unwrap();
    let t = TargetDraft { account_id: "a1".into(), destination_id: "chan".into(), variant_json: r#"{"visibility":"public"}"#.into(), artifact_id: Some("art1".into()) };
    let (_, ids) = save_revision(&s, "post", 0, "{}", &[t], 1).unwrap();
    (Scheduler::new(s), ids[0].clone())
}

fn req(target: &str, mode: &str, policy: &str) -> ScheduleRequest {
    ScheduleRequest { grant_id: "g1".into(), schedule_id: "s1".into(), job_id: "j1".into(), target_id: target.into(), due_at_utc: DUE, timezone: "Asia/Ho_Chi_Minh".into(), wall_time: "2026-12-12 09:00".into(), execution_mode: mode.into(), misfire_policy: policy.into(), expires_at: DUE * 10 }
}

fn tstate(s: &Scheduler, t: &str) -> String {
    s.store.with_conn(|c| Ok(c.query_row("SELECT state FROM post_targets WHERE id=?1", [t], |r| r.get(0))?)).unwrap()
}

#[test]
fn approval_is_atomic_validated_and_single_authority() {
    let (s, t) = setup();
    approve_schedule(&s.store, &req(&t, "local", "run_once"), 1).unwrap();
    assert_eq!(tstate(&s, &t), "scheduled");
    let mut again = req(&t, "local", "run_once");
    again.grant_id = "g2".into(); again.schedule_id = "s2".into();
    assert!(matches!(approve_schedule(&s.store, &again, 1), Err(GrantError::BadState(_))));
    assert!(matches!(approve_schedule(&s.store, &req(&t, "weird", "run_once"), 1), Err(GrantError::BadMode)));
    // Provider-side authority creates NO local job: local + remote cannot both fire.
    let (s2, t2) = setup();
    approve_schedule(&s2.store, &req(&t2, "remote", "run_once"), 1).unwrap();
    let jobs: i64 = s2.store.with_conn(|c| Ok(c.query_row("SELECT COUNT(*) FROM jobs", [], |r| r.get(0))?)).unwrap();
    assert_eq!(jobs, 0);
    let m = Mock::new(vec![]);
    assert_eq!(s2.run_one(DUE + 1, "w", &m).unwrap(), None);
    assert_eq!(m.calls.get(), 0);
}

#[test]
fn missing_account_visibility_or_capability_blocks_approval() {
    let (s, t) = setup();
    s.store.set_account_state("a1", "reauth_required", None).unwrap();
    s.store.upsert_capability("a1", "publish_video", "unverified", None, None).unwrap();
    match approve_schedule(&s.store, &req(&t, "local", "run_once"), 1) {
        Err(GrantError::Invalid(i)) => {
            assert!(i.contains(&TargetIssue::AccountNotConnected));
            assert!(i.contains(&TargetIssue::CapabilityUnavailable("unverified".into())));
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(tstate(&s, &t), "draft");
}

#[test]
fn happy_path_publishes_once_and_double_instance_cannot_double_publish() {
    let (s, t) = setup();
    approve_schedule(&s.store, &req(&t, "local", "run_once"), 1).unwrap();
    let m = Mock::new(vec![Ok("remote-1".into())]);
    assert_eq!(s.run_one(DUE - 1, "w1", &m).unwrap(), None, "not due yet");
    assert!(matches!(s.run_one(DUE, "w1", &m).unwrap(), Some(Outcome::Published { .. })));
    assert_eq!(s.run_one(DUE + 1, "w2", &m).unwrap(), None, "second instance finds nothing");
    assert_eq!(m.calls.get(), 1);
    assert_eq!(tstate(&s, &t), "published");
}

#[test]
fn crash_at_dispatch_becomes_unknown_and_is_never_republished() {
    let (s, t) = setup();
    approve_schedule(&s.store, &req(&t, "local", "run_once"), 1).unwrap();
    // Simulate: claimed + dispatch marker persisted, then process died (no result written).
    struct Crash;
    impl Publisher for Crash { fn publish(&self, _: &str, _: &str) -> Result<String, PublishError> { Err(PublishError::Unknown) } }
    // Use the real phase-1 by running with a publisher, then rewind job to 'running' as if the result tx never ran.
    s.run_one(DUE, "w1", &Crash).unwrap();
    s.store.with_tx(|tx| {
        tx.execute("UPDATE jobs SET state='running', lease_owner='w1', lease_until=?1", [DUE + 10])?;
        tx.execute("UPDATE job_attempts SET finished_at=NULL, outcome=NULL", [])?;
        tx.execute("UPDATE post_targets SET state='publishing'", [])?;
        Ok(())
    }).unwrap();
    assert_eq!(s.recover(DUE + 1_000_000).unwrap(), 1);
    assert_eq!(tstate(&s, &t), "unknown");
    let m = Mock::new(vec![Ok("dup".into())]);
    assert_eq!(s.run_one(DUE + 2_000_000, "w2", &m).unwrap(), None);
    assert_eq!(m.calls.get(), 0, "no blind republish after restart");
}

#[test]
fn http_style_failures_map_to_states_with_backoff() {
    let (s, t) = setup();
    approve_schedule(&s.store, &req(&t, "local", "run_once"), 1).unwrap();
    let m = Mock::new(vec![Err(PublishError::Unauthorized), ]);
    assert_eq!(s.run_one(DUE, "w", &m).unwrap(), Some(Outcome::WaitingAuth(t.clone())));
    assert_eq!(s.store.job_state("j1").unwrap().as_deref(), Some("waiting_auth"));
    // Rate limit then offline on a fresh fixture: exponential backoff, target back to retry_wait.
    let (s, t) = setup();
    approve_schedule(&s.store, &req(&t, "local", "run_once"), 1).unwrap();
    let m = Mock::new(vec![Err(PublishError::RateLimited), Err(PublishError::Offline), Ok("r".into())]);
    let Some(Outcome::Retry { run_after: r1, .. }) = s.run_one(DUE, "w", &m).unwrap() else { panic!() };
    assert_eq!(s.run_one(r1 - 1, "w", &m).unwrap(), None, "waits for backoff");
    let Some(Outcome::Retry { run_after: r2, .. }) = s.run_one(r1, "w", &m).unwrap() else { panic!() };
    assert!(r2 - r1 > r1 - DUE, "backoff grows");
    assert!(matches!(s.run_one(r2, "w", &m).unwrap(), Some(Outcome::Published { .. })));
    assert_eq!(m.calls.get(), 3);
}

#[test]
fn cancel_race_before_and_during_dispatch() {
    let (s, t) = setup();
    approve_schedule(&s.store, &req(&t, "local", "run_once"), 1).unwrap();
    assert_eq!(s.cancel(&t, DUE - 5).unwrap(), CancelOutcome::Cancelled);
    let m = Mock::new(vec![Ok("x".into())]);
    assert_eq!(s.run_one(DUE, "w", &m).unwrap(), None);
    assert_eq!(m.calls.get(), 0);
    assert_eq!(tstate(&s, &t), "cancelled");
    assert_eq!(s.cancel(&t, DUE).unwrap(), CancelOutcome::TooLate("cancelled".into()));

    // During dispatch: publisher cancels mid-flight; provider already committed -> published wins.
    let (s, t) = setup();
    approve_schedule(&s.store, &req(&t, "local", "run_once"), 1).unwrap();
    struct CancelMid<'a>(&'a Scheduler);
    impl Publisher for CancelMid<'_> {
        fn publish(&self, target: &str, _: &str) -> Result<String, PublishError> {
            assert_eq!(self.0.cancel(target, 5).unwrap(), CancelOutcome::Pending);
            Ok("committed".into())
        }
    }
    assert!(matches!(s.run_one(DUE, "w", &CancelMid(&s)).unwrap(), Some(Outcome::Published { .. })));
    assert_eq!(tstate(&s, &t), "published", "cancel never reports success after provider committed");
}

#[test]
fn payload_edit_invalidates_grant_and_misfire_policy_and_pause() {
    let (s, t) = setup();
    approve_schedule(&s.store, &req(&t, "local", "skip"), 1).unwrap();
    // Misfire: far past due with policy skip -> not published.
    let m = Mock::new(vec![Ok("x".into())]);
    assert_eq!(s.run_one(DUE + MISFIRE_GRACE_MS + 1, "w", &m).unwrap(), Some(Outcome::SkippedMisfire(t.clone())));
    assert_eq!(m.calls.get(), 0);

    // Tampering with the scheduled target's payload voids the grant.
    let (s, t) = setup();
    approve_schedule(&s.store, &req(&t, "local", "run_once"), 1).unwrap();
    s.store.with_tx(|tx| { tx.execute("UPDATE post_targets SET variant_json='{\"visibility\":\"private\"}'", [])?; Ok(()) }).unwrap();
    let m = Mock::new(vec![Ok("x".into())]);
    assert!(matches!(s.run_one(DUE, "w", &m).unwrap(), Some(Outcome::GrantInvalid(_))));
    assert_eq!(m.calls.get(), 0);

    // Paused scheduler (e.g. after restore) dispatches nothing.
    let (s, t) = setup();
    approve_schedule(&s.store, &req(&t, "local", "run_once"), 1).unwrap();
    s.set_paused(true).unwrap();
    let m = Mock::new(vec![Ok("x".into())]);
    assert_eq!(s.run_one(DUE, "w", &m).unwrap(), None);
    s.set_paused(false).unwrap();
    assert!(s.run_one(DUE, "w", &m).unwrap().is_some());
}

#[test]
fn clock_regression_is_ignored_and_timezone_dst_is_explicit() {
    let (s, t) = setup();
    approve_schedule(&s.store, &req(&t, "local", "run_once"), 1).unwrap();
    let m = Mock::new(vec![Ok("x".into())]);
    assert_eq!(s.run_one(DUE - 10, "w", &m).unwrap(), None);
    assert_eq!(s.run_one(DUE - 100_000, "w", &m).unwrap(), None, "clock went backwards: no dispatch");
    assert!(s.run_one(DUE, "w", &m).unwrap().is_some());

    // Vietnam has no DST: fixed +07:00.
    assert_eq!(wall_to_utc("2026-12-12 09:00", "Asia/Ho_Chi_Minh", None).unwrap(), 1_797_040_800_000);
    // US spring-forward gap and fall-back overlap.
    assert_eq!(wall_to_utc("2026-03-08 02:30", "America/New_York", None), Err(TzError::Nonexistent));
    let amb = wall_to_utc("2026-11-01 01:30", "America/New_York", None).unwrap_err();
    let TzError::Ambiguous { earlier_utc, later_utc } = amb else { panic!() };
    assert_eq!(later_utc - earlier_utc, 3_600_000);
    assert_eq!(wall_to_utc("2026-11-01 01:30", "America/New_York", Some(Fold::Later)).unwrap(), later_utc);
    assert_eq!(wall_to_utc("x", "America/New_York", None), Err(TzError::BadWallTime));
    assert_eq!(wall_to_utc("2026-01-01 00:00", "Mars/Base", None), Err(TzError::UnknownZone));
}
