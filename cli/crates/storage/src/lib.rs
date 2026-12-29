//! SQLite store for Lumina Veyra: versioned migrations, single-writer repository,
//! atomic sync page + cursor, optimistic revisions and durable job claim.
//! Contract: system/data-and-contracts.md sections 1-3, 6-7.
//!
//! Single writer: one `Connection` behind a `Mutex`; every write runs inside a short
//! `BEGIN IMMEDIATE` transaction and never wraps a network call. Files and credentials
//! are never stored here, only managed-path references and vault references.

pub use rusqlite;
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, TransactionBehavior};
use sha2::{Digest, Sha256};
mod backup;
mod facebook_groups;
mod search;
mod zalo_cache;
pub use backup::{restore_to_staging, BackupManifest, ManifestEntry, RestoreError};
pub use facebook_groups::FacebookGroup;
pub use search::SearchHit;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};
pub use zalo_cache::{ZaloCachedGroup, ZaloCachedMessage, ZaloSnapshot};

/// A forward-only schema migration. `checksum` of the SQL is recorded and re-verified on open.
#[derive(Debug, Clone, Copy)]
pub struct Migration {
    pub version: i64,
    pub name: &'static str,
    pub sql: &'static str,
}

pub const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "initial",
        sql: include_str!("../migrations/0001_initial.sql"),
    },
    Migration {
        version: 2,
        name: "zalo_cache",
        sql: include_str!("../migrations/0002_zalo_cache.sql"),
    },
    Migration {
        version: 3,
        name: "account_profiles",
        sql: include_str!("../migrations/0003_account_profiles.sql"),
    },
    Migration {
        version: 4,
        name: "integrations",
        sql: include_str!("../migrations/0004_integrations.sql"),
    },
    Migration {
        version: 5,
        name: "zalo_contacts",
        sql: include_str!("../migrations/0005_zalo_contacts.sql"),
    },
    Migration {
        version: 6,
        name: "social_accounts",
        sql: include_str!("../migrations/0006_social_accounts.sql"),
    },
    Migration {
        version: 7,
        name: "social_account_name",
        sql: include_str!("../migrations/0007_social_account_name.sql"),
    },
    Migration {
        version: 8,
        name: "facebook_groups",
        sql: include_str!("../migrations/0008_facebook_groups.sql"),
    },
    Migration {
        version: 9,
        name: "groups",
        sql: include_str!("../migrations/0009_groups.sql"),
    },
    Migration {
        version: 10,
        name: "group_source",
        sql: include_str!("../migrations/0010_group_source.sql"),
    },
    Migration {
        version: 11,
        name: "group_image",
        sql: include_str!("../migrations/0011_group_image.sql"),
    },
    Migration {
        version: 12,
        name: "group_source_identity",
        sql: include_str!("../migrations/0012_group_source_identity.sql"),
    },
    Migration {
        version: 13,
        name: "group_local_key",
        sql: include_str!("../migrations/0013_group_local_key.sql"),
    },
];

pub fn latest_version(migrations: &[Migration]) -> i64 {
    migrations.iter().map(|m| m.version).max().unwrap_or(0)
}

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("sqlite error: {0}")]
    Sqlite(rusqlite::Error),
    #[error("io error: {0}")]
    Io(String),
    /// Database was written by a newer binary; nothing was modified.
    #[error("database schema v{db_version} is newer than supported v{supported}")]
    SchemaIncompatible { db_version: i64, supported: i64 },
    /// An applied migration's SQL differs from the recorded checksum.
    #[error("migration v{version} checksum mismatch")]
    MigrationChecksumMismatch { version: i64 },
    /// Stale expectedRevision. Carries the current data so the caller can resolve.
    #[error("conflict at revision {current_revision}")]
    Conflict {
        current_revision: i64,
        current: String,
    },
    /// Page cursor no longer matches the stored cursor (another sync advanced it).
    #[error("stale sync cursor")]
    StaleCursor,
    #[error("account mismatch")]
    AccountMismatch,
    #[error("not found")]
    NotFound,
    #[error("invalid input: {0}")]
    InvalidInput(&'static str),
    /// Test-only failure injection used by crash-atomicity fixtures.
    #[error("injected failure")]
    Injected,
}

impl From<rusqlite::Error> for StoreError {
    fn from(e: rusqlite::Error) -> Self {
        StoreError::Sqlite(e)
    }
}

pub type Result<T> = std::result::Result<T, StoreError>;

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn file_sha256(path: &Path) -> Result<String> {
    let mut file = fs::File::open(path).map_err(|e| StoreError::Io(e.to_string()))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| StoreError::Io(e.to_string()))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex(&hasher.finalize()))
}

fn pending_migrations(migrations: &[Migration], db_version: i64) -> Vec<&Migration> {
    let mut pending: Vec<_> = migrations
        .iter()
        .filter(|item| item.version > db_version)
        .collect();
    pending.sort_by_key(|item| item.version);
    pending
}

fn verify_checksums(
    migrations: &[Migration],
    applied: &[(i64, String)],
    legacy: bool,
) -> Result<()> {
    for (version, checksum) in applied {
        if legacy && *version == 2 {
            continue;
        }
        match migrations.iter().find(|m| m.version == *version) {
            Some(m) if sha256_hex(m.sql.as_bytes()) == *checksum => {}
            _ => return Err(StoreError::MigrationChecksumMismatch { version: *version }),
        }
    }
    Ok(())
}

