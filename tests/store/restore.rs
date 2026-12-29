//! Backup/restore fixtures (TASK-028). Isolated temp dirs only; the "live" DB here is a temp fixture.
use lumina_storage::*;
use rusqlite::Connection;
use std::fs;
use std::sync::Arc;

fn seeded() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open(&dir.path().join("live.db"), &dir.path().join("bk")).unwrap();
    s.insert_account("a1", "gmail", "email", "u1", "One")
        .unwrap();
    s.set_account_state("a1", "connected", Some("veyra/account/a1"))
        .unwrap();
    (dir, s)
}

fn page(i: i64) -> SyncPage {
    SyncPage {
        account_id: "a1".into(),
        resource_scope: "inbox".into(),
        expected_cursor: if i == 1 {
            None
        } else {
            Some((i - 1).to_string())
        },
        next_cursor: Some(i.to_string()),
        conversations: vec![ConversationUpsert {
            id: format!("c{i}"),
            account_id: "a1".into(),
            remote_id: format!("c{i}"),
            kind: "email".into(),
            subject: None,
            last_activity_at: Some(i),
            unread_count: None,
        }],
        messages: vec![MessageUpsert {
            id: format!("m{i}"),
            account_id: "a1".into(),
            conversation_id: format!("c{i}"),
            remote_id: Some(format!("m{i}")),
            direction: "inbound".into(),
            text: None,
            remote_at: Some(i),
            local_seq: 0,
        }],
        message_tombstones: vec![],
        now_ms: i,
    }
}

fn media(dir: &std::path::Path, s: &Store, id: &str, bytes: &[u8]) {
    let hash = sha256_hex(bytes);
    let rel = format!("{}/{}", &hash[..2], hash);
    fs::create_dir_all(dir.join(&hash[..2])).unwrap();
    fs::write(dir.join(&rel), bytes).unwrap();
    s.insert_media_asset(id, &hash, &rel, "n", "video/mp4", bytes.len() as i64)
        .unwrap();
}

#[test]
fn backup_during_active_sync_is_consistent() {
    let (dir, s) = seeded();
    let s = Arc::new(s);
    let writer = {
        let s = s.clone();
        std::thread::spawn(move || {
            for i in 1..=300 {
                s.apply_sync_page(&page(i)).unwrap();
            }
        })
    };
    let mut manifests = Vec::new();
    for n in 0..5 {
        manifests.push(s.create_backup(&dir.path().join(format!("b{n}"))).unwrap());
    }
    writer.join().unwrap();
    for n in 0..5 {
        let c = Connection::open(dir.path().join(format!("b{n}/veyra.db"))).unwrap();
        let ok: String = c
            .query_row("PRAGMA integrity_check", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ok, "ok");
        let msgs: i64 = c
            .query_row("SELECT COUNT(*) FROM messages", [], |r| r.get(0))
            .unwrap();
        let cursor: Option<String> = c
            .query_row("SELECT cursor FROM sync_states", [], |r| r.get(0))
            .ok();
        assert_eq!(
            msgs,
            cursor.map(|c| c.parse().unwrap()).unwrap_or(0),
            "page and cursor in the same snapshot"
        );
    }
}

#[test]
fn restore_verifies_media_schema_and_checksums_without_touching_live() {
    let (dir, s) = seeded();
    let media_dir = dir.path().join("media");
    media(&media_dir, &s, "x", b"hello media");
    let out = dir.path().join("b");
    let m = s.create_backup(&out).unwrap();
    let live_before = fs::read(dir.path().join("live.db")).unwrap();

    // secrets: backup holds only the reference.
    let c = Connection::open(out.join("veyra.db")).unwrap();
    let r: String = c
        .query_row("SELECT secret_ref FROM accounts", [], |r| r.get(0))
        .unwrap();
    assert_eq!(r, "veyra/account/a1");

    let ok = restore_to_staging(
        &out,
        &m,
        &media_dir,
        &dir.path().join("stage"),
        latest_version(MIGRATIONS),
    )
    .unwrap();
    assert!(ok.exists() && dir.path().join("stage/media").exists());
    assert!(matches!(
        restore_to_staging(
            &out,
            &m,
            &media_dir,
            &dir.path().join("stage"),
            latest_version(MIGRATIONS)
        ),
        Err(RestoreError::TargetNotEmpty)
    ));

    // missing media
    let empty = dir.path().join("empty-media");
    fs::create_dir_all(&empty).unwrap();
    assert_eq!(
        restore_to_staging(
            &out,
            &m,
            &empty,
            &dir.path().join("s2"),
            latest_version(MIGRATIONS)
        )
        .unwrap_err(),
        RestoreError::MediaMissing("x".into())
    );
    // bad media checksum
    let bad = dir.path().join("bad-media");
    fs::create_dir_all(bad.join(&m.media[0].managed_path[..2])).unwrap();
    fs::write(bad.join(&m.media[0].managed_path), b"tampered").unwrap();
    assert_eq!(
        restore_to_staging(
            &out,
            &m,
            &bad,
            &dir.path().join("s3"),
            latest_version(MIGRATIONS)
        )
        .unwrap_err(),
        RestoreError::MediaChecksumMismatch("x".into())
    );
    // bad db checksum
    let mut m2 = m.clone();
    m2.db_sha256 = "00".into();
    assert_eq!(
        restore_to_staging(
            &out,
            &m2,
            &media_dir,
            &dir.path().join("s4"),
            latest_version(MIGRATIONS)
        )
        .unwrap_err(),
        RestoreError::DbChecksumMismatch
    );
    // newer schema
    let mut m3 = m.clone();
    m3.schema_version = latest_version(MIGRATIONS) + 1;
    assert_eq!(
        restore_to_staging(
            &out,
            &m3,
            &media_dir,
            &dir.path().join("s5"),
            latest_version(MIGRATIONS)
        )
        .unwrap_err(),
        RestoreError::SchemaIncompatible {
            found: latest_version(MIGRATIONS) + 1,
            supported: latest_version(MIGRATIONS)
        }
    );
    assert!(
        !dir.path().join("s2").exists() && !dir.path().join("s5").exists(),
        "failed restores leave no staging data"
    );
    assert_eq!(
        fs::read(dir.path().join("live.db")).unwrap(),
        live_before,
        "live DB untouched"
    );
}

#[test]
fn restored_dispatching_job_is_unknown_and_paused_not_resent() {
    let (dir, s) = seeded();
    s.enqueue_job("j1", "publish", Some("t"), "k1", 0).unwrap();
    s.enqueue_job("j2", "render", None, "k2", 0).unwrap();
    s.claim_next_job(1, "w", 10_000).unwrap().unwrap(); // j1
    s.mark_dispatching("j1", "w", 2).unwrap();
    s.claim_next_job(1, "w", 10_000).unwrap().unwrap(); // j2 running, not dispatched
    let out = dir.path().join("b");
    let m = s.create_backup(&out).unwrap();
    let db = restore_to_staging(
        &out,
        &m,
        &dir.path().join("media"),
        &dir.path().join("stage"),
        latest_version(MIGRATIONS),
    )
    .unwrap();
    let c = Connection::open(db).unwrap();
    let st = |id: &str| -> String {
        c.query_row("SELECT state FROM jobs WHERE id=?1", [id], |r| r.get(0))
            .unwrap()
    };
    assert_eq!(
        st("j1"),
        "unknown",
        "possible side effect: reconcile, never resend"
    );
    assert_eq!(st("j2"), "queued");
    let paused: String = c
        .query_row(
            "SELECT value_json FROM settings WHERE key='scheduler.paused'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(paused, "true");
    let _ = dir;
}
