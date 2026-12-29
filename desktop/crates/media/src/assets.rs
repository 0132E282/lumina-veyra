//! Managed import: stream source -> temp file in the managed dir (hashing while copying),
//! atomic rename to `<hash[0..2]>/<hash>`, then register metadata. The source file is never
//! modified or deleted. Stored `managed_path` is relative to the managed dir.

use lumina_veyra_store::{Store, StoreError};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

#[derive(Debug)]
pub enum MediaError {
    /// Source is not a plain regular file (symlink, directory, device) or is unreadable.
    InvalidSource,
    UnsupportedFormat,
    DiskFull,
    /// Relink candidate has different content; caller must create a new revision instead.
    IdentityMismatch,
    /// Asset is pinned by a project revision/render/job.
    InUse,
    NotFound,
    Io(String),
    Store(StoreError),
}

impl From<StoreError> for MediaError {
    fn from(e: StoreError) -> Self {
        MediaError::Store(e)
    }
}

fn map_io(e: io::Error) -> MediaError {
    if e.kind() == io::ErrorKind::StorageFull {
        MediaError::DiskFull
    } else {
        MediaError::Io(e.kind().to_string()) // kind only: no paths in errors
    }
}

/// Minimal magic-byte sniff; real probing (duration/streams) needs ffprobe and is not implemented.
pub fn sniff_mime(head: &[u8]) -> Option<&'static str> {
    const SIGNATURES: &[(&[u8], &str)] = &[
        (&[0x1A, 0x45, 0xDF, 0xA3], "video/webm"),
        (&[0x89, b'P', b'N', b'G'], "image/png"),
        (&[0xFF, 0xD8, 0xFF], "image/jpeg"),
        (b"ID3", "audio/mpeg"),
        (&[0xFF, 0xFB], "audio/mpeg"),
    ];
    if head.len() >= 12 && &head[4..8] == b"ftyp" {
        return Some("video/mp4");
    }
    if let Some(mime) = SIGNATURES
        .iter()
        .find_map(|&(prefix, mime)| head.starts_with(prefix).then_some(mime))
    {
        return Some(mime);
    }
    (head.starts_with(b"RIFF") && head.get(8..12) == Some(b"WAVE")).then_some("audio/wav")
}

fn blob_path(managed_dir: &Path, hash: &str) -> PathBuf {
    managed_dir.join(&hash[..2]).join(hash)
}

fn relative_blob(hash: &str) -> String {
    format!("{}/{}", &hash[..2], hash)
}