fn validate_sync_page(tx: &rusqlite::Transaction<'_>, page: &SyncPage) -> Result<()> {
    let account_exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM accounts WHERE id=?1)",
        [&page.account_id],
        |r| r.get(0),
    )?;
    if !account_exists {
        return Err(StoreError::NotFound);
    }
    if page
        .conversations
        .iter()
        .any(|c| c.account_id != page.account_id)
        || page
            .messages
            .iter()
            .any(|m| m.account_id != page.account_id)
    {
        return Err(StoreError::AccountMismatch);
    }
    let current: Option<Option<String>> = tx
        .query_row(
            "SELECT cursor FROM sync_states WHERE account_id=?1 AND resource_scope=?2",
            params![page.account_id, page.resource_scope],
            |r| r.get(0),
        )
        .optional()?;
    if current.flatten() != page.expected_cursor {
        return Err(StoreError::StaleCursor);
    }
    Ok(())
}

fn applied_migrations(conn: &Connection) -> Result<Vec<(i64, String)>> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations')",
        [],
        |r| r.get(0),
    )?;
    if !exists {
        return Ok(Vec::new());
    }
    let mut stmt =
        conn.prepare("SELECT version, checksum FROM schema_migrations ORDER BY version")?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<std::result::Result<Vec<_>, _>>()?)
}

// One previously built prototype changed migration 2 after release. Accept only
// that exact checksum and only when its two schema additions are both present.
fn legacy_zalo_migration(conn: &Connection, applied: &[(i64, String)]) -> Result<bool> {
    let legacy = include_str!("../migrations/0002_zalo_cache_legacy_variant.sql");
    if !applied
        .iter()
        .any(|(version, checksum)| *version == 2 && *checksum == sha256_hex(legacy.as_bytes()))
    {
        return Ok(false);
    }
    let table: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='conversations'",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let index: Option<String> = conn.query_row("SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_messages_account_recent'", [], |r| r.get(0)).optional()?;
    let expected_column = "zalo_membership TEXT NOT NULL DEFAULT 'unknown' CHECK (zalo_membership IN ('unknown', 'active', 'removed'))";
    if !table.as_deref().is_some_and(|sql| sql.contains(expected_column)) || index.as_deref() != Some("CREATE INDEX idx_messages_account_recent ON messages(account_id, remote_at DESC, id DESC)") { return Err(StoreError::MigrationChecksumMismatch { version: 2 }); }
    Ok(true)
}

pub struct Store {
    conn: Mutex<Connection>,
}

impl Store {
    /// Open a compatible existing database without migrations or application writes.
    pub fn open_read_only(path: &Path) -> Result<Store> {
        let conn = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        let applied = applied_migrations(&conn)?;
        let supported = latest_version(MIGRATIONS);
        let db_version = applied.iter().map(|(v, _)| *v).max().unwrap_or(0);
        if !(2..=supported).contains(&db_version) || applied.len() != db_version as usize {
            return Err(StoreError::SchemaIncompatible {
                db_version,
                supported,
            });
        }
        let legacy = legacy_zalo_migration(&conn, &applied)?;
        verify_checksums(MIGRATIONS, &applied, legacy)?;
        Ok(Store {
            conn: Mutex::new(conn),
        })
    }
    /// Opens (creating if needed) the database at `path`, applying pending migrations.
    /// Before upgrading an existing database, a consistent backup is written into `backup_dir`
    /// and registered in `backup_records`. A database with a newer schema is rejected untouched.
    pub fn open(path: &Path, backup_dir: &Path) -> Result<Store> {
        Self::open_with(path, backup_dir, MIGRATIONS)
    }

    pub fn open_with(path: &Path, backup_dir: &Path, migrations: &[Migration]) -> Result<Store> {
        let conn = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE
                | OpenFlags::SQLITE_OPEN_CREATE
                | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        // Read-only compatibility checks first so a newer/tampered DB is never modified.
        let applied = applied_migrations(&conn)?;
        let supported = latest_version(migrations);
        let db_version = applied.iter().map(|(v, _)| *v).max().unwrap_or(0);
        if db_version > supported {
            return Err(StoreError::SchemaIncompatible {
                db_version,
                supported,
            });
        }
        let legacy = migrations
            .iter()
            .any(|m| m.version == 2 && m.sql == MIGRATIONS[1].sql)
            && legacy_zalo_migration(&conn, &applied)?;
        verify_checksums(migrations, &applied, legacy)?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "FULL")?;

