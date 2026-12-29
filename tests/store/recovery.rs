//! Store recovery fixtures (TST-001/010/022/030/031). All databases are isolated temp files
//! created here; no real database is opened and nothing outside the temp dir is written.

use lumina_storage::*;
use rusqlite::Connection;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use tempfile::TempDir;

struct Fx {
    _dir: TempDir,
    db: PathBuf,
    backups: PathBuf,
}

fn fx() -> Fx {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("fixture.db");
    let backups = dir.path().join("backups");
    Fx {
        _dir: dir,
        db,
        backups,
    }
}

fn count(db: &Path, sql: &str) -> i64 {
    Connection::open(db)
        .unwrap()
        .query_row(sql, [], |r| r.get(0))
        .unwrap()
}

fn seed_accounts(s: &Store) {
    s.insert_account("a1", "gmail", "email", "u1", "A One")
        .unwrap();
    s.insert_account("a2", "gmail", "email", "u2", "A Two")
        .unwrap();
}

fn conv(id: &str, account: &str, remote: &str) -> ConversationUpsert {
    ConversationUpsert {
        id: id.into(),
        account_id: account.into(),
        remote_id: remote.into(),
        kind: "email".into(),
        subject: Some("s".into()),
        last_activity_at: Some(10),
        unread_count: None,
    }
}

fn msg(id: &str, account: &str, conv: &str, remote: Option<&str>) -> MessageUpsert {
    MessageUpsert {
        id: id.into(),
        account_id: account.into(),
        conversation_id: conv.into(),
        remote_id: remote.map(str::to_owned),
        direction: "inbound".into(),
        text: Some("t".into()),
        remote_at: Some(1),
        local_seq: 0,
    }
}

fn page(
    account: &str,
    expected: Option<&str>,
    next: &str,
    c: Vec<ConversationUpsert>,
    m: Vec<MessageUpsert>,
) -> SyncPage {
    SyncPage {
        account_id: account.into(),
        resource_scope: "inbox".into(),
        expected_cursor: expected.map(str::to_owned),
        next_cursor: Some(next.into()),
        conversations: c,
        messages: m,
        message_tombstones: vec![],
        now_ms: 1000,
    }
}

#[test]
fn empty_to_current_migration_creates_schema_and_records_checksum() {
    let f = fx();
    let s = Store::open(&f.db, &f.backups).unwrap();
    assert_eq!(s.schema_version().unwrap(), 13);
    drop(s);
    for table in [
        "accounts",
        "conversations",
        "messages",
        "outbox_operations",
        "project_revisions",
        "jobs",
        "schedules",
        "backup_records",
    ] {
        assert_eq!(
            count(
                &f.db,
                &format!("SELECT COUNT(*) FROM sqlite_master WHERE name='{table}'")
            ),
            1,
            "{table}"
        );
    }
    assert_eq!(
        count(
            &f.db,
            "SELECT length(checksum) FROM schema_migrations WHERE version=1"
        ),
        64
    );
    assert!(!f.backups.exists(), "fresh database needs no backup");
    // Reopening is a no-op.
    Store::open(&f.db, &f.backups).unwrap();
    assert_eq!(
        count(&f.db, "SELECT COUNT(*) FROM schema_migrations"),
        MIGRATIONS.len() as i64
    );
}