/// Streams `src` into a temp file; returns (temp path, hash, size, mime). `quota` simulates/enforces
/// available space (None = unlimited); exceeding it behaves like a full disk.
fn stream_copy(src: &Path, managed_dir: &Path, quota: Option<u64>) -> Result<(PathBuf, String, u64, &'static str), MediaError> {
    let meta = fs::symlink_metadata(src).map_err(|_| MediaError::InvalidSource)?;
    if !meta.file_type().is_file() {
        return Err(MediaError::InvalidSource);
    }
    let mut input = File::open(src).map_err(|_| MediaError::InvalidSource)?;
    let tmp_dir = managed_dir.join(".tmp");
    fs::create_dir_all(&tmp_dir).map_err(map_io)?;
    let tmp = tmp_dir.join(format!("import-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
    let result = (|| {
        let mut out = File::create(&tmp).map_err(map_io)?;
        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; 256 * 1024];
        let (mut total, mut head) = (0u64, Vec::new());
        loop {
            let n = input.read(&mut buf).map_err(map_io)?;
            if n == 0 {
                break;
            }
            total += n as u64;
            if quota.is_some_and(|q| total > q) {
                return Err(MediaError::DiskFull);
            }
            if head.len() < 16 {
                head.extend_from_slice(&buf[..n.min(16 - head.len())]);
            }
            hasher.update(&buf[..n]);
            out.write_all(&buf[..n]).map_err(map_io)?;
        }
        out.sync_all().map_err(map_io)?;
        let mime = sniff_mime(&head).ok_or(MediaError::UnsupportedFormat)?;
        let hash: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
        Ok((hash, total, mime))
    })();
    match result {
        Ok((hash, size, mime)) => Ok((tmp, hash, size, mime)),
        Err(e) => {
            let _ = fs::remove_file(&tmp); // never leave partial managed data
            Err(e)
        }
    }
}

fn sanitize_name(src: &Path) -> String {
    // File name only (Unicode preserved); separators and control chars cannot survive.
    src.file_name()
        .map(|n| n.to_string_lossy().chars().filter(|c| !c.is_control() && *c != '/' && *c != '\\').collect())
        .unwrap_or_default()
}

fn place_blob(tmp: &Path, managed_dir: &Path, hash: &str) -> Result<(), MediaError> {
    let dest = blob_path(managed_dir, hash);
    if dest.exists() {
        let _ = fs::remove_file(tmp); // dedup by content hash
        return Ok(());
    }
    fs::create_dir_all(dest.parent().expect("blob has parent")).map_err(map_io)?;
    fs::rename(tmp, &dest).map_err(|e| {
        let _ = fs::remove_file(tmp);
        map_io(e)
    })
}

pub fn import_file(store: &Store, managed_dir: &Path, asset_id: &str, src: &Path) -> Result<(), MediaError> {
    import_with_quota(store, managed_dir, asset_id, src, None)
}

pub fn import_with_quota(store: &Store, managed_dir: &Path, asset_id: &str, src: &Path, quota: Option<u64>) -> Result<(), MediaError> {
    let (tmp, hash, size, mime) = stream_copy(src, managed_dir, quota)?;
    place_blob(&tmp, managed_dir, &hash)?;
    if let Err(e) = store.insert_media_asset(asset_id, &hash, &relative_blob(&hash), &sanitize_name(src), mime, size as i64) {
        // Metadata failed: drop the blob only if no other asset uses it.
        if !store.media_blob_shared(&hash, asset_id).unwrap_or(true) {
            let _ = fs::remove_file(blob_path(managed_dir, &hash));
        }
        return Err(e.into());
    }
    Ok(())
}

pub fn is_present(store: &Store, managed_dir: &Path, asset_id: &str) -> Result<bool, MediaError> {
    let (hash, _, _) = store.media_asset(asset_id)?.ok_or(MediaError::NotFound)?;
    Ok(blob_path(managed_dir, &hash).is_file())
}

/// Relink: the chosen file must hash to the asset's identity; otherwise IdentityMismatch.
pub fn relink(store: &Store, managed_dir: &Path, asset_id: &str, candidate: &Path) -> Result<(), MediaError> {
    let (hash, _, _) = store.media_asset(asset_id)?.ok_or(MediaError::NotFound)?;
    let (tmp, new_hash, _, _) = stream_copy(candidate, managed_dir, None)?;
    if new_hash != hash {
        let _ = fs::remove_file(&tmp);
        return Err(MediaError::IdentityMismatch);
    }
    place_blob(&tmp, managed_dir, &hash)
}

/// Refuses while pinned by project/render/job. Soft delete only; bytes go in `gc`.
pub fn delete_asset(store: &Store, asset_id: &str, now: i64) -> Result<(), MediaError> {
    store.media_asset(asset_id)?.ok_or(MediaError::NotFound)?;
    if store.soft_delete_media_asset(asset_id, now)? {
        Ok(())
    } else {
        Err(MediaError::InUse)
    }
}

/// Removes blobs of soft-deleted, unpinned assets (never the external source). Returns assets collected.
pub fn gc(store: &Store, managed_dir: &Path) -> Result<usize, MediaError> {
    let mut n = 0;
    for (id, hash, _) in store.media_gc_candidates()? {
        if !store.media_blob_shared(&hash, &id)? {
            let p = blob_path(managed_dir, &hash);
            if p.is_file() {
                fs::remove_file(&p).map_err(map_io)?;
            }
        }
        store.remove_media_asset_row(&id)?;
        n += 1;
    }
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn mp4(extra: usize) -> Vec<u8> {
        let mut v = vec![0, 0, 0, 0x18];
        v.extend_from_slice(b"ftypisom");
        v.extend(std::iter::repeat(7u8).take(extra));
        v
    }

    struct Fx {
        dir: TempDir,
        store: Store,
    }
    fn fx() -> Fx {
        Fx { dir: tempfile::tempdir().unwrap(), store: Store::open_in_memory().unwrap() }
    }
    impl Fx {
        fn managed(&self) -> PathBuf {
            self.dir.path().join("managed")
        }
        fn src(&self, name: &str, bytes: &[u8]) -> PathBuf {
            let p = self.dir.path().join(name);
            fs::write(&p, bytes).unwrap();
            p
        }
    }

    #[test]
    fn unicode_name_import_dedup_and_source_untouched() {
        let f = fx();
        let src = f.src("Video Tiếng Việt – tết 🎬.mp4", &mp4(1000));
        import_file(&f.store, &f.managed(), "a1", &src).unwrap();
        import_file(&f.store, &f.managed(), "a2", &src).unwrap();
        let (hash, path, _) = f.store.media_asset("a1").unwrap().unwrap();
        assert_eq!(path, format!("{}/{}", &hash[..2], hash));
        assert!(is_present(&f.store, &f.managed(), "a1").unwrap());
        assert!(src.exists(), "source stays");
        let blobs: Vec<_> = fs::read_dir(f.managed().join(&hash[..2])).unwrap().collect();
        assert_eq!(blobs.len(), 1, "identical content stored once");
        assert_eq!(fs::read_dir(f.managed().join(".tmp")).unwrap().count(), 0, "no temp leftovers");
    }

    #[test]
    fn large_file_streams_with_correct_hash() {
        let f = fx();
        let data = mp4(24 * 1024 * 1024);
        let src = f.src("big.mp4", &data);
        import_file(&f.store, &f.managed(), "big", &src).unwrap();
        let (hash, _, _) = f.store.media_asset("big").unwrap().unwrap();
        let expect: String = Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hash, expect);
    }

    #[test]
    fn bad_format_traversal_and_symlink_sources_are_rejected_cleanly() {
        let f = fx();
        let bad = f.src("notmedia.mp4", b"this is plain text, not media");
        assert!(matches!(import_file(&f.store, &f.managed(), "x", &bad), Err(MediaError::UnsupportedFormat)));
        assert!(matches!(import_file(&f.store, &f.managed(), "x", &f.dir.path().join("sub/../../etc/passwd")), Err(MediaError::InvalidSource)));
        assert!(matches!(import_file(&f.store, &f.managed(), "x", f.dir.path()), Err(MediaError::InvalidSource)), "directory");
        #[cfg(unix)]
        {
            let real = f.src("real.mp4", &mp4(10));
            let link = f.dir.path().join("link.mp4");
            std::os::unix::fs::symlink(&real, &link).unwrap();
            assert!(matches!(import_file(&f.store, &f.managed(), "x", &link), Err(MediaError::InvalidSource)));
        }
        assert!(f.store.media_asset("x").unwrap().is_none());
        assert_eq!(fs::read_dir(f.managed().join(".tmp")).unwrap().count(), 0);
    }

    #[test]
    fn disk_full_leaves_no_partial_file_or_row() {
        let f = fx();
        let src = f.src("a.mp4", &mp4(100_000));
        assert!(matches!(import_with_quota(&f.store, &f.managed(), "a", &src, Some(1000)), Err(MediaError::DiskFull)));
        assert!(f.store.media_asset("a").unwrap().is_none());
        assert_eq!(fs::read_dir(f.managed().join(".tmp")).unwrap().count(), 0);
    }

    #[test]
    fn relink_requires_same_identity() {
        let f = fx();
        let src = f.src("a.mp4", &mp4(500));
        import_file(&f.store, &f.managed(), "a", &src).unwrap();
        let (hash, _, _) = f.store.media_asset("a").unwrap().unwrap();
        fs::remove_file(f.managed().join(&hash[..2]).join(&hash)).unwrap();
        assert!(!is_present(&f.store, &f.managed(), "a").unwrap(), "missing blob detected");
        let other = f.src("other.mp4", &mp4(501));
        assert!(matches!(relink(&f.store, &f.managed(), "a", &other), Err(MediaError::IdentityMismatch)));
        assert!(!is_present(&f.store, &f.managed(), "a").unwrap());
        relink(&f.store, &f.managed(), "a", &src).unwrap();
        assert!(is_present(&f.store, &f.managed(), "a").unwrap());
    }

    #[test]
    fn pinned_asset_cannot_be_deleted_and_gc_respects_pins() {
        let f = fx();
        let src = f.src("a.mp4", &mp4(500));
        import_file(&f.store, &f.managed(), "a", &src).unwrap();
        import_file(&f.store, &f.managed(), "b", &src).unwrap(); // shares blob
        f.store.create_project("p", "T", "opencut", "0", 1).unwrap();
        f.store.save_project_revision("p", 0, 1, "{}", &["a"], 2).unwrap();
        assert!(matches!(delete_asset(&f.store, "a", 5), Err(MediaError::InUse)), "used by a project revision");
        // b is unpinned: deletable, but the shared blob must survive while a is live.
        delete_asset(&f.store, "b", 5).unwrap();
        assert_eq!(gc(&f.store, &f.managed()).unwrap(), 1);
        assert!(is_present(&f.store, &f.managed(), "a").unwrap(), "blob still used by pinned asset");
        assert!(f.store.media_asset("b").unwrap().is_none());
        // Active job pins too.
        f.store.enqueue_job("j", "render", Some("a"), "k", 0).unwrap();
        assert!(matches!(delete_asset(&f.store, "a", 6), Err(MediaError::InUse)));
        assert!(src.exists());
    }

    #[test]
    fn gc_removes_blob_of_unpinned_deleted_asset_only() {
        let f = fx();
        let src = f.src("a.mp4", &mp4(500));
        import_file(&f.store, &f.managed(), "a", &src).unwrap();
        let (hash, _, _) = f.store.media_asset("a").unwrap().unwrap();
        delete_asset(&f.store, "a", 1).unwrap();
        assert_eq!(gc(&f.store, &f.managed()).unwrap(), 1);
        assert!(!f.managed().join(&hash[..2]).join(&hash).exists());
        assert!(src.exists(), "external source never deleted");
    }
}
