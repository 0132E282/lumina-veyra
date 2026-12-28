//! What the Messenger and Discord backends need from their host: the desktop app's data folders, the UI event feed and the
//! async runtime (page reports arrive on plain reader threads).
use serde_json::Value;
use std::{
    future::Future,
    path::{Path, PathBuf},
    sync::OnceLock,
};

/// Same folders as Tauri's `app_data_dir` / `app_local_data_dir`, so data saved by the desktop app stays where it is.
const APP_ID: &str = "app.luminaveyra.desktop";

pub fn app_data_dir() -> Result<PathBuf, String> {
    dirs::data_dir()
        .map(|dir| dir.join(APP_ID))
        .ok_or_else(|| "Không tìm được thư mục dữ liệu.".to_owned())
}

pub fn app_local_data_dir() -> Result<PathBuf, String> {
    dirs::data_local_dir()
        .map(|dir| dir.join(APP_ID))
        .ok_or_else(|| "Không tìm được thư mục hồ sơ.".to_owned())
}

/// Folders where a packaged app keeps its resources, relative to this binary.
pub fn resource_dirs(exe: &Path) -> Vec<PathBuf> {
    let Some(dir) = exe.parent() else {
        return Vec::new();
    };
    let mut paths = Vec::new();
    // macOS: Contents/MacOS/lumina -> Contents/Resources. Linux: <prefix>/bin -> <prefix>/lib/<product>.
    if let Some(parent) = dir.parent() {
        paths.push(parent.join("Resources"));
        paths.push(parent.join("lib").join("Lumina Veyra AI Video"));
    }
    // Windows: resources sit beside the executable.
    paths.push(dir.to_path_buf());
    paths
}

/// Sends an event to the desktop UI (`GET /v1/events`).
pub fn emit(topic: &str, event: Value) {
    crate::events::publish(topic, event);
}

static RUNTIME: OnceLock<tokio::runtime::Handle> = OnceLock::new();

/// Remembers the service runtime; called before any command that may start a page reader.
pub fn attach_runtime() {
    if let Ok(handle) = tokio::runtime::Handle::try_current() {
        let _ = RUNTIME.set(handle);
    }
}

pub fn spawn<F>(future: F)
where
    F: Future<Output = ()> + Send + 'static,
{
    if let Some(handle) = RUNTIME.get() {
        handle.spawn(future);
    }
}