#[test]
fn groups_table_rename_preserves_existing_snapshots() {
    let f = fx();
    drop(Store::open_with(&f.db, &f.backups, &MIGRATIONS[..8]).unwrap());
    let conn = Connection::open(&f.db).unwrap();
    conn.execute_batch("INSERT INTO facebook_group_snapshots(slot,owner_id) VALUES ('s1','a1'),('s1','a2'),('s2','a1');
        INSERT INTO facebook_groups(slot,owner_id,group_id,name,avatar) VALUES
        ('s1','a1','g1','One','avatar'),('s1','a2','g1','Two',NULL),('s2','a1','g1','Three',NULL);").unwrap();
    drop(conn);

    let store = Store::open(&f.db, &f.backups).unwrap();
    assert_eq!(store.schema_version().unwrap(), 13);
    assert_eq!(
        count(
            &f.db,
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='facebook_groups'"
        ),
        0
    );
    assert_eq!(
        count(
            &f.db,
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='groups'"
        ),
        1
    );
    assert_eq!(count(&f.db, "SELECT COUNT(*) FROM \"groups\""), 3);
    assert_eq!(
        store.facebook_groups("s1", "a1").unwrap().unwrap()[0]
            .image
            .as_deref(),
        Some("avatar")
    );
    assert_eq!(
        store.facebook_groups("s1", "a2").unwrap().unwrap()[0].name,
        "Two"
    );
    assert_eq!(
        store.facebook_groups("s2", "a1").unwrap().unwrap()[0].name,
        "Three"
    );
    assert!(std::fs::read_dir(&f.backups).unwrap().next().is_some());
}

#[test]
fn groups_source_migration_preserves_legacy_data_without_guessing() {
    let f = fx();
    drop(Store::open_with(&f.db, &f.backups, &MIGRATIONS[..9]).unwrap());
    let conn = Connection::open(&f.db).unwrap();
    conn.execute_batch("INSERT INTO facebook_group_snapshots(slot,owner_id) VALUES ('slot','owner');
        INSERT INTO \"groups\"(slot,owner_id,group_id,name) VALUES ('slot','owner','slug','Group');").unwrap();
    drop(conn);
    let store = Store::open(&f.db, &f.backups).unwrap();
    let group = &store.facebook_groups("slot", "owner").unwrap().unwrap()[0];
    assert_eq!(group.id, "slug");
    assert_eq!(group.source_id, None);
    assert_eq!(group.source_link, None);
}

#[test]
fn group_image_rename_preserves_v10_data_and_account_scope() {
    let f = fx();
    drop(Store::open_with(&f.db, &f.backups, &MIGRATIONS[..10]).unwrap());
    let conn = Connection::open(&f.db).unwrap();
    conn.execute_batch(
        "INSERT INTO facebook_group_snapshots(slot,owner_id) VALUES ('s','a'),('s','b');
        INSERT INTO \"groups\"(slot,owner_id,group_id,name,avatar) VALUES
        ('s','a','1','Group','old-image'),('s','b','1','Other','other-image');",
    )
    .unwrap();
    drop(conn);
    let store = Store::open(&f.db, &f.backups).unwrap();
    assert_eq!(
        store.facebook_groups("s", "a").unwrap().unwrap()[0]
            .image
            .as_deref(),
        Some("old-image")
    );
    assert_eq!(
        store.facebook_groups("s", "b").unwrap().unwrap()[0]
            .image
            .as_deref(),
        Some("other-image")
    );
    assert_eq!(
        count(
            &f.db,
            "SELECT COUNT(*) FROM pragma_table_info('groups') WHERE name='image'"
        ),
        1
    );
    assert_eq!(
        count(
            &f.db,
            "SELECT COUNT(*) FROM pragma_table_info('groups') WHERE name='avatar'"
        ),
        0
    );
}

#[test]
fn group_source_identity_migration_preserves_unknown_and_conflicting_rows() {
    let f = fx();
    drop(Store::open_with(&f.db, &f.backups, &MIGRATIONS[..11]).unwrap());
    let conn = Connection::open(&f.db).unwrap();
    conn.execute_batch(
        "INSERT INTO facebook_group_snapshots(slot,owner_id) VALUES ('s','a'),('s','b');
        INSERT INTO \"groups\"(slot,owner_id,group_id,name,image,source_id,source_link) VALUES
        ('s','a','slug','First','image','123','https://www.facebook.com/groups/slug/'),
        ('s','a','unknown','Unknown',NULL,NULL,NULL),
        ('s','a','ambiguous','Existing',NULL,'456',NULL),
        ('s','a','456','Conflict',NULL,NULL,NULL),
        ('s','b','slug','Other',NULL,'123',NULL);",
    )
    .unwrap();
    drop(conn);
    let store = Store::open(&f.db, &f.backups).unwrap();
    let a = store.facebook_groups("s", "a").unwrap().unwrap();
    let first = a.iter().find(|g| g.name == "First").unwrap();
    assert_eq!(first.id, "123");
    assert_eq!(first.source_id.as_deref(), Some("123"));
    assert_eq!(first.image.as_deref(), Some("image"));
    assert_eq!(
        first.source_link.as_deref(),
        Some("https://www.facebook.com/groups/slug/")
    );
    assert!(a.iter().any(|g| g.id == "unknown" && g.source_id.is_none()));
    assert!(a
        .iter()
        .any(|g| g.id == "ambiguous" && g.source_id.as_deref() == Some("456")));
    assert!(a.iter().any(|g| g.id == "456" && g.name == "Conflict"));
    assert_eq!(
        store.facebook_groups("s", "b").unwrap().unwrap()[0].id,
        "123"
    );
}

#[test]
fn group_local_key_migration_preserves_missing_and_conflicting_sources() {
    let f = fx();
    drop(Store::open_with(&f.db, &f.backups, &MIGRATIONS[..12]).unwrap());
    let conn = Connection::open(&f.db).unwrap();
    conn.execute_batch(
        "INSERT INTO facebook_group_snapshots(slot,owner_id) VALUES ('s','a'),('s','b');
        INSERT INTO \"groups\"(slot,owner_id,group_id,name,image,source_id,source_link) VALUES
        ('s','a','first','First','image','123','https://www.facebook.com/groups/first/'),
        ('s','a','second','Second',NULL,'123',NULL),
        ('s','a','unknown','Unknown',NULL,NULL,NULL),
        ('s','b','first','Other',NULL,'123',NULL);",
    )
    .unwrap();
    drop(conn);
    let store = Store::open(&f.db, &f.backups).unwrap();
    assert_eq!(
        count(
            &f.db,
            "SELECT COUNT(*) FROM pragma_table_info('groups') WHERE name='group_id'"
        ),
        0
    );
    assert_eq!(
        count(
            &f.db,
            "SELECT COUNT(*) FROM pragma_table_info('groups') WHERE name='local_key'"
        ),
        1
    );
    let groups = store.facebook_groups("s", "a").unwrap().unwrap();
    assert_eq!(groups.len(), 3);
    assert!(groups.iter().any(|g| g.id == "first"
        && g.image.as_deref() == Some("image")
        && g.source_id.as_deref() == Some("123")));
    assert!(groups
        .iter()
        .any(|g| g.id == "second" && g.source_id.as_deref() == Some("123")));
    assert!(groups
        .iter()
        .any(|g| g.id == "unknown" && g.source_id.is_none()));
    assert_eq!(
        store.facebook_groups("s", "b").unwrap().unwrap()[0].name,
        "Other"
    );
}

const V14_OK: Migration = Migration {
    version: 14,
    name: "test_v14",
    sql: "CREATE TABLE v2_marker (id INTEGER PRIMARY KEY);",
};
const V14_BAD: Migration = Migration {
    version: 14,
    name: "test_v14_bad",
    sql: "CREATE TABLE half_done (id INTEGER); INSERT INTO accounts (id) VALUES ('boom');",
};

fn all_with(extra: Migration) -> Vec<Migration> {
    let mut v = MIGRATIONS.to_vec();
    v.push(extra);
    v
}

#[test]
fn upgrade_backs_up_first_and_preserves_data() {
    let f = fx();
    let s = Store::open(&f.db, &f.backups).unwrap();
    seed_accounts(&s);
    drop(s);
    let s = Store::open_with(&f.db, &f.backups, &all_with(V14_OK)).unwrap();
    assert_eq!(s.schema_version().unwrap(), 14);
    drop(s);
    let backups: Vec<_> = std::fs::read_dir(&f.backups).unwrap().collect();
    assert_eq!(backups.len(), 1);
    let backup = backups[0].as_ref().unwrap().path();
    assert_eq!(count(&backup, "SELECT COUNT(*) FROM accounts"), 2);
    assert_eq!(
        count(&backup, "SELECT MAX(version) FROM schema_migrations"),
        13,
        "backup is the pre-upgrade state"
    );
    assert_eq!(count(&f.db, "SELECT COUNT(*) FROM accounts"), 2);
    assert_eq!(
        count(
            &f.db,
            "SELECT COUNT(*) FROM backup_records WHERE schema_version=13 AND state='verified'"
        ),
        1
    );
}

#[test]
fn failed_migration_rolls_back_and_leaves_v11_intact() {
    let f = fx();
    let s = Store::open(&f.db, &f.backups).unwrap();
    seed_accounts(&s);
    drop(s);
    let err = Store::open_with(&f.db, &f.backups, &all_with(V14_BAD))
        .err()
        .unwrap();
    assert!(matches!(err, StoreError::Sqlite(_)), "{err}");
    assert_eq!(
        count(&f.db, "SELECT MAX(version) FROM schema_migrations"),
        13
    );
    assert_eq!(
        count(
            &f.db,
            "SELECT COUNT(*) FROM sqlite_master WHERE name='half_done'"
        ),
        0
    );
    assert_eq!(count(&f.db, "SELECT COUNT(*) FROM accounts"), 2);
}

#[test]
fn newer_schema_is_rejected_without_modifying_the_file() {
    let f = fx();
    let s = Store::open_with(&f.db, &f.backups, &all_with(V14_OK)).unwrap();
    seed_accounts(&s);
    drop(s);
    let before = std::fs::read(&f.db).unwrap();
    let err = Store::open(&f.db, &f.backups).err().unwrap(); // "old binary" knows only v11
    assert!(
        matches!(
            err,
            StoreError::SchemaIncompatible {
                db_version: 14,
                supported: 13
            }
        ),
        "{err}"
    );
    assert_eq!(
        std::fs::read(&f.db).unwrap(),
        before,
        "incompatible open must not touch the db file"
    );
    assert!(
        !f.db.with_extension("db-wal").exists()
            || std::fs::metadata(f.db.with_extension("db-wal"))
                .unwrap()
                .len()
                == 0
    );
}

#[test]
fn tampered_migration_checksum_is_rejected() {
    let f = fx();
    drop(Store::open(&f.db, &f.backups).unwrap());
    Connection::open(&f.db)
        .unwrap()
        .execute(
            "UPDATE schema_migrations SET checksum='deadbeef' WHERE version=1",
            [],
        )
        .unwrap();
    let err = Store::open(&f.db, &f.backups).err().unwrap();
    assert!(
        matches!(err, StoreError::MigrationChecksumMismatch { version: 1 }),
        "{err}"
    );
}

#[test]
fn sync_page_and_cursor_commit_atomically() {
    let f = fx();
    let s = Store::open(&f.db, &f.backups).unwrap();
    seed_accounts(&s);
    s.apply_sync_page(&page(
        "a1",
        None,
        "c1",
        vec![conv("k1", "a1", "r1")],
        vec![msg("m1", "a1", "k1", Some("rm1"))],
    ))
    .unwrap();
    assert_eq!(s.sync_cursor("a1", "inbox").unwrap().as_deref(), Some("c1"));
    assert_eq!(count(&f.db, "SELECT COUNT(*) FROM messages"), 1);

    // Crash before commit (error): neither rows nor cursor change.
    let p2 = page(
        "a1",
        Some("c1"),
        "c2",
        vec![conv("k2", "a1", "r2")],
        vec![msg("m2", "a1", "k2", Some("rm2"))],
    );
    let err = s
        .apply_sync_page_with(&p2, &mut || Err(StoreError::Injected))
        .err()
        .unwrap();
    assert!(matches!(err, StoreError::Injected));
    // Crash before commit (panic/process abort analogue): transaction is dropped uncommitted.
    let _ = catch_unwind(AssertUnwindSafe(|| {
        let _ = s.apply_sync_page_with(&p2, &mut || panic!("simulated crash"));
    }));
    assert_eq!(s.sync_cursor("a1", "inbox").unwrap().as_deref(), Some("c1"));
    assert_eq!(count(&f.db, "SELECT COUNT(*) FROM conversations"), 1);
    assert_eq!(count(&f.db, "SELECT COUNT(*) FROM messages"), 1);

    // Retry of the same page after the crash: applied exactly once.
    s.apply_sync_page(&p2).unwrap();
    // After commit and reopen (crash after commit): data and cursor both durable.
    drop(s);
    let s = Store::open(&f.db, &f.backups).unwrap();
    assert_eq!(s.sync_cursor("a1", "inbox").unwrap().as_deref(), Some("c2"));
    assert_eq!(count(&f.db, "SELECT COUNT(*) FROM messages"), 2);
}

#[test]
fn replayed_page_does_not_duplicate_and_stale_cursor_is_rejected() {
    let f = fx();
    let s = Store::open(&f.db, &f.backups).unwrap();
    seed_accounts(&s);
    let p = page(
        "a1",
        None,
        "c1",
        vec![conv("k1", "a1", "r1")],
        vec![msg("m1", "a1", "k1", Some("rm1"))],
    );
    s.apply_sync_page(&p).unwrap();
    assert!(matches!(
        s.apply_sync_page(&p).err().unwrap(),
        StoreError::StaleCursor
    ));
    // Same remote identity arriving under a new local id updates instead of duplicating.
    let p2 = page(
        "a1",
        Some("c1"),
        "c2",
        vec![conv("kX", "a1", "r1")],
        vec![msg("mX", "a1", "k1", Some("rm1"))],
    );
    s.apply_sync_page(&p2).unwrap();
    assert_eq!(count(&f.db, "SELECT COUNT(*) FROM conversations"), 1);
    assert_eq!(count(&f.db, "SELECT COUNT(*) FROM messages"), 1);
    assert_eq!(
        count(
            &f.db,
            "SELECT COUNT(*) FROM conversations WHERE unread_count IS NULL"
        ),
        1,
        "unknown unread stays NULL"
    );
}

#[test]
fn account_mismatch_and_cross_account_references_are_blocked() {
    let f = fx();
    let s = Store::open(&f.db, &f.backups).unwrap();
    seed_accounts(&s);
    s.apply_sync_page(&page(
        "a1",
        None,
        "c1",
        vec![conv("k1", "a1", "r1")],
        vec![],
    ))
    .unwrap();
    // Page for a2 carrying an a1 item.
    let bad = page("a2", None, "c1", vec![conv("k9", "a1", "r9")], vec![]);
    assert!(matches!(
        s.apply_sync_page(&bad).err().unwrap(),
        StoreError::AccountMismatch
    ));
    // a2 message pointing at a1's conversation: composite FK rejects it.
    let cross = page(
        "a2",
        None,
        "c1",
        vec![],
        vec![msg("m9", "a2", "k1", Some("rm9"))],
    );
    assert!(matches!(
        s.apply_sync_page(&cross).err().unwrap(),
        StoreError::Sqlite(_)
    ));
    // Local id collision with another account's conversation is rejected, not overwritten.
    let collide = page("a2", None, "c1", vec![conv("k1", "a2", "r1")], vec![]);
    assert!(s.apply_sync_page(&collide).is_err());
    assert_eq!(
        count(
            &f.db,
            "SELECT COUNT(*) FROM conversations WHERE account_id='a1'"
        ),
        1
    );
    assert_eq!(
        count(
            &f.db,
            "SELECT COUNT(*) FROM conversations WHERE account_id='a2'"
        ),
        0
    );
    assert_eq!(
        s.sync_cursor("a2", "inbox").unwrap(),
        None,
        "failed pages never advance the cursor"
    );
    // Unknown account.
    assert!(matches!(
        s.apply_sync_page(&page("nope", None, "c", vec![], vec![]))
            .err()
            .unwrap(),
        StoreError::NotFound
    ));
}

#[test]
fn stale_expected_revision_returns_conflict_with_current_data() {
    let f = fx();
    let s = Store::open(&f.db, &f.backups).unwrap();
    seed_accounts(&s);
    s.create_project("p1", "T", "opencut", "0.0", 1).unwrap();
    assert_eq!(
        s.save_project_revision("p1", 0, 1, r#"{"v":1}"#, &[], 2)
            .unwrap(),
        1
    );
    assert_eq!(
        s.save_project_revision("p1", 1, 1, r#"{"v":2}"#, &[], 3)
            .unwrap(),
        2
    );
    match s
        .save_project_revision("p1", 1, 1, r#"{"v":"stale"}"#, &[], 4)
        .err()
        .unwrap()
    {
        StoreError::Conflict {
            current_revision,
            current,
        } => {
            assert_eq!(current_revision, 2);
            assert_eq!(current, r#"{"v":2}"#);
        }
        other => panic!("{other}"),
    }
    assert_eq!(
        count(&f.db, "SELECT COUNT(*) FROM project_revisions"),
        2,
        "no silent last-write-wins"
    );
    assert!(matches!(
        s.save_project_revision("p1", 2, 1, "not json", &[], 5)
            .err()
            .unwrap(),
        StoreError::InvalidInput(_)
    ));
    assert!(matches!(
        s.save_project_revision("p1", 2, 1, "{}", &["missing-asset"], 5)
            .err()
            .unwrap(),
        StoreError::Sqlite(_)
    ));
    assert_eq!(
        count(
            &f.db,
            "SELECT current_revision FROM video_projects WHERE id='p1'"
        ),
        2,
        "failed save is atomic"
    );
    // Revisions are immutable.
    let c = Connection::open(&f.db).unwrap();
    assert!(c
        .execute("UPDATE project_revisions SET document_json='{}'", [])
        .is_err());
    assert!(c.execute("DELETE FROM project_revisions", []).is_err());

    // Drafts: revision + account scope.
    s.create_draft("d1", "a1", "hello", 1).unwrap();
    assert!(matches!(
        s.save_draft("d1", "a2", 1, "x", 2).err().unwrap(),
        StoreError::AccountMismatch
    ));
    assert_eq!(s.save_draft("d1", "a1", 1, "v2", 2).unwrap(), 2);
    match s.save_draft("d1", "a1", 1, "stale", 3).err().unwrap() {
        StoreError::Conflict {
            current_revision: 2,
            current,
        } => assert_eq!(current, "v2"),
        other => panic!("{other}"),
    }
}

#[test]
fn job_claim_is_exclusive_idempotent_and_recovers_leases() {
    let f = fx();
    let s = Store::open(&f.db, &f.backups).unwrap();
    let e1 = s
        .enqueue_job("j1", "render", Some("r"), "idem-1", 0)
        .unwrap();
    let e2 = s
        .enqueue_job("j2", "render", Some("r"), "idem-1", 0)
        .unwrap();
    assert!(
        e1.created && !e2.created && e2.job_id == "j1",
        "duplicate idempotency key must not enqueue twice"
    );
    s.enqueue_job("j3", "render", None, "idem-3", 500).unwrap();

    let c = s.claim_next_job(100, "w1", 1000).unwrap().unwrap();
    assert_eq!((c.id.as_str(), c.attempt), ("j1", 1));
    assert!(
        s.claim_next_job(100, "w2", 1000).unwrap().is_none(),
        "j1 leased, j3 not due: no double claim"
    );
    assert_eq!(s.job_state("j1").unwrap().as_deref(), Some("running"));

    // Lease expired before dispatch: safe to requeue.
    assert_eq!(s.recover_expired_leases(5000).unwrap(), 1);
    assert_eq!(s.job_state("j1").unwrap().as_deref(), Some("queued"));
    let c = s.claim_next_job(5001, "w2", 1000).unwrap().unwrap();
    assert_eq!((c.id.as_str(), c.attempt), ("j1", 2));

    // Crash after dispatch marker: becomes unknown, never auto-retried.
    s.mark_dispatching("j1", "w2", 5002).unwrap();
    assert!(s.mark_dispatching("j1", "intruder", 5002).is_err());
    assert_eq!(s.recover_expired_leases(9000).unwrap(), 1);
    assert_eq!(s.job_state("j1").unwrap().as_deref(), Some("unknown"));
    let next = s.claim_next_job(9001, "w3", 1000).unwrap().unwrap();
    assert_eq!(next.id, "j3", "unknown job is skipped by claim");
    assert_eq!(
        count(&f.db, "SELECT COUNT(*) FROM job_attempts WHERE job_id='j1'"),
        2
    );
}

#[test]
fn single_writer_serializes_concurrent_claims() {
    let f = fx();
    let s = std::sync::Arc::new(Store::open(&f.db, &f.backups).unwrap());
    for i in 0..20 {
        s.enqueue_job(&format!("j{i:02}"), "k", None, &format!("k{i}"), 0)
            .unwrap();
    }
    let handles: Vec<_> = (0..4)
        .map(|w| {
            let s = s.clone();
            std::thread::spawn(move || {
                let mut got = Vec::new();
                while let Some(c) = s.claim_next_job(1, &format!("w{w}"), 10_000).unwrap() {
                    got.push(c.id);
                }
                got
            })
        })
        .collect();
    let mut claimed = std::collections::HashSet::new();
    for handle in handles {
        let batch = handle.join().unwrap();
        let expected = claimed.len() + batch.len();
        claimed.extend(batch);
        assert_eq!(claimed.len(), expected, "a job was claimed twice");
    }
    assert_eq!(claimed.len(), 20, "each job claimed exactly once");
}

#[test]
fn schema_stores_no_credentials_or_media_bytes() {
    let f = fx();
    drop(Store::open(&f.db, &f.backups).unwrap());
    let c = Connection::open(&f.db).unwrap();
    let mut stmt = c.prepare("SELECT m.name, p.name, p.type FROM sqlite_master m, pragma_table_info(m.name) p WHERE m.type='table'").unwrap();
    let cols: Vec<(String, String, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    // FTS5 shadow tables (search_index_*) hold internal blobs of plain text; they are a rebuildable projection.
    let cols: Vec<_> = cols
        .into_iter()
        .filter(|(t, _, _)| !t.starts_with("search_index"))
        .collect();
    assert!(!cols.iter().any(|(_, n, t)| t.eq_ignore_ascii_case("BLOB")
        || n.contains("token")
        || n.contains("password")
        || n == "secret"));
    assert!(cols
        .iter()
        .any(|(t, n, _)| t == "accounts" && n == "secret_ref"));
}

#[test]
fn social_account_name_upgrade_preserves_distinct_legacy_values() {
    let f = fx();
    let old = Store::open_with(&f.db, &f.backups, &MIGRATIONS[..6]).unwrap();
    drop(old);
    let conn = Connection::open(&f.db).unwrap();
    conn.execute_batch("INSERT INTO accounts(id,provider,account_kind,remote_user_id,display_name) VALUES
        ('a1','zalo','personal','1','Current'),('a2','zalo','personal','2','Same'),('a3','zalo','personal','3','');
        INSERT INTO integrations(id,account_id,provider,integration_kind,created_at,updated_at) VALUES
        ('i1','a1','zalo','personal',0,0),('i2','a2','zalo','personal',0,0),('i3','a3','zalo','personal',0,0);
        INSERT INTO social_accounts(id,integration_id,account_id,provider_user_id,display_name) VALUES
        ('s1','i1','a1','1','Earlier'),('s2','i2','a2','2','Same'),('s3','i3','a3','3',NULL);").unwrap();
    drop(conn);
    let store = Store::open(&f.db, &f.backups).unwrap();
    assert_eq!(store.schema_version().unwrap(), 13);
    assert_eq!(
        count(
            &f.db,
            "SELECT COUNT(*) FROM pragma_table_info('social_accounts') WHERE name='display_name'"
        ),
        0
    );
    assert_eq!(count(&f.db, "SELECT COUNT(*) FROM legacy_social_account_names WHERE account_id='a1' AND display_name='Earlier'"), 1);
    assert_eq!(count(&f.db, "SELECT COUNT(*) FROM legacy_social_account_names WHERE account_id='a3' AND display_name IS NULL"), 1);
    assert_eq!(
        count(
            &f.db,
            "SELECT COUNT(*) FROM legacy_social_account_names WHERE account_id='a2'"
        ),
        0
    );
    assert_eq!(
        count(
            &f.db,
            "SELECT COUNT(*) FROM accounts WHERE id='a1' AND display_name='Current'"
        ),
        1
    );
    store
        .upsert_zalo_cache("1", Some("Updated"), &[], &[], false)
        .unwrap();
    store
        .upsert_zalo_profile("1", Some("Profile"), None, Some(Some("Status")))
        .unwrap();
    assert_eq!(
        store
            .zalo_account_names()
            .unwrap()
            .iter()
            .find(|(id, _)| id == "1")
            .unwrap()
            .1
            .as_deref(),
        Some("Profile")
    );
    assert_eq!(
        store
            .zalo_cache(Some("1"))
            .unwrap()
            .unwrap()
            .status_text
            .as_deref(),
        Some("Status")
    );
    store.delete_zalo_account("1").unwrap();
    assert_eq!(
        count(
            &f.db,
            "SELECT COUNT(*) FROM legacy_social_account_names WHERE account_id='a1'"
        ),
        0
    );
}
