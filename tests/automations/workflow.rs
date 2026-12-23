//! Automation fixtures (TASK-027) with a mock executor; nothing is rendered or published.
use lumina_veyra_core::automation::*;
use lumina_veyra_store::Store;
use std::cell::RefCell;

#[derive(Default)]
struct Mock {
    calls: RefCell<Vec<&'static str>>,
    fail_render: bool,
    revoked: bool,
    published: bool,
}
impl Executor for Mock {
    fn run(&self, a: Action, _: &str) -> Result<(), ActionError> {
        self.calls.borrow_mut().push(a.name());
        match a {
            Action::Render if self.fail_render => Err(ActionError::RenderFailed),
            Action::Schedule if self.revoked => Err(ActionError::GrantRevoked),
            Action::Schedule if self.published => Err(ActionError::AlreadyPublished),
            _ => Ok(()),
        }
    }
}

fn rule(id: &str) -> Rule {
    Rule { id: id.into(), version: 1, enabled: true, trigger: "render.completed".into(), steps: vec![(Action::Render, vec![]), (Action::PrepareTargets, vec![0]), (Action::Schedule, vec![1])] }
}
fn ev(id: &str) -> Event { Event { id: id.into(), kind: "render.completed".into(), origin_rule: None, chain_depth: 0 } }

#[test]
fn validation_rejects_cycles_depth_and_bad_deps() {
    let mut r = rule("r");
    r.steps[0].1 = vec![2];
    assert_eq!(validate(&r), Err(RuleError::Cycle));
    let mut r = rule("r");
    r.steps[0].1 = vec![9];
    assert_eq!(validate(&r), Err(RuleError::BadDependency));
    let deep = Rule { steps: (0..6).map(|i| (Action::Render, if i == 0 { vec![] } else { vec![i - 1] })).collect(), ..rule("r") };
    assert_eq!(validate(&deep), Err(RuleError::TooDeep));
    let many = Rule { steps: (0..11).map(|_| (Action::Render, vec![])).collect(), ..rule("r") };
    assert_eq!(validate(&many), Err(RuleError::TooManyActions));
    assert!(validate(&rule("r")).is_ok());
}

#[test]
fn dry_run_calls_nothing_and_writes_nothing() {
    let s = Store::open_in_memory().unwrap();
    let m = Mock::default();
    let out = handle_event(&s, &[rule("r")], &ev("e1"), true, &m).unwrap();
    assert_eq!(out[0].1, RunState::Planned(vec!["render", "prepare_targets", "schedule"]));
    assert!(m.calls.borrow().is_empty());
    let n: i64 = s.with_conn(|c| Ok(c.query_row("SELECT COUNT(*) FROM automation_runs", [], |r| r.get(0))?)).unwrap();
    assert_eq!(n, 0);
}

#[test]
fn replayed_event_runs_once_and_versions_are_sequential() {
    let s = Store::open_in_memory().unwrap();
    save_rule(&s, &rule("r")).unwrap();
    assert_eq!(save_rule(&s, &rule("r")), Err(RuleError::BadDependency), "version must advance");
    let m = Mock::default();
    assert_eq!(handle_event(&s, &[rule("r")], &ev("e1"), false, &m).unwrap()[0].1, RunState::Done);
    assert_eq!(handle_event(&s, &[rule("r")], &ev("e1"), false, &m).unwrap()[0].1, RunState::SkippedDuplicate);
    assert_eq!(m.calls.borrow().len(), 3, "second delivery executed nothing");
    let audit: i64 = s.with_conn(|c| Ok(c.query_row("SELECT COUNT(*) FROM audit_events", [], |r| r.get(0))?)).unwrap();
    assert_eq!(audit, 1);
}

#[test]
fn loop_guard_failed_render_revoked_grant_and_already_published() {
    let s = Store::open_in_memory().unwrap();
    save_rule(&s, &rule("r")).unwrap(); // runs reference a persisted rule version (FK)
    let m = Mock::default();
    let looped = Event { origin_rule: Some("r".into()), ..ev("e2") };
    assert_eq!(handle_event(&s, &[rule("r")], &looped, false, &m).unwrap()[0].1, RunState::SkippedLoop);
    let deep = Event { chain_depth: 4, ..ev("e3") };
    assert_eq!(handle_event(&s, &[rule("r")], &deep, false, &m).unwrap()[0].1, RunState::SkippedLoop);
    assert!(m.calls.borrow().is_empty());

    let m = Mock { fail_render: true, ..Default::default() };
    assert_eq!(handle_event(&s, &[rule("r")], &ev("e4"), false, &m).unwrap()[0].1, RunState::Failed { at: "render" });
    assert_eq!(*m.calls.borrow(), vec!["render"], "later steps not run after failed render");

    let m = Mock { revoked: true, ..Default::default() };
    assert_eq!(handle_event(&s, &[rule("r")], &ev("e5"), false, &m).unwrap()[0].1, RunState::Blocked { at: "schedule" });

    let m = Mock { published: true, ..Default::default() };
    assert_eq!(handle_event(&s, &[rule("r")], &ev("e6"), false, &m).unwrap()[0].1, RunState::Done, "already published target is skipped, not republished");
    let mut off = rule("off");
    off.enabled = false;
    assert!(handle_event(&s, &[off], &ev("e7"), false, &m).unwrap().is_empty());
}
