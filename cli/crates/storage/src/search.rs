//! Local full-text search (FTS5). A rebuildable projection, not source of truth: created lazily
//! (IF NOT EXISTS) and safe to drop/rebuild. Only plain text is indexed (HTML is stripped, never raw
//! HTML/cookies/tokens). Queries are account-scoped and built from escaped terms, so user input
//! cannot inject FTS syntax. `unicode61 remove_diacritics 2` makes Vietnamese match with/without marks.

use crate::{Result, Store};
use rusqlite::{params, Connection};

pub(crate) fn ensure(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
           text, kind UNINDEXED, account_id UNINDEXED, resource_id UNINDEXED,
           tokenize = \"unicode61 remove_diacritics 2\")",
    )?;
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchHit {
    pub kind: String,
    pub account_id: String,
    pub resource_id: String,
    pub snippet: String,
}

fn hidden_element_end(markup: &str) -> Option<usize> {
    for tag in ["script", "style"] {
        if markup.starts_with(&format!("<{tag}")) {
            let closing = markup.find(&format!("</{tag}"));
            return Some(
                closing
                    .and_then(|offset| markup[offset..].find('>').map(|end| offset + end + 1))
                    .unwrap_or(markup.len()),
            );
        }
    }
    None
}

/// Removes tags and script/style bodies. Not a sanitizer for display (see safe-content.ts); it only
/// keeps markup out of the index.
pub fn strip_markup(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let lower = input.to_ascii_lowercase();
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            if let Some(end) = hidden_element_end(&lower[i..]) {
                i += end;
                continue;
            }
            match input[i..].find('>') {
                Some(g) => {
                    i += g + 1;
                    out.push(' ');
                }
                None => break,
            }
        } else {
            let ch = input[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

fn match_query(text: &str) -> Option<String> {
    let terms: Vec<String> = text
        .split(|c: char| !c.is_alphanumeric())
        .filter(|t| !t.is_empty())
        .take(12)
        .map(|t| format!("\"{}\"*", t.replace('"', "")))
        .collect();
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" "))
    }
}

impl Store {
    /// Replaces the index entry of one resource. `account_id` is "" for local, non-account data
    /// (contacts, projects).
    pub fn index_text(
        &self,
        kind: &str,
        account_id: &str,
        resource_id: &str,
        text: &str,
    ) -> Result<()> {
        let clean = strip_markup(text);
        self.with_tx(|tx| {
            tx.execute("DELETE FROM search_index WHERE kind=?1 AND resource_id=?2", params![kind, resource_id])?;
            tx.execute(
                "INSERT INTO search_index (text, kind, account_id, resource_id) VALUES (?1,?2,?3,?4)",
                params![clean, kind, account_id, resource_id],
            )?;
            Ok(())
        })
    }

    /// `index_text` for many resources of one kind and account in a single transaction (`items` are (resource id, text)).
    pub fn index_texts(&self, kind: &str, account_id: &str, items: &[(&str, &str)]) -> Result<()> {
        self.with_tx(|tx| {
            for (resource_id, text) in items {
                tx.execute("DELETE FROM search_index WHERE kind=?1 AND resource_id=?2", params![kind, resource_id])?;
                tx.execute(
                    "INSERT INTO search_index (text, kind, account_id, resource_id) VALUES (?1,?2,?3,?4)",
                    params![strip_markup(text), kind, account_id, resource_id],
                )?;
            }
            Ok(())
        })
    }

    pub fn remove_from_index(&self, kind: &str, resource_id: &str) -> Result<()> {
        self.with_tx(|tx| {
            tx.execute(
                "DELETE FROM search_index WHERE kind=?1 AND resource_id=?2",
                params![kind, resource_id],
            )?;
            Ok(())
        })
    }

    /// Results are limited to `account_ids` (plus account-less rows only for `local_kinds`).
    pub fn search(
        &self,
        text: &str,
        account_ids: &[String],
        local_kinds: &[&str],
        limit: usize,
    ) -> Result<Vec<SearchHit>> {
        let Some(q) = match_query(text) else {
            return Ok(vec![]);
        };
        let limit = limit.clamp(1, 200) as i64;
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT kind, account_id, resource_id, text FROM search_index WHERE search_index MATCH ?1 ORDER BY rank LIMIT 1000",
            )?;
            let rows = stmt.query_map([q], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?)))?;
            let mut hits = Vec::new();
            for row in rows {
                let (kind, account, resource, text) = row?;
                let allowed = if account.is_empty() { local_kinds.contains(&kind.as_str()) } else { account_ids.contains(&account) };
                if allowed {
                    hits.push(SearchHit { kind, account_id: account, resource_id: resource, snippet: text.chars().take(160).collect() });
                    if hits.len() as i64 >= limit {
                        break;
                    }
                }
            }
            Ok(hits)
        })
    }
}
