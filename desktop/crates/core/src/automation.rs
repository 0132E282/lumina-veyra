//! Automation rules: versioned, allowlisted actions only (render / prepare / schedule), DAG with depth
//! limit, event de-duplication, loop guard, dry-run that performs NO executor call and NO write.
//! There is no action that sends chat/email, runs a shell or writes SQL.

use lumina_veyra_store::rusqlite::params;
use lumina_veyra_store::{Store, StoreError};

pub const MAX_ACTIONS: usize = 10;
pub const MAX_DEPTH: usize = 5;
pub const MAX_EVENT_CHAIN: u8 = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Render,
    PrepareTargets,
    Schedule,
}

impl Action {
    pub fn name(self) -> &'static str {
        match self { Action::Render => "render", Action::PrepareTargets => "prepare_targets", Action::Schedule => "schedule" }
    }
}

#[derive(Debug, Clone)]
pub struct Rule {
    pub id: String,
    pub version: i64,
    pub enabled: bool,
    pub trigger: String,
    /// (action, indexes of actions that must finish first)
    pub steps: Vec<(Action, Vec<usize>)>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum RuleError {
    TooManyActions,
    Cycle,
    TooDeep,
    BadDependency,
    TriggerEmpty,
    Store(String),
}

pub fn validate(rule: &Rule) -> Result<(), RuleError> {
    if rule.trigger.trim().is_empty() { return Err(RuleError::TriggerEmpty) }
    let n = rule.steps.len();
    if n > MAX_ACTIONS { return Err(RuleError::TooManyActions) }
    if rule.steps.iter().any(|(_, deps)| deps.iter().any(|d| *d >= n)) { return Err(RuleError::BadDependency) }
    // depth via memoized DFS with cycle detection
    fn depth(i: usize, steps: &[(Action, Vec<usize>)], memo: &mut Vec<Option<usize>>, stack: &mut Vec<bool>) -> Result<usize, RuleError> {
        if stack[i] { return Err(RuleError::Cycle) }
        if let Some(d) = memo[i] { return Ok(d) }
        stack[i] = true;
        let mut best = 0;
        for &d in &steps[i].1 { best = best.max(depth(d, steps, memo, stack)?) }
        stack[i] = false;
        memo[i] = Some(best + 1);
        Ok(best + 1)
    }
    let (mut memo, mut stack) = (vec![None; n], vec![false; n]);
    for i in 0..n {
        if depth(i, &rule.steps, &mut memo, &mut stack)? > MAX_DEPTH { return Err(RuleError::TooDeep) }
    }
    Ok(())
}

/// Saves a new immutable rule version (version must be previous + 1 or 1).
pub fn save_rule(store: &Store, rule: &Rule) -> Result<(), RuleError> {
    validate(rule)?;
    let actions = format!("[{}]", rule.steps.iter().map(|(a, _)| format!("\"{}\"", a.name())).collect::<Vec<_>>().join(","));
    store
        .with_tx(|tx| {
            let prev: i64 = tx.query_row("SELECT COALESCE(MAX(version),0) FROM automation_rules WHERE id=?1", [&rule.id], |r| r.get(0))?;
            if rule.version != prev + 1 { return Ok(Err(RuleError::BadDependency)); }
            tx.execute(
                "INSERT INTO automation_rules (id, version, enabled, trigger_json, actions_json) VALUES (?1,?2,?3,json_object('event',?4),?5)",
                params![rule.id, rule.version, rule.enabled as i64, rule.trigger, actions],
            )?;
            Ok(Ok(()))
        })
        .map_err(|e| RuleError::Store(e.to_string()))?
}

#[derive(Debug, Clone)]
pub struct Event {
    pub id: String,
    pub kind: String,
    /// Rule that produced this event, if any (loop guard).
    pub origin_rule: Option<String>,
    pub chain_depth: u8,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ActionError {
    RenderFailed,
    GrantRevoked,
    /// Target already published: never publish again.
    AlreadyPublished,
}

pub trait Executor {
    fn run(&self, action: Action, rule_id: &str) -> Result<(), ActionError>;
}

#[derive(Debug, PartialEq, Eq)]
pub enum RunState {
    /// Dry-run: what would run, in order. Nothing executed or written.
    Planned(Vec<&'static str>),
    Done,
    Failed { at: &'static str },
    Blocked { at: &'static str },
    SkippedDuplicate,
    SkippedLoop,
}

fn order(rule: &Rule) -> Vec<usize> {
    // Kahn topological order (rule already validated acyclic).
    let n = rule.steps.len();
    let mut done = vec![false; n];
    let mut out = vec![];
    while out.len() < n {
        for i in 0..n {
            if !done[i] && rule.steps[i].1.iter().all(|d| done[*d]) { done[i] = true; out.push(i); }
        }
    }
    out
}

/// Evaluates all enabled latest-version rules for `event`.
pub fn handle_event(store: &Store, rules: &[Rule], event: &Event, dry_run: bool, exec: &dyn Executor) -> Result<Vec<(String, RunState)>, StoreError> {
    let mut results = vec![];
    for rule in rules.iter().filter(|r| r.enabled && r.trigger == event.kind) {
        if event.origin_rule.as_deref() == Some(rule.id.as_str()) || event.chain_depth > MAX_EVENT_CHAIN {
            results.push((rule.id.clone(), RunState::SkippedLoop));
            continue;
        }
        let ord = order(rule);
        if dry_run {
            results.push((rule.id.clone(), RunState::Planned(ord.iter().map(|&i| rule.steps[i].0.name()).collect())));
            continue;
        }
        let fresh = store.with_tx(|tx| {
            let n = tx.execute(
                "INSERT OR IGNORE INTO automation_runs (id, rule_id, rule_version, event_id, state) VALUES (?1,?2,?3,?4,'running')",
                params![format!("{}:{}:{}", rule.id, rule.version, event.id), rule.id, rule.version, event.id],
            )?;
            Ok(n == 1)
        })?;
        if !fresh {
            results.push((rule.id.clone(), RunState::SkippedDuplicate));
            continue;
        }
        let mut state = RunState::Done;
        for i in ord {
            let action = rule.steps[i].0;
            match exec.run(action, &rule.id) {
                Ok(()) => {}
                Err(ActionError::AlreadyPublished) => {} // idempotent: skip, not an error
                Err(ActionError::RenderFailed) => { state = RunState::Failed { at: action.name() }; break; }
                Err(ActionError::GrantRevoked) => { state = RunState::Blocked { at: action.name() }; break; }
            }
        }
        let label = match &state { RunState::Done => "done", RunState::Failed { .. } => "failed", _ => "blocked" };
        store.with_tx(|tx| {
            tx.execute("UPDATE automation_runs SET state=?1 WHERE id=?2", params![label, format!("{}:{}:{}", rule.id, rule.version, event.id)])?;
            tx.execute(
                "INSERT INTO audit_events (id, occurred_at, actor_kind, action, resource_kind, resource_id, outcome) VALUES (?1, 0, 'automation', ?2, 'rule', ?3, ?4)",
                params![format!("audit:{}:{}:{}", rule.id, rule.version, event.id), format!("run:{}", event.kind), rule.id, label],
            )?;
            Ok(())
        })?;
        results.push((rule.id.clone(), state));
    }
    Ok(results)
}