        let pending = pending_migrations(migrations, db_version);
        let mut backup: Option<(PathBuf, i64)> = None;
        if !pending.is_empty() && db_version > 0 {
            backup = Some((
                Self::backup_before_upgrade(&conn, backup_dir, db_version)?,
                db_version,
            ));
        }
        for m in pending {
            Self::apply_migration_inner(
                &conn,
                m,
                legacy && m.version == 5 && m.sql == MIGRATIONS[4].sql,
            )?;
        }
        search::ensure(&conn)?;
        let store = Store {
            conn: Mutex::new(conn),
        };
        if let Some((path, from)) = backup {
            let hash = file_sha256(&path)?;
            let conn = store.lock();
            conn.execute(
                "INSERT INTO backup_records (id, created_at, schema_version, manifest_hash, state, location)
                 VALUES (?1, ?2, ?3, ?4, 'verified', ?5)",
                params![format!("pre-upgrade-v{from}-{}", now_ms()), now_ms(), from, hash, path.to_string_lossy()],
            )?;
        }
        Ok(store)
    }

    pub fn open_in_memory() -> Result<Store> {
        let conn = Connection::open_in_memory()?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        for m in MIGRATIONS {
            Self::apply_migration(&conn, m)?;
        }
        search::ensure(&conn)?;
        Ok(Store {
            conn: Mutex::new(conn),
        })
    }

    fn backup_before_upgrade(conn: &Connection, backup_dir: &Path, from: i64) -> Result<PathBuf> {
        fs::create_dir_all(backup_dir).map_err(|e| StoreError::Io(e.to_string()))?;
        let target = backup_dir.join(format!("lumina-pre-upgrade-v{from}-{}.db", now_ms()));
        if target.exists() {
            return Err(StoreError::Io("backup target already exists".to_owned()));
        }
        // Checkpoint WAL content then take a transactionally consistent copy.
        let _ = conn.query_row("PRAGMA wal_checkpoint(FULL)", [], |_| Ok(()));
        conn.execute("VACUUM INTO ?1", [target.to_string_lossy().as_ref()])?;
        Ok(target)
    }

    fn apply_migration(conn: &Connection, m: &Migration) -> Result<()> {
        Self::apply_migration_inner(conn, m, false)
    }

    fn apply_migration_inner(
        conn: &Connection,
        m: &Migration,
        skip_legacy_additions: bool,
    ) -> Result<()> {
        conn.execute_batch("BEGIN IMMEDIATE")?;
        let run = || -> Result<()> {
            conn.execute_batch(
                "CREATE TABLE IF NOT EXISTS schema_migrations (
                   version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at INTEGER NOT NULL)",
            )?;
            let sql = if skip_legacy_additions {
                m.sql
                    .split_once('\n')
                    .and_then(|(_, tail)| tail.split_once('\n'))
                    .map(|(_, tail)| tail)
                    .ok_or(StoreError::InvalidInput("migration"))?
            } else {
                m.sql
            };
            conn.execute_batch(sql)?;
            conn.execute(
                "INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?1, ?2, ?3, ?4)",
                params![m.version, m.name, sha256_hex(m.sql.as_bytes()), now_ms()],
            )?;
            Ok(())
        };
        match run() {
            Ok(()) => conn.execute_batch("COMMIT").map_err(Into::into),
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK");
                Err(e)
            }
        }
    }

    fn lock(&self) -> MutexGuard<'_, Connection> {
        // A panic inside a transaction rolls it back on drop; the connection stays usable.
        self.conn
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Runs `f` in one short IMMEDIATE transaction on the single writer; commits on Ok, rolls back on Err.
    /// Callers must not perform network I/O inside `f`.
    pub fn with_tx<R>(&self, f: impl FnOnce(&rusqlite::Transaction<'_>) -> Result<R>) -> Result<R> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let r = f(&tx)?;
        tx.commit()?;
        Ok(r)
    }

    pub fn with_conn<R>(&self, f: impl FnOnce(&Connection) -> Result<R>) -> Result<R> {
        let conn = self.lock();
        f(&conn)
    }

    pub fn schema_version(&self) -> Result<i64> {
        let conn = self.lock();
        Ok(conn.query_row(
            "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
            [],
            |r| r.get(0),
        )?)
    }

    // ---- accounts ----

    pub fn insert_account(
        &self,
        id: &str,
        provider: &str,
        kind: &str,
        remote_user_id: &str,
        display_name: &str,
    ) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "INSERT INTO accounts (id, provider, account_kind, remote_user_id, display_name) VALUES (?1,?2,?3,?4,?5)",
            params![id, provider, kind, remote_user_id, display_name],
        )?;
        Ok(())
    }

    /// Creates the account on first use and keeps its display name current afterwards (channels that have no sign-in flow of their own).
    pub fn ensure_account(
        &self,
        id: &str,
        provider: &str,
        kind: &str,
        remote_user_id: &str,
        display_name: &str,
    ) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "INSERT INTO accounts (id, provider, account_kind, remote_user_id, display_name, state) VALUES (?1,?2,?3,?4,?5,'connected')
             ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name",
            params![id, provider, kind, remote_user_id, display_name],
        )?;
        Ok(())
    }

    /// Keeps a shrunk copy of a photo that belongs to a stored message. The table is created on first use instead of by a numbered
    /// migration: it is additive, optional and must not move the schema version that backups and restores compare.
    pub fn save_message_image(
        &self,
        message_id: &str,
        account_id: &str,
        mime: &str,
        bytes: &[u8],
    ) -> Result<()> {
        let conn = self.lock();
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS message_images (
               message_id TEXT PRIMARY KEY,
               account_id TEXT NOT NULL,
               mime TEXT NOT NULL,
               bytes BLOB NOT NULL,
               created_at INTEGER NOT NULL,
               FOREIGN KEY (message_id, account_id) REFERENCES messages(id, account_id) ON DELETE CASCADE
             )",
        )?;
        conn.execute(
            "INSERT INTO message_images (message_id, account_id, mime, bytes, created_at) VALUES (?1,?2,?3,?4,?5)
             ON CONFLICT(message_id) DO UPDATE SET mime=excluded.mime, bytes=excluded.bytes",
            params![message_id, account_id, mime, bytes, now_ms()],
        )?;
        Ok(())
    }

    /// (mime, bytes) of the photo kept for a message, if any.
    pub fn message_image(&self, message_id: &str) -> Result<Option<(String, Vec<u8>)>> {
        let conn = self.lock();
        let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='message_images')", [], |r| r.get(0))?;
        if !exists {
            return Ok(None);
        }
        Ok(conn
            .query_row(
                "SELECT mime, bytes FROM message_images WHERE message_id=?1",
                [message_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?)
    }

    /// Keeps the profile picture of a person in a conversation list (`subject` is a thread id, or "self" for the account's own picture).
    /// Created on first use, like `message_images`, so it does not move the schema version.
    pub fn save_profile_image(
        &self,
        account_id: &str,
        subject: &str,
        mime: &str,
        bytes: &[u8],
    ) -> Result<()> {
        let conn = self.lock();
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS profile_images (
               account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
               subject TEXT NOT NULL,
               mime TEXT NOT NULL,
               bytes BLOB NOT NULL,
               updated_at INTEGER NOT NULL,
               PRIMARY KEY (account_id, subject)
             )",
        )?;
        conn.execute(
            "INSERT INTO profile_images (account_id, subject, mime, bytes, updated_at) VALUES (?1,?2,?3,?4,?5)
             ON CONFLICT(account_id, subject) DO UPDATE SET mime=excluded.mime, bytes=excluded.bytes, updated_at=excluded.updated_at",
            params![account_id, subject, mime, bytes, now_ms()],
        )?;
        Ok(())
    }

    /// (subject, mime, bytes) of every profile picture kept for an account.
    pub fn profile_images(&self, account_id: &str) -> Result<Vec<(String, String, Vec<u8>)>> {
        let conn = self.lock();
        let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='profile_images')", [], |r| r.get(0))?;
        if !exists {
            return Ok(vec![]);
        }
        let mut stmt = conn.prepare_cached(
            "SELECT subject, mime, bytes FROM profile_images WHERE account_id=?1",
        )?;
        let rows = stmt
            .query_map([account_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// Ids of the accounts of one provider (used to scope full-text search to them).
    pub fn account_ids(&self, provider: &str) -> Result<Vec<String>> {
        let conn = self.lock();
        let mut stmt = conn.prepare("SELECT id FROM accounts WHERE provider=?1")?;
        let rows = stmt.query_map([provider], |r| r.get::<_, String>(0))?;
        Ok(rows.collect::<std::result::Result<Vec<_>, _>>()?)
    }

    // ---- sync page + cursor ----

    pub fn apply_sync_page(&self, page: &SyncPage) -> Result<()> {
        self.apply_sync_page_with(page, &mut || Ok(()))
    }

    /// Writes upserts and advances the cursor in ONE transaction. `before_commit` runs after all
    /// writes and before COMMIT; returning Err (or panicking) rolls everything back.
    pub fn apply_sync_page_with(
        &self,
        page: &SyncPage,
        before_commit: &mut dyn FnMut() -> Result<()>,
    ) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        validate_sync_page(&tx, page)?;
        for c in &page.conversations {
            tx.execute(
                "INSERT INTO conversations (id, account_id, remote_id, kind, subject, last_activity_at, unread_count)
                 VALUES (?1,?2,?3,?4,?5,?6,?7)
                 ON CONFLICT(account_id, remote_id) DO UPDATE SET
                   kind=excluded.kind, subject=excluded.subject,
                   last_activity_at=excluded.last_activity_at, unread_count=excluded.unread_count",
                params![c.id, c.account_id, c.remote_id, c.kind, c.subject, c.last_activity_at, c.unread_count],
            )?;
        }
        for m in &page.messages {
            let sql = "INSERT INTO messages (id, account_id, conversation_id, remote_id, direction, text, remote_at, local_seq)
                       VALUES (?1,?2,?3,?4,?5,?6,?7,?8)";
            let values = params![
                m.id,
                m.account_id,
                m.conversation_id,
                m.remote_id,
                m.direction,
                m.text,
                m.remote_at,
                m.local_seq
            ];
            if m.remote_id.is_some() {
                tx.execute(
                    &format!(
                        "{sql} ON CONFLICT(account_id, remote_id) WHERE remote_id IS NOT NULL DO UPDATE SET
                           text=excluded.text, remote_at=excluded.remote_at"
                    ),
                    values,
                )?;
            } else {
                tx.execute(sql, values)?;
            }
        }
        for remote_id in &page.message_tombstones {
            tx.execute(
                "UPDATE messages SET deleted_at=?1 WHERE account_id=?2 AND remote_id=?3",
                params![page.now_ms, page.account_id, remote_id],
            )?;
        }
        tx.execute(
            "INSERT INTO sync_states (account_id, resource_scope, cursor, last_success_at, state)
             VALUES (?1,?2,?3,?4,'idle')
             ON CONFLICT(account_id, resource_scope) DO UPDATE SET cursor=excluded.cursor, last_success_at=excluded.last_success_at",
            params![page.account_id, page.resource_scope, page.next_cursor, page.now_ms],
        )?;
        before_commit()?;
        tx.commit()?;
        Ok(())
    }

    /// (remote id -> message id) of the messages already stored for one conversation (one indexed query), so a save can write only what is new.
    pub fn message_remote_ids(
        &self,
        account_id: &str,
        conversation_id: &str,
    ) -> Result<std::collections::HashMap<String, String>> {
        let conn = self.lock();
        let mut stmt = conn.prepare_cached("SELECT remote_id, id FROM messages WHERE account_id=?1 AND conversation_id=?2 AND remote_id IS NOT NULL")?;
        let ids = stmt
            .query_map(params![account_id, conversation_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })?
            .collect::<std::result::Result<_, _>>()?;
        Ok(ids)
    }

    /// Legacy Messenger scans could save the same batch under two different thread IDs.
    /// Keep the earliest copy visible. Never remove data or suppress isolated repeats.
    pub fn copied_messenger_rows(
        &self,
        account: &str,
    ) -> Result<std::collections::HashSet<String>> {
        let conn = self.lock();
        let mut stmt = conn.prepare_cached(
            "WITH ranked AS (
                SELECT id, conversation_id, direction, remote_at,
                    FIRST_VALUE(conversation_id) OVER (
                        PARTITION BY remote_at, direction, text ORDER BY rowid
                    ) AS original
                FROM messages
                WHERE account_id = ?1 AND deleted_at IS NULL AND remote_at IS NOT NULL
            ), copies AS (
                SELECT conversation_id, original FROM ranked
                WHERE conversation_id <> original
                GROUP BY conversation_id, original
                HAVING COUNT(*) >= 5 AND COUNT(DISTINCT remote_at) >= 2
                   AND SUM(direction = 'inbound') > 0
            )
            SELECT id FROM ranked JOIN copies USING (conversation_id, original)",
        )?;
        let rows = stmt.query_map(params![account], |r| r.get(0))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// The provider's id of the conversation a stored message belongs to.
    pub fn message_conversation(&self, message_id: &str) -> Result<Option<String>> {
        let conn = self.lock();
        Ok(conn.query_row(
            "SELECT c.remote_id FROM messages m JOIN conversations c ON c.id = m.conversation_id AND c.account_id = m.account_id WHERE m.id = ?1",
            [message_id],
            |r| r.get(0),
        ).optional()?)
    }

    pub fn sync_cursor(&self, account_id: &str, scope: &str) -> Result<Option<String>> {
        let conn = self.lock();
        let cursor: Option<Option<String>> = conn
            .query_row(
                "SELECT cursor FROM sync_states WHERE account_id=?1 AND resource_scope=?2",
                params![account_id, scope],
                |r| r.get(0),
            )
            .optional()?;
        Ok(cursor.flatten())
    }

    // ---- drafts (revision + optimistic conflict) ----

    pub fn create_draft(&self, id: &str, account_id: &str, body: &str, now: i64) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "INSERT INTO drafts (id, account_id, body, revision, updated_at) VALUES (?1,?2,?3,1,?4)",
            params![id, account_id, body, now],
        )?;
        Ok(())
    }

    /// Saves a draft only if `expected_revision` is current; returns the new revision.
    pub fn save_draft(
        &self,
        id: &str,
        account_id: &str,
        expected_revision: i64,
        body: &str,
        now: i64,
    ) -> Result<i64> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let row: Option<(String, i64, String)> = tx
            .query_row(
                "SELECT account_id, revision, body FROM drafts WHERE id=?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let (owner, revision, current_body) = row.ok_or(StoreError::NotFound)?;
        if owner != account_id {
            return Err(StoreError::AccountMismatch);
        }
        if revision != expected_revision {
            return Err(StoreError::Conflict {
                current_revision: revision,
                current: current_body,
            });
        }
        tx.execute(
            "UPDATE drafts SET body=?1, revision=revision+1, updated_at=?2 WHERE id=?3 AND revision=?4",
            params![body, now, id, expected_revision],
        )?;
        tx.commit()?;
        Ok(revision + 1)
    }

    // ---- video projects (immutable revisions + CONFLICT) ----

    pub fn create_project(
        &self,
        id: &str,
        title: &str,
        engine_id: &str,
        engine_version: &str,
        now: i64,
    ) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "INSERT INTO video_projects (id, title, current_revision, engine_id, engine_version, updated_at)
             VALUES (?1,?2,0,?3,?4,?5)",
            params![id, title, engine_id, engine_version, now],
        )?;
        Ok(())
    }

    /// Appends revision `expected_revision + 1` atomically (revision row, asset refs, project head).
    /// Stale `expected_revision` returns `Conflict` with the current document; nothing is written.
    pub fn save_project_revision(
        &self,
        project_id: &str,
        expected_revision: i64,
        schema_version: i64,
        document_json: &str,
        asset_ids: &[&str],
        now: i64,
    ) -> Result<i64> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let valid: bool = tx.query_row("SELECT json_valid(?1)", [document_json], |r| r.get(0))?;
        if !valid {
            return Err(StoreError::InvalidInput("document_json"));
        }
        let current: Option<i64> = tx
            .query_row(
                "SELECT current_revision FROM video_projects WHERE id=?1",
                [project_id],
                |r| r.get(0),
            )
            .optional()?;
        let current = current.ok_or(StoreError::NotFound)?;
        if current != expected_revision {
            let doc: String = tx
                .query_row(
                    "SELECT document_json FROM project_revisions WHERE project_id=?1 AND revision=?2",
                    params![project_id, current],
                    |r| r.get(0),
                )
                .optional()?
                .unwrap_or_default();
            return Err(StoreError::Conflict {
                current_revision: current,
                current: doc,
            });
        }
        let next = current + 1;
        let revision_id = format!("{project_id}:{next}");
        tx.execute(
            "INSERT INTO project_revisions (id, project_id, revision, schema_version, document_json, document_hash, created_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![revision_id, project_id, next, schema_version, document_json, sha256_hex(document_json.as_bytes()), now],
        )?;
        for asset in asset_ids {
            tx.execute(
                "INSERT OR IGNORE INTO project_asset_refs (project_revision_id, asset_id, role) VALUES (?1,?2,'source')",
                params![revision_id, asset],
            )?;
        }
        tx.execute(
            "UPDATE video_projects SET current_revision=?1, updated_at=?2 WHERE id=?3",
            params![next, now, project_id],
        )?;
        tx.commit()?;
        Ok(next)
    }

    // ---- durable jobs ----

    /// Idempotent enqueue: a repeated `idempotency_key` returns the existing job (created=false).
    pub fn enqueue_job(
        &self,
        id: &str,
        kind: &str,
        resource_id: Option<&str>,
        idempotency_key: &str,
        run_after: i64,
    ) -> Result<EnqueuedJob> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let inserted = tx.execute(
            "INSERT OR IGNORE INTO jobs (id, kind, resource_id, idempotency_key, run_after) VALUES (?1,?2,?3,?4,?5)",
            params![id, kind, resource_id, idempotency_key, run_after],
        )?;
        let job_id: String = tx.query_row(
            "SELECT id FROM jobs WHERE idempotency_key=?1",
            [idempotency_key],
            |r| r.get(0),
        )?;
        tx.commit()?;
        Ok(EnqueuedJob {
            job_id,
            created: inserted == 1,
        })
    }

    /// Claims the next due job with compare-and-set + lease in one transaction.
    pub fn claim_next_job(
        &self,
        now: i64,
        owner: &str,
        lease_ms: i64,
    ) -> Result<Option<ClaimedJob>> {
        if owner.is_empty() || lease_ms <= 0 {
            return Err(StoreError::InvalidInput("owner/lease"));
        }
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let candidate: Option<(String, String, Option<String>, i64)> = tx
            .query_row(
                "SELECT id, kind, resource_id, attempt FROM jobs
                 WHERE state IN ('queued','retry_wait') AND run_after <= ?1 AND cancel_requested_at IS NULL
                 ORDER BY run_after, id LIMIT 1",
                [now],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let Some((id, kind, resource_id, attempt)) = candidate else {
            return Ok(None);
        };
        let changed = tx.execute(
            "UPDATE jobs SET state='running', lease_owner=?1, lease_until=?2, attempt=attempt+1
             WHERE id=?3 AND state IN ('queued','retry_wait')",
            params![owner, now + lease_ms, id],
        )?;
        if changed != 1 {
            return Ok(None);
        }
        let attempt = attempt + 1;
        tx.execute(
            "INSERT INTO job_attempts (id, job_id, attempt, started_at) VALUES (?1,?2,?3,?4)",
            params![format!("{id}#{attempt}"), id, attempt, now],
        )?;
        tx.commit()?;
        Ok(Some(ClaimedJob {
            id,
            kind,
            resource_id,
            attempt,
        }))
    }

    /// Records that the side-effect request is about to be sent (state before the network call).
    pub fn mark_dispatching(&self, job_id: &str, owner: &str, now: i64) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let changed = tx.execute(
            "UPDATE job_attempts SET dispatched_at=?1
             WHERE job_id=?2 AND attempt=(SELECT attempt FROM jobs WHERE id=?2 AND state='running' AND lease_owner=?3)",
            params![now, job_id, owner],
        )?;
        if changed != 1 {
            return Err(StoreError::NotFound);
        }
        tx.commit()?;
        Ok(())
    }

    /// Expired leases: never dispatched -> back to queued; dispatched -> `unknown` (needs
    /// reconcile, never blind retry). Returns the number of recovered jobs.
    pub fn recover_expired_leases(&self, now: i64) -> Result<usize> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let expired: Vec<(String, i64, Option<i64>)> = {
            let mut stmt = tx.prepare(
                "SELECT j.id, j.attempt, a.dispatched_at FROM jobs j
                 JOIN job_attempts a ON a.job_id=j.id AND a.attempt=j.attempt
                 WHERE j.state='running' AND j.lease_until < ?1",
            )?;
            let rows = stmt.query_map([now], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
            rows.collect::<std::result::Result<Vec<_>, _>>()?
        };
        for (id, attempt, dispatched) in &expired {
            let (state, outcome) = if dispatched.is_some() {
                ("unknown", "unknown")
            } else {
                ("queued", "lease_expired")
            };
            tx.execute(
                "UPDATE jobs SET state=?1, lease_owner=NULL, lease_until=NULL WHERE id=?2",
                params![state, id],
            )?;
            tx.execute(
                "UPDATE job_attempts SET finished_at=?1, outcome=?2 WHERE job_id=?3 AND attempt=?4",
                params![now, outcome, id, attempt],
            )?;
        }
        tx.commit()?;
        Ok(expired.len())
    }

    // ---- account secret refs and capability registry ----

    pub fn set_account_state(
        &self,
        account_id: &str,
        state: &str,
        secret_ref: Option<&str>,
    ) -> Result<()> {
        let conn = self.lock();
        let n = conn.execute(
            "UPDATE accounts SET state=?1, secret_ref=?2 WHERE id=?3",
            params![state, secret_ref, account_id],
        )?;
        if n == 1 {
            Ok(())
        } else {
            Err(StoreError::NotFound)
        }
    }

    pub fn account_secret_ref(&self, account_id: &str) -> Result<Option<String>> {
        let conn = self.lock();
        let r: Option<Option<String>> = conn
            .query_row(
                "SELECT secret_ref FROM accounts WHERE id=?1",
                [account_id],
                |r| r.get(0),
            )
            .optional()?;
        r.ok_or(StoreError::NotFound)
    }

    pub fn account_state(&self, account_id: &str) -> Result<String> {
        let conn = self.lock();
        conn.query_row(
            "SELECT state FROM accounts WHERE id=?1",
            [account_id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or(StoreError::NotFound)
    }

    /// `support` must be available|unsupported|unverified (enforced by CHECK). Bumps the
    /// per-row version and the account's capability_version in one transaction.
    pub fn upsert_capability(
        &self,
        account_id: &str,
        capability: &str,
        support: &str,
        reason: Option<&str>,
        verified_at: Option<i64>,
    ) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let exists: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM accounts WHERE id=?1)",
            [account_id],
            |r| r.get(0),
        )?;
        if !exists {
            return Err(StoreError::NotFound);
        }
        tx.execute(
            "INSERT INTO account_capabilities (account_id, capability, support, reason, verified_at, version)
             VALUES (?1,?2,?3,?4,?5,1)
             ON CONFLICT(account_id, capability) DO UPDATE SET support=excluded.support, reason=excluded.reason,
               verified_at=excluded.verified_at, version=version+1",
            params![account_id, capability, support, reason, verified_at],
        )?;
        tx.execute(
            "UPDATE accounts SET capability_version=capability_version+1 WHERE id=?1",
            [account_id],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Returns (support, reason, version). Missing row means the capability was never registered.
    pub fn capability(
        &self,
        account_id: &str,
        capability: &str,
    ) -> Result<Option<(String, Option<String>, i64)>> {
        let conn = self.lock();
        Ok(conn
            .query_row(
                "SELECT support, reason, version FROM account_capabilities WHERE account_id=?1 AND capability=?2",
                params![account_id, capability],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?)
    }

    pub fn account_count(&self, provider: &str) -> Result<i64> {
        let conn = self.lock();
        Ok(conn.query_row(
            "SELECT COUNT(*) FROM accounts WHERE provider=?1",
            [provider],
            |r| r.get(0),
        )?)
    }

    pub fn message_count(&self, account_id: &str) -> Result<i64> {
        let conn = self.lock();
        Ok(conn.query_row(
            "SELECT COUNT(*) FROM messages WHERE account_id=?1",
            [account_id],
            |r| r.get(0),
        )?)
    }

    pub fn deleted_message_count(&self, account_id: &str) -> Result<i64> {
        let conn = self.lock();
        Ok(conn.query_row(
            "SELECT COUNT(*) FROM messages WHERE account_id=?1 AND deleted_at IS NOT NULL",
            [account_id],
            |r| r.get(0),
        )?)
    }

    // ---- media assets (metadata only; bytes live in the managed directory) ----

    pub fn insert_media_asset(
        &self,
        id: &str,
        content_hash: &str,
        managed_path: &str,
        original_name: &str,
        mime: &str,
        size: i64,
    ) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "INSERT INTO media_assets (id, content_hash, managed_path, original_name, mime, size) VALUES (?1,?2,?3,?4,?5,?6)",
            params![id, content_hash, managed_path, original_name, mime, size],
        )?;
        Ok(())
    }

    /// Returns (content_hash, managed_path, deleted_at).
    pub fn media_asset(&self, id: &str) -> Result<Option<(String, String, Option<i64>)>> {
        let conn = self.lock();
        Ok(conn
            .query_row(
                "SELECT content_hash, managed_path, deleted_at FROM media_assets WHERE id=?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?)
    }

    /// Pins that forbid deletion/GC: project revision refs, render outputs, active jobs targeting the asset.
    pub fn media_pin_count(&self, asset_id: &str) -> Result<i64> {
        let conn = self.lock();
        Ok(conn.query_row(
            "SELECT (SELECT COUNT(*) FROM project_asset_refs WHERE asset_id=?1)
                  + (SELECT COUNT(*) FROM render_artifacts WHERE output_asset_id=?1)
                  + (SELECT COUNT(*) FROM jobs WHERE resource_id=?1 AND state IN ('queued','running','retry_wait','unknown','waiting_auth','needs_review'))",
            [asset_id],
            |r| r.get(0),
        )?)
    }

    /// Soft-deletes only when nothing pins the asset (checked in the same transaction).
    pub fn soft_delete_media_asset(&self, id: &str, now: i64) -> Result<bool> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let pins: i64 = tx.query_row(
            "SELECT (SELECT COUNT(*) FROM project_asset_refs WHERE asset_id=?1)
                  + (SELECT COUNT(*) FROM render_artifacts WHERE output_asset_id=?1)
                  + (SELECT COUNT(*) FROM jobs WHERE resource_id=?1 AND state IN ('queued','running','retry_wait','unknown','waiting_auth','needs_review'))",
            [id],
            |r| r.get(0),
        )?;
        if pins > 0 {
            return Ok(false);
        }
        let n = tx.execute(
            "UPDATE media_assets SET deleted_at=?1 WHERE id=?2 AND deleted_at IS NULL",
            params![now, id],
        )?;
        tx.commit()?;
        Ok(n == 1)
    }

    /// Soft-deleted, unpinned assets as (id, content_hash, managed_path).
    pub fn media_gc_candidates(&self) -> Result<Vec<(String, String, String)>> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT a.id, a.content_hash, a.managed_path FROM media_assets a
             WHERE a.deleted_at IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM project_asset_refs r WHERE r.asset_id=a.id)
               AND NOT EXISTS (SELECT 1 FROM render_artifacts g WHERE g.output_asset_id=a.id)
               AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.resource_id=a.id AND j.state IN ('queued','running','retry_wait','unknown','waiting_auth','needs_review'))",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        Ok(rows.collect::<std::result::Result<Vec<_>, _>>()?)
    }

    /// True when another live asset row shares this blob (hash dedup).
    pub fn media_blob_shared(&self, content_hash: &str, except_id: &str) -> Result<bool> {
        let conn = self.lock();
        Ok(conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM media_assets WHERE content_hash=?1 AND id<>?2 AND deleted_at IS NULL)",
            params![content_hash, except_id],
            |r| r.get(0),
        )?)
    }

    pub fn remove_media_asset_row(&self, id: &str) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "DELETE FROM media_assets WHERE id=?1 AND deleted_at IS NOT NULL",
            [id],
        )?;
        Ok(())
    }

    /// Returns (title, current_revision, engine_id, engine_version).
    pub fn project_head(&self, id: &str) -> Result<Option<(String, i64, String, String)>> {
        let conn = self.lock();
        Ok(conn
            .query_row("SELECT title, current_revision, engine_id, engine_version FROM video_projects WHERE id=?1", [id], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })
            .optional()?)
    }

    /// Returns (schema_version, document_json, document_hash, asset_ids) of one immutable revision.
    pub fn project_revision(
        &self,
        project_id: &str,
        revision: i64,
    ) -> Result<Option<(i64, String, String, Vec<String>)>> {
        let conn = self.lock();
        let row: Option<(String, i64, String, String)> = conn
            .query_row(
                "SELECT id, schema_version, document_json, document_hash FROM project_revisions WHERE project_id=?1 AND revision=?2",
                params![project_id, revision],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let Some((rev_id, schema, doc, hash)) = row else {
            return Ok(None);
        };
        let mut stmt = conn.prepare("SELECT asset_id FROM project_asset_refs WHERE project_revision_id=?1 ORDER BY asset_id")?;
        let assets = stmt
            .query_map([rev_id], |r| r.get(0))?
            .collect::<std::result::Result<Vec<String>, _>>()?;
        Ok(Some((schema, doc, hash, assets)))
    }

    /// Clears only the cursor position of one scope (cached rows are untouched).
    pub fn reset_sync_cursor(&self, account_id: &str, scope: &str) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "UPDATE sync_states SET cursor=NULL WHERE account_id=?1 AND resource_scope=?2",
            params![account_id, scope],
        )?;
        Ok(())
    }

    pub fn job_state(&self, job_id: &str) -> Result<Option<String>> {
        let conn = self.lock();
        Ok(conn
            .query_row("SELECT state FROM jobs WHERE id=?1", [job_id], |r| r.get(0))
            .optional()?)
    }
}

#[derive(Debug, Clone)]
pub struct ConversationUpsert {
    pub id: String,
    pub account_id: String,
    pub remote_id: String,
    pub kind: String,
    pub subject: Option<String>,
    pub last_activity_at: Option<i64>,
    /// None = unknown (not 0).
    pub unread_count: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct MessageUpsert {
    pub id: String,
    pub account_id: String,
    pub conversation_id: String,
    pub remote_id: Option<String>,
    pub direction: String,
    pub text: Option<String>,
    pub remote_at: Option<i64>,
    pub local_seq: i64,
}

#[derive(Debug, Clone)]
pub struct SyncPage {
    pub account_id: String,
    pub resource_scope: String,
    pub expected_cursor: Option<String>,
    pub next_cursor: Option<String>,
    pub conversations: Vec<ConversationUpsert>,
    pub messages: Vec<MessageUpsert>,
    /// Remote message ids confirmed deleted by the provider for THIS account only.
    pub message_tombstones: Vec<String>,
    pub now_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnqueuedJob {
    pub job_id: String,
    pub created: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClaimedJob {
    pub id: String,
    pub kind: String,
    pub resource_id: Option<String>,
    pub attempt: i64,
}
