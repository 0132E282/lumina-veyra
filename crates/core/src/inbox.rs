//! Unified inbox read model: keyset pagination over (last_activity_at, id) with filters bound into
//! an opaque cursor. Reads DTO rows only; never calls a provider and never invents unread counts.

use lumina_veyra_store::{sha256_hex, Store, StoreError};
use lumina_veyra_store::rusqlite::{params_from_iter, types::Value};

pub const DEFAULT_LIMIT: usize = 50;
pub const MAX_LIMIT: usize = 200;
/// A last successful sync older than this is shown as stale.
pub const STALE_AFTER_MS: i64 = 15 * 60 * 1000;

#[derive(Debug, Clone, Default)]
pub struct InboxFilter {
    pub account_ids: Vec<String>,
    pub providers: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InboxRow {
    pub id: String,
    pub account_id: String,
    pub subject: Option<String>,
    pub last_activity_at: Option<i64>,
    /// None = unknown (provider unsupported/not loaded), never coerced to 0.
    pub unread_count: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountCoverage {
    pub account_id: String,
    pub account_state: String,
    pub last_success_at: Option<i64>,
    pub stale: bool,
    /// Backfill not finished: older history may be missing.
    pub partial_history: bool,
    /// Account cannot currently reach its provider (offline/reauth/paused...).
    pub unavailable: bool,
}

#[derive(Debug)]
pub struct InboxPage {
    pub rows: Vec<InboxRow>,
    pub next_cursor: Option<String>,
    pub coverage: Vec<AccountCoverage>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum InboxError {
    /// Cursor was issued for a different filter or is malformed.
    InvalidCursor,
    Store(String),
}

impl From<StoreError> for InboxError {
    fn from(e: StoreError) -> Self {
        InboxError::Store(e.to_string())
    }
}
impl From<lumina_veyra_store::rusqlite::Error> for InboxError {
    fn from(e: lumina_veyra_store::rusqlite::Error) -> Self {
        InboxError::Store(e.to_string())
    }
}

fn filter_hash(f: &InboxFilter) -> String {
    let mut a = f.account_ids.clone();
    let mut p = f.providers.clone();
    a.sort();
    p.sort();
    sha256_hex(format!("{a:?}|{p:?}").as_bytes())[..16].to_owned()
}

fn encode_cursor(f: &InboxFilter, ts: i64, id: &str) -> String {
    format!("v1.{}.{ts}.{id}", filter_hash(f))
}

fn decode_cursor(f: &InboxFilter, cursor: &str) -> Result<(i64, String), InboxError> {
    let mut it = cursor.splitn(4, '.');
    match (it.next(), it.next(), it.next(), it.next()) {
        (Some("v1"), Some(h), Some(ts), Some(id)) if h == filter_hash(f) => {
            Ok((ts.parse().map_err(|_| InboxError::InvalidCursor)?, id.to_owned()))
        }
        _ => Err(InboxError::InvalidCursor),
    }
}

pub fn list(store: &Store, filter: &InboxFilter, cursor: Option<&str>, limit: Option<usize>, now_ms: i64) -> Result<InboxPage, InboxError> {
    let limit = limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let after = cursor.map(|c| decode_cursor(filter, c)).transpose()?;
    let mut sql = String::from(
        "SELECT c.id, c.account_id, c.subject, c.last_activity_at, c.unread_count
         FROM conversations c JOIN accounts a ON a.id = c.account_id WHERE c.deleted_at IS NULL",
    );
    let mut args: Vec<Value> = Vec::new();
    for (col, values) in [("c.account_id", &filter.account_ids), ("a.provider", &filter.providers)] {
        if !values.is_empty() {
            sql += &format!(" AND {col} IN ({})", vec!["?"; values.len()].join(","));
            args.extend(values.iter().cloned().map(Value::Text));
        }
    }
    if let Some((ts, id)) = &after {
        sql += " AND (COALESCE(c.last_activity_at,0) < ? OR (COALESCE(c.last_activity_at,0) = ? AND c.id < ?))";
        args.extend([Value::Integer(*ts), Value::Integer(*ts), Value::Text(id.clone())]);
    }
    sql += " ORDER BY COALESCE(c.last_activity_at,0) DESC, c.id DESC LIMIT ?";
    args.push(Value::Integer(limit as i64 + 1));

    let (mut rows, coverage) = store.with_conn(|conn| {
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt
            .query_map(params_from_iter(args.iter()), |r| {
                Ok(InboxRow { id: r.get(0)?, account_id: r.get(1)?, subject: r.get(2)?, last_activity_at: r.get(3)?, unread_count: r.get(4)? })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        let mut cov_sql = String::from(
            "SELECT a.id, a.state, MAX(s.last_success_at), MAX(CASE WHEN s.cursor LIKE 'b:%' THEN 1 ELSE 0 END), COUNT(s.account_id)
             FROM accounts a LEFT JOIN sync_states s ON s.account_id = a.id WHERE 1=1",
        );
        let mut cargs: Vec<Value> = Vec::new();
        for (col, values) in [("a.id", &filter.account_ids), ("a.provider", &filter.providers)] {
            if !values.is_empty() {
                cov_sql += &format!(" AND {col} IN ({})", vec!["?"; values.len()].join(","));
                cargs.extend(values.iter().cloned().map(Value::Text));
            }
        }
        cov_sql += " GROUP BY a.id ORDER BY a.id";
        let mut stmt = conn.prepare(&cov_sql)?;
        let coverage = stmt
            .query_map(params_from_iter(cargs.iter()), |r| {
                let state: String = r.get(1)?;
                let last: Option<i64> = r.get(2)?;
                let backfilling: i64 = r.get(3)?;
                let sync_rows: i64 = r.get(4)?;
                Ok(AccountCoverage {
                    account_id: r.get(0)?,
                    unavailable: !matches!(state.as_str(), "connected" | "syncing"),
                    account_state: state,
                    last_success_at: last,
                    stale: last.map_or(true, |t| now_ms - t > STALE_AFTER_MS),
                    // never synced (no row) also means history is not covered yet
                    partial_history: backfilling == 1 || sync_rows == 0,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok((rows, coverage))
    })?;
    let next_cursor = if rows.len() > limit {
        rows.truncate(limit);
        rows.last().map(|r| encode_cursor(filter, r.last_activity_at.unwrap_or(0), &r.id))
    } else {
        None
    };
    Ok(InboxPage { rows, next_cursor, coverage })
}

#[cfg(test)]
mod tests {
    use super::*;
    use lumina_veyra_store::{ConversationUpsert, SyncPage};

    fn seed() -> Store {
        let s = Store::open_in_memory().unwrap();
        s.insert_account("a1", "gmail", "email", "u1", "One").unwrap();
        s.insert_account("a2", "zalo", "personal", "u2", "Two").unwrap();
        s.set_account_state("a1", "connected", None).unwrap();
        for (acc, n) in [("a1", 5), ("a2", 4)] {
            let convs = (0..n)
                .map(|i| ConversationUpsert {
                    id: format!("{acc}-c{i}"), account_id: acc.into(), remote_id: format!("r{i}"), kind: "x".into(),
                    subject: Some(format!("s{i}")), last_activity_at: Some(1000), // identical timestamps on purpose
                    unread_count: if i == 0 { None } else { Some(i) },
                })
                .collect();
            s.apply_sync_page(&SyncPage { account_id: acc.into(), resource_scope: "inbox".into(), expected_cursor: None, next_cursor: Some("b:p2|9".into()), conversations: convs, messages: vec![], message_tombstones: vec![], now_ms: 5 }).unwrap();
        }
        s
    }

    fn walk(s: &Store, f: &InboxFilter, limit: usize) -> Vec<String> {
        let (mut out, mut cur) = (vec![], None::<String>);
        loop {
            let p = list(s, f, cur.as_deref(), Some(limit), 10).unwrap();
            out.extend(p.rows.into_iter().map(|r| r.id));
            match p.next_cursor { Some(c) => cur = Some(c), None => return out }
        }
    }

    #[test]
    fn duplicate_timestamps_paginate_without_gaps_or_repeats() {
        let s = seed();
        let all = walk(&s, &InboxFilter::default(), 2);
        let mut sorted = all.clone();
        sorted.sort();
        sorted.dedup();
        assert_eq!(all.len(), 9);
        assert_eq!(sorted.len(), 9, "no repeats");
        assert!(all.windows(2).all(|w| w[0] > w[1]), "deterministic (ts desc, id desc) order");
    }

    #[test]
    fn filter_scopes_rows_and_cursor_is_bound_to_filter() {
        let s = seed();
        let f1 = InboxFilter { account_ids: vec!["a1".into()], providers: vec![] };
        assert_eq!(walk(&s, &f1, 3).len(), 5);
        let p = list(&s, &f1, None, Some(2), 10).unwrap();
        let cur = p.next_cursor.unwrap();
        let f2 = InboxFilter { account_ids: vec![], providers: vec!["zalo".into()] };
        assert_eq!(list(&s, &f2, Some(&cur), Some(2), 10).unwrap_err(), InboxError::InvalidCursor);
        assert_eq!(list(&s, &f1, Some("garbage"), None, 10).unwrap_err(), InboxError::InvalidCursor);
        assert_eq!(walk(&s, &f2, 10).len(), 4);
    }

    #[test]
    fn unread_stays_unknown_and_coverage_reports_partial_stale_offline() {
        let s = seed();
        let p = list(&s, &InboxFilter::default(), None, Some(200), 5 + STALE_AFTER_MS + 1).unwrap();
        assert!(p.rows.iter().any(|r| r.unread_count.is_none()));
        assert!(p.rows.iter().all(|r| r.unread_count != Some(0) || false));
        let c1 = p.coverage.iter().find(|c| c.account_id == "a1").unwrap();
        assert!(c1.partial_history && c1.stale && !c1.unavailable);
        let c2 = p.coverage.iter().find(|c| c.account_id == "a2").unwrap();
        assert!(c2.unavailable, "disconnected account is flagged, rows are not hidden or invented");
        assert_eq!(p.rows.iter().filter(|r| r.account_id == "a2").count(), 4);
    }
}
