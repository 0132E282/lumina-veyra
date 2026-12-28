//! Post composer persistence. Every save creates an immutable post revision with its OWN target
//! rows (account + destination + variant + artifact). Editing one target copies the others unchanged,
//! so a schedule/grant bound to an older target row is never altered by later edits or renders.

use lumina_veyra_store::rusqlite::{params, OptionalExtension, Transaction};
use lumina_veyra_store::{sha256_hex, Store, StoreError};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TargetDraft {
    pub account_id: String,
    pub destination_id: String,
    pub variant_json: String,
    pub artifact_id: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum PostError {
    NotFound,
    Conflict { current_revision: i64 },
    InvalidJson,
    DuplicateTarget,
    Store(String),
}
impl From<StoreError> for PostError {
    fn from(e: StoreError) -> Self {
        PostError::Store(e.to_string())
    }
}
impl From<lumina_veyra_store::rusqlite::Error> for PostError {
    fn from(e: lumina_veyra_store::rusqlite::Error) -> Self {
        PostError::Store(e.to_string())
    }
}

pub fn target_id(post_id: &str, revision: i64, t: &TargetDraft) -> String {
    format!("{post_id}:{revision}:{}:{}", t.account_id, t.destination_id)
}

pub fn create_post(store: &Store, id: &str, title: &str) -> Result<(), PostError> {
    store.with_tx(|tx| {
        tx.execute("INSERT INTO posts (id, title) VALUES (?1,?2)", params![id, title])?;
        Ok(())
    })?;
    Ok(())
}

pub fn save_revision(store: &Store, post_id: &str, expected_revision: i64, content_json: &str, targets: &[TargetDraft], now: i64) -> Result<(i64, Vec<String>), PostError> {
    store.with_tx(|tx| Ok(save_revision_tx(tx, post_id, expected_revision, content_json, targets, now)))?
}

fn save_revision_tx(tx: &Transaction<'_>, post_id: &str, expected: i64, content_json: &str, targets: &[TargetDraft], now: i64) -> Result<(i64, Vec<String>), PostError> {
    let valid = |s: &str| tx.query_row("SELECT json_valid(?1)", [s], |r| r.get::<_, bool>(0));
    if !valid(content_json)? || targets.iter().any(|t| !valid(&t.variant_json).unwrap_or(false)) {
        return Err(PostError::InvalidJson);
    }
    let current: i64 = tx.query_row("SELECT current_revision FROM posts WHERE id=?1", [post_id], |r| r.get(0)).optional()?.ok_or(PostError::NotFound)?;
    if current != expected {
        return Err(PostError::Conflict { current_revision: current });
    }
    let next = current + 1;
    let rev_id = format!("{post_id}:{next}");
    tx.execute("INSERT INTO post_revisions (id, post_id, revision, content_json, created_at) VALUES (?1,?2,?3,?4,?5)", params![rev_id, post_id, next, content_json, now])?;
    let mut ids = Vec::new();
    for t in targets {
        let id = target_id(post_id, next, t);
        tx.execute(
            "INSERT INTO post_targets (id, post_revision_id, account_id, destination_id, variant_json, artifact_id) VALUES (?1,?2,?3,?4,?5,?6)",
            params![id, rev_id, t.account_id, t.destination_id, t.variant_json, t.artifact_id],
        )
        .map_err(|e| if e.to_string().contains("UNIQUE") { PostError::DuplicateTarget } else { e.into() })?;
        ids.push(id);
    }
    tx.execute("UPDATE posts SET current_revision=?1 WHERE id=?2", params![next, post_id])?;
    Ok((next, ids))
}

/// New revision where only (account, destination) gets `new_variant_json`; all other targets are copied as-is.
pub fn edit_target(store: &Store, post_id: &str, expected_revision: i64, account_id: &str, destination_id: &str, new_variant_json: &str, now: i64) -> Result<(i64, Vec<String>), PostError> {
    store.with_tx(|tx| {
        let rev_id = format!("{post_id}:{expected_revision}");
        let content: Option<String> = tx.query_row("SELECT content_json FROM post_revisions WHERE id=?1", [&rev_id], |r| r.get(0)).optional()?;
        let content = match content {
            Some(c) => c,
            None => return Ok(Err(PostError::Conflict { current_revision: tx.query_row("SELECT current_revision FROM posts WHERE id=?1", [post_id], |r| r.get(0)).unwrap_or(0) })),
        };
        let mut stmt = tx.prepare("SELECT account_id, destination_id, variant_json, artifact_id FROM post_targets WHERE post_revision_id=?1 ORDER BY id")?;
        let mut targets: Vec<TargetDraft> = stmt
            .query_map([&rev_id], |r| Ok(TargetDraft { account_id: r.get(0)?, destination_id: r.get(1)?, variant_json: r.get(2)?, artifact_id: r.get(3)? }))?
            .collect::<Result<_, _>>()?;
        drop(stmt);
        match targets.iter_mut().find(|t| t.account_id == account_id && t.destination_id == destination_id) {
            Some(t) => t.variant_json = new_variant_json.to_owned(),
            None => return Ok(Err(PostError::NotFound)),
        }
        Ok(save_revision_tx(tx, post_id, expected_revision, &content, &targets, now))
    })?
}

/// Hash over everything that is published for one target. Approvals bind to this value.
pub fn payload_hash_tx(tx: &Transaction<'_>, target_id: &str) -> Result<String, PostError> {
    let row: Option<(String, String, String, Option<String>, Option<String>)> = tx
        .query_row(
            "SELECT t.account_id, t.destination_id, t.variant_json, t.artifact_id, g.settings_hash || ':' || g.project_revision_id
             FROM post_targets t LEFT JOIN render_artifacts g ON g.id = t.artifact_id WHERE t.id=?1",
            [target_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let (a, d, v, art, art_ident) = row.ok_or(PostError::NotFound)?;
    Ok(sha256_hex(format!("{a}\u{1f}{d}\u{1f}{v}\u{1f}{}\u{1f}{}", art.unwrap_or_default(), art_ident.unwrap_or_default()).as_bytes()))
}

pub fn payload_hash(store: &Store, target_id: &str) -> Result<String, PostError> {
    store.with_tx(|tx| Ok(payload_hash_tx(tx, target_id)))?
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn setup() -> Store {
        let s = Store::open_in_memory().unwrap();
        for (a, st) in [("a1", "connected"), ("a2", "connected")] {
            s.insert_account(a, "youtube", "channel", a, a).unwrap();
            s.set_account_state(a, st, None).unwrap();
        }
        create_post(&s, "p", "T").unwrap();
        s
    }
    pub fn t(a: &str, v: &str) -> TargetDraft {
        TargetDraft { account_id: a.into(), destination_id: "chan".into(), variant_json: v.into(), artifact_id: None }
    }

    #[test]
    fn editing_one_target_leaves_others_identical() {
        let s = setup();
        let (r1, ids1) = save_revision(&s, "p", 0, "{}", &[t("a1", r#"{"caption":"A","visibility":"public"}"#), t("a2", r#"{"caption":"B","visibility":"private"}"#)], 1).unwrap();
        assert_eq!(r1, 1);
        let (r2, ids2) = edit_target(&s, "p", 1, "a1", "chan", r#"{"caption":"A2","visibility":"public"}"#, 2).unwrap();
        assert_eq!(r2, 2);
        assert_ne!(payload_hash(&s, &ids1[0]).unwrap(), payload_hash(&s, &ids2[0]).unwrap(), "edited target changes");
        assert_eq!(payload_hash(&s, &ids1[1]).unwrap(), payload_hash(&s, &ids2[1]).unwrap(), "other target payload unchanged");
        // Old revision rows are immutable and still present.
        assert_eq!(payload_hash(&s, &ids1[0]).unwrap().len(), 64);
        assert!(matches!(save_revision(&s, "p", 1, "{}", &[], 3), Err(PostError::Conflict { current_revision: 2 })));
        assert!(matches!(edit_target(&s, "p", 2, "a9", "chan", "{}", 3), Err(PostError::NotFound)));
        assert!(matches!(save_revision(&s, "p", 2, "not json", &[], 3), Err(PostError::InvalidJson)));
        assert!(matches!(save_revision(&s, "p", 2, "{}", &[t("a1", "{}"), t("a1", "{}")], 3), Err(PostError::DuplicateTarget)));
    }
}
