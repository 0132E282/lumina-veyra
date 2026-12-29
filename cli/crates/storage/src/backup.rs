//! Consistent backups and staged restore. The DB snapshot uses `VACUUM INTO` (transactionally
//! consistent even while sync writes); media is described by a manifest of content hashes.
//! Credentials are never included (the DB holds only secret_ref; the vault is separate).
//! Restored data is staged in a NEW directory, verified, and left PAUSED: jobs that may have
//! side effects are moved to `unknown` so nothing is re-sent before reconcile.

use crate::{sha256_hex, Result, Store, StoreError};
use rusqlite::{params, Connection, OpenFlags};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestEntry {
    pub asset_id: String,
    pub content_hash: String,
    pub managed_path: String,
    pub size: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackupManifest {
    pub schema_version: i64,
    pub db_sha256: String,
    pub media: Vec<ManifestEntry>,
}

fn io<T>(r: std::io::Result<T>) -> Result<T> {
    r.map_err(|e| StoreError::Io(e.kind().to_string()))
}

fn file_hash(path: &Path) -> Result<String> {
    Ok(sha256_hex(&io(fs::read(path))?))
}

impl Store {
    /// Writes `<out_dir>/veyra.db` (consistent snapshot) and returns the manifest. Media blobs are
    /// described by hash only; copying source media is a separate opt-in step.
    pub fn create_backup(&self, out_dir: &Path) -> Result<BackupManifest> {
        io(fs::create_dir_all(out_dir))?;
        let db_path = out_dir.join("veyra.db");
        if db_path.exists() {
            return Err(StoreError::Io("backup target exists".into()));
        }
        let schema_version = self.schema_version()?;
        let media = self.with_conn(|conn| {
            conn.execute("VACUUM INTO ?1", [db_path.to_string_lossy().as_ref()])?;
            let mut stmt = conn.prepare(
                "SELECT id, content_hash, managed_path, COALESCE(size,0) FROM media_assets WHERE deleted_at IS NULL ORDER BY id",
            )?;
            let rows = stmt.query_map([], |r| Ok(ManifestEntry { asset_id: r.get(0)?, content_hash: r.get(1)?, managed_path: r.get(2)?, size: r.get(3)? }))?;
            Ok(rows.collect::<std::result::Result<Vec<_>, _>>()?)
        })?;
        Ok(BackupManifest {
            schema_version,
            db_sha256: file_hash(&db_path)?,
            media,
        })
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum RestoreError {
    DbChecksumMismatch,
    /// Backup was written by a newer binary.
    SchemaIncompatible {
        found: i64,
        supported: i64,
    },
    /// Listed media blob absent or its hash differs from the manifest.
    MediaMissing(String),
    MediaChecksumMismatch(String),
    TargetNotEmpty,
    Store(String),
}

/// Restores into `staging_dir` (must not exist or be empty): verifies db checksum, schema version and
/// every media blob in `media_src_dir`, then pauses side effects. The live DB is never touched.
pub fn restore_to_staging(
    backup_dir: &Path,
    manifest: &BackupManifest,
    media_src_dir: &Path,
    staging_dir: &Path,
    supported_schema: i64,
) -> std::result::Result<PathBuf, RestoreError> {
    let src = backup_dir.join("veyra.db");
    let s = |e: &dyn std::fmt::Display| RestoreError::Store(e.to_string());
    if staging_dir.exists()
        && fs::read_dir(staging_dir)
            .map_err(|e| s(&e))?
            .next()
            .is_some()
    {
        return Err(RestoreError::TargetNotEmpty);
    }
    if manifest.schema_version > supported_schema {
        return Err(RestoreError::SchemaIncompatible {
            found: manifest.schema_version,
            supported: supported_schema,
        });
    }
    if file_hash(&src).map_err(|e| s(&e))? != manifest.db_sha256 {
        return Err(RestoreError::DbChecksumMismatch);
    }
    for m in &manifest.media {
        let p = media_src_dir.join(&m.managed_path);
        let bytes = fs::read(&p).map_err(|_| RestoreError::MediaMissing(m.asset_id.clone()))?;
        if sha256_hex(&bytes) != m.content_hash {
            return Err(RestoreError::MediaChecksumMismatch(m.asset_id.clone()));
        }
    }
    fs::create_dir_all(staging_dir).map_err(|e| s(&e))?;
    let dest = staging_dir.join("veyra.db");
    fs::copy(&src, &dest).map_err(|e| s(&e))?;
    for m in &manifest.media {
        let to = staging_dir.join("media").join(&m.managed_path);
        fs::create_dir_all(to.parent().expect("parent")).map_err(|e| s(&e))?;
        fs::copy(media_src_dir.join(&m.managed_path), to).map_err(|e| s(&e))?;
    }
    let conn =
        Connection::open_with_flags(&dest, OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(|e| s(&e))?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let tx = conn.unchecked_transaction().map_err(|e| s(&e))?;
    // Pause: scheduler flag + no active leases; jobs that may have dispatched become unknown (reconcile first).
    tx.execute("INSERT INTO settings (key, schema_version, value_json) VALUES ('scheduler.paused', 1, 'true') ON CONFLICT(key) DO UPDATE SET value_json='true'", []).map_err(|e| s(&e))?;
    tx.execute(
        "UPDATE job_attempts SET finished_at=?1, outcome='unknown' WHERE finished_at IS NULL AND dispatched_at IS NOT NULL",
        params![now],
    ).map_err(|e| s(&e))?;
    tx.execute(
        "UPDATE jobs SET state='unknown', lease_owner=NULL, lease_until=NULL
         WHERE state='running' AND EXISTS (SELECT 1 FROM job_attempts a WHERE a.job_id=jobs.id AND a.attempt=jobs.attempt AND a.dispatched_at IS NOT NULL)",
        [],
    ).map_err(|e| s(&e))?;
    tx.execute(
        "UPDATE jobs SET state='queued', lease_owner=NULL, lease_until=NULL WHERE state='running'",
        [],
    )
    .map_err(|e| s(&e))?;
    tx.commit().map_err(|e| s(&e))?;
    Ok(dest)
}
