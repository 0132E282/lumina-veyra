//! Lumina-only "handled" marks: comment ids per Page in one JSON file. Nothing here reaches Facebook.
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::Mutex,
};

/// Oldest marks are dropped beyond this, so the file stays small.
const MAX_PER_PAGE: usize = 5000;
static LOCK: Mutex<()> = Mutex::new(());
const READ_ERROR: &str = "Không đọc được dấu \"đã xử lý\" lưu trên máy.";
const WRITE_ERROR: &str = "Không lưu được dấu \"đã xử lý\" trên máy.";

type Marks = BTreeMap<String, Vec<String>>;

pub fn path() -> Result<PathBuf, String> {
    Ok(lumina_common::host::app_data_dir()?.join("facebook-comment-marks.json"))
}

fn read(path: &Path) -> Result<Marks, String> {
    match std::fs::read(path) {
        // A damaged file is reported instead of being overwritten.
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| READ_ERROR.to_owned()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Marks::new()),
        Err(_) => Err(READ_ERROR.to_owned()),
    }
}

pub fn load(path: &Path, page_id: &str) -> Result<Vec<String>, String> {
    let _guard = LOCK.lock().map_err(|_| READ_ERROR.to_owned())?;
    Ok(read(path)?.remove(page_id).unwrap_or_default())
}

pub fn set(path: &Path, page_id: &str, comment_id: &str, handled: bool) -> Result<(), String> {
    let _guard = LOCK.lock().map_err(|_| WRITE_ERROR.to_owned())?;
    let mut marks = read(path)?;
    let ids = marks.entry(page_id.to_owned()).or_default();
    ids.retain(|id| id != comment_id);
    if handled {
        ids.push(comment_id.to_owned());
        let extra = ids.len().saturating_sub(MAX_PER_PAGE);
        ids.drain(..extra);
    }
    let bytes = serde_json::to_vec(&marks).map_err(|_| WRITE_ERROR.to_owned())?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|_| WRITE_ERROR.to_owned())?;
    }
    let temp = path.with_extension("json.tmp");
    std::fs::write(&temp, bytes)
        .and_then(|()| std::fs::rename(&temp, path))
        .map_err(|_| WRITE_ERROR.to_owned())
}
