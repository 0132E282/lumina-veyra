//! Engine-agnostic versioned project service on top of the store. The editor document is an
//! opaque JSON string owned by the editor engine (OpenCut once TASK-015 passes); this layer
//! only enforces schema version, engine identity, asset identity and optimistic revisions.

use lumina_veyra_store::{sha256_hex, Store, StoreError};
use std::path::{Path, PathBuf};

/// Highest document schema this binary understands. Newer documents are rejected, not downgraded.
pub const SUPPORTED_SCHEMA_VERSION: i64 = 1;

#[derive(Debug)]
pub enum ProjectError {
    /// Document (or stored revision) has a newer schema than this binary supports.
    SchemaIncompatible { found: i64, supported: i64 },
    EngineMismatch,
    /// Asset id unknown or soft-deleted.
    AssetUnknown,
    /// Asset known but its managed file is missing (needs relink).
    MediaMissing,
    /// Stored hash does not match stored document.
    Corrupt,
    NotFound,
    Store(StoreError),
}

impl From<StoreError> for ProjectError {
    fn from(e: StoreError) -> Self {
        match e {
            StoreError::NotFound => ProjectError::NotFound,
            other => ProjectError::Store(other),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectDocument {
    pub engine_id: String,
    pub engine_version: String,
    pub schema_version: i64,
    pub document_json: String,
    pub asset_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoadedProject {
    pub revision: i64,
    pub document: ProjectDocument,
}

pub struct ProjectService<'a> {
    pub store: &'a Store,
    pub managed_dir: &'a Path,
}

impl<'a> ProjectService<'a> {
    pub fn create(&self, id: &str, title: &str, engine_id: &str, engine_version: &str, now: i64) -> Result<(), ProjectError> {
        Ok(self.store.create_project(id, title, engine_id, engine_version, now)?)
    }

    /// Asset resolver: ids -> absolute managed paths. Unknown/deleted -> AssetUnknown, missing file -> MediaMissing.
    pub fn resolve_assets(&self, ids: &[String]) -> Result<Vec<PathBuf>, ProjectError> {
        ids.iter()
            .map(|id| {
                let (_, rel, deleted) = self.store.media_asset(id)?.ok_or(ProjectError::AssetUnknown)?;
                if deleted.is_some() {
                    return Err(ProjectError::AssetUnknown);
                }
                let path = self.managed_dir.join(rel);
                if path.is_file() { Ok(path) } else { Err(ProjectError::MediaMissing) }
            })
            .collect()
    }

    /// Saves revision `expected_revision + 1`. Stale revisions surface as `Store(Conflict{..})`
    /// carrying the current document; engine id/version of a project never change.
    pub fn save(&self, project_id: &str, expected_revision: i64, doc: &ProjectDocument, now: i64) -> Result<i64, ProjectError> {
        if doc.schema_version > SUPPORTED_SCHEMA_VERSION || doc.schema_version < 1 {
            return Err(ProjectError::SchemaIncompatible { found: doc.schema_version, supported: SUPPORTED_SCHEMA_VERSION });
        }
        let (_, _, engine_id, engine_version) = self.store.project_head(project_id)?.ok_or(ProjectError::NotFound)?;
        if engine_id != doc.engine_id || engine_version != doc.engine_version {
            return Err(ProjectError::EngineMismatch);
        }
        self.resolve_assets(&doc.asset_ids)?;
        let ids: Vec<&str> = doc.asset_ids.iter().map(String::as_str).collect();
        Ok(self.store.save_project_revision(project_id, expected_revision, doc.schema_version, &doc.document_json, &ids, now)?)
    }

    pub fn load(&self, project_id: &str) -> Result<LoadedProject, ProjectError> {
        let (_, revision, engine_id, engine_version) = self.store.project_head(project_id)?.ok_or(ProjectError::NotFound)?;
        let (schema, json, hash, assets) = self.store.project_revision(project_id, revision)?.ok_or(ProjectError::NotFound)?;
        if schema > SUPPORTED_SCHEMA_VERSION {
            return Err(ProjectError::SchemaIncompatible { found: schema, supported: SUPPORTED_SCHEMA_VERSION });
        }
        if sha256_hex(json.as_bytes()) != hash {
            return Err(ProjectError::Corrupt);
        }
        Ok(LoadedProject {
            revision,
            document: ProjectDocument { engine_id, engine_version, schema_version: schema, document_json: json, asset_ids: assets },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn doc(json: &str, assets: &[&str]) -> ProjectDocument {
        ProjectDocument { engine_id: "opencut".into(), engine_version: "pin-1".into(), schema_version: 1, document_json: json.into(), asset_ids: assets.iter().map(|s| s.to_string()).collect() }
    }

    #[test]
    fn round_trip_survives_restart_and_stale_save_conflicts() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("p.db");
        let managed = dir.path().join("managed");
        fs::create_dir_all(managed.join("ab")).unwrap();
        fs::write(managed.join("ab/abcd"), b"x").unwrap();
        let backups = dir.path().join("bk");
        let store = Store::open(&db, &backups).unwrap();
        store.insert_media_asset("asset1", "abcd", "ab/abcd", "clip.mp4", "video/mp4", 1).unwrap();
        let svc = ProjectService { store: &store, managed_dir: &managed };
        svc.create("p1", "T", "opencut", "pin-1", 1).unwrap();
        assert_eq!(svc.save("p1", 0, &doc(r#"{"tracks":[1]}"#, &["asset1"]), 2).unwrap(), 1);
        assert_eq!(svc.save("p1", 1, &doc(r#"{"tracks":[1,2]}"#, &["asset1"]), 3).unwrap(), 2);
        drop(svc);
        drop(store);

        // "Restart": reopen from disk.
        let store = Store::open(&db, &backups).unwrap();
        let svc = ProjectService { store: &store, managed_dir: &managed };
        let loaded = svc.load("p1").unwrap();
        assert_eq!(loaded.revision, 2);
        assert_eq!(loaded.document, doc(r#"{"tracks":[1,2]}"#, &["asset1"]), "engine/version/asset identity unchanged");

        // Stale autosave -> CONFLICT with current document, no write.
        match svc.save("p1", 1, &doc(r#"{"stale":true}"#, &["asset1"]), 4) {
            Err(ProjectError::Store(StoreError::Conflict { current_revision: 2, current })) => assert_eq!(current, r#"{"tracks":[1,2]}"#),
            other => panic!("{other:?}"),
        }
        assert_eq!(svc.load("p1").unwrap().revision, 2);
    }

    #[test]
    fn rejects_unknown_schema_engine_swap_and_bad_assets() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open_in_memory().unwrap();
        let managed = dir.path();
        let svc = ProjectService { store: &store, managed_dir: managed };
        svc.create("p", "T", "opencut", "pin-1", 1).unwrap();
        let mut d = doc("{}", &[]);
        d.schema_version = 2;
        assert!(matches!(svc.save("p", 0, &d, 2), Err(ProjectError::SchemaIncompatible { found: 2, supported: 1 })));
        let mut d = doc("{}", &[]);
        d.engine_version = "other".into();
        assert!(matches!(svc.save("p", 0, &d, 2), Err(ProjectError::EngineMismatch)));
        assert!(matches!(svc.save("p", 0, &doc("{}", &["ghost"]), 2), Err(ProjectError::AssetUnknown)));
        store.insert_media_asset("a", "h", "zz/h", "n", "video/mp4", 1).unwrap();
        assert!(matches!(svc.save("p", 0, &doc("{}", &["a"]), 2), Err(ProjectError::MediaMissing)));
        assert_eq!(store.project_head("p").unwrap().unwrap().1, 0, "rejected saves write nothing");
        assert!(matches!(svc.load("nope"), Err(ProjectError::NotFound)));
    }

    #[test]
    fn newer_stored_schema_is_blocked_on_load() {
        let store = Store::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let svc = ProjectService { store: &store, managed_dir: dir.path() };
        svc.create("p", "T", "opencut", "pin-1", 1).unwrap();
        // Written by a hypothetical newer binary directly through the store.
        store.save_project_revision("p", 0, 9, "{}", &[], 2).unwrap();
        assert!(matches!(svc.load("p"), Err(ProjectError::SchemaIncompatible { found: 9, supported: 1 })));
    }
}
