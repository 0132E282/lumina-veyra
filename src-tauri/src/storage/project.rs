//! Lưu project video và trạng thái Agent thành tệp trong thư mục dữ liệu của app (không phụ thuộc kho trình duyệt).
//! - `projects/<id>/project.json`: nội dung project; mỗi Blob (video, ảnh) là một tệp trong `projects/<id>/blobs/<tên>`.
//! - `state/<tên>.json`: trạng thái nhỏ của giao diện (cuộc trò chuyện Agent, bước quy trình đang chờ).
//! Chỉ ghi trong hai thư mục này; id và tên tệp chỉ gồm chữ, số, `-` và `_`.

use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

const MAX_JSON_BYTES: usize = 32 * 1024 * 1024;
const MAX_BLOB_BYTES: usize = 200 * 1024 * 1024;

fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 80 && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

const DATA_FOLDER: &str = "Lumina Veyra";

fn default_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|_| "Không tìm thấy thư mục dữ liệu ứng dụng.".to_owned())
}

fn location_file(app: &tauri::AppHandle) -> Result<PathBuf, String> { Ok(default_root(app)?.join("storage-location.json")) }

/// Thư mục lưu người dùng đã chọn (nếu còn tồn tại), ngược lại là thư mục dữ liệu mặc định của app.
fn root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Ok(text) = fs::read_to_string(location_file(app)?) {
        if let Some(path) = serde_json::from_str::<serde_json::Value>(&text).ok().and_then(|value| value.get("path").and_then(|path| path.as_str().map(PathBuf::from))) {
            if path.is_dir() { return Ok(path); }
        }
    }
    default_root(app)
}

fn project_dir(app: &tauri::AppHandle, id: &str) -> Result<PathBuf, String> {
    if !valid_name(id) { return Err("Mã project không hợp lệ.".to_owned()); }
    Ok(root(app)?.join("projects").join(id))
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() { fs::create_dir_all(parent).map_err(|_| "Không tạo được thư mục lưu trữ.".to_owned())?; }
    let temp = path.with_extension("tmp");
    fs::write(&temp, bytes).map_err(|_| "Không ghi được tệp.".to_owned())?;
    fs::rename(&temp, path).map_err(|_| "Không hoàn tất được việc ghi tệp.".to_owned())
}

/// Nội dung JSON của mọi project đã lưu.
#[tauri::command]
pub fn project_store_list(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    let dir = root(&app)?.join("projects");
    let Ok(entries) = fs::read_dir(&dir) else { return Ok(Vec::new()); };
    let mut projects = Vec::new();
    for entry in entries.flatten() {
        if let Ok(text) = fs::read_to_string(entry.path().join("project.json")) { projects.push(text); }
    }
    Ok(projects)
}

/// Ghi project; xóa các tệp Blob không còn nằm trong `keep`.
#[tauri::command]
pub fn project_store_save(app: tauri::AppHandle, id: String, json: String, keep: Vec<String>) -> Result<(), String> {
    if json.len() > MAX_JSON_BYTES { return Err("Project quá lớn để lưu.".to_owned()); }
    let dir = project_dir(&app, &id)?;
    write_atomic(&dir.join("project.json"), json.as_bytes())?;
    if let Ok(entries) = fs::read_dir(dir.join("blobs")) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if !keep.iter().any(|kept| *kept == name) { let _ = fs::remove_file(entry.path()); }
        }
    }
    Ok(())
}

/// Ghi một Blob (thân yêu cầu là byte thô; tên project và tên tệp nằm ở header).
#[tauri::command]
pub async fn project_store_blob_put(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let header = |key: &str| request.headers().get(key).and_then(|value| value.to_str().ok()).map(str::to_owned).unwrap_or_default();
    let (id, name) = (header("x-project-id"), header("x-blob-name"));
    if !valid_name(&name) { return Err("Tên tệp không hợp lệ.".to_owned()); }
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("Dữ liệu không hợp lệ.".to_owned()); };
    if bytes.len() > MAX_BLOB_BYTES { return Err("Tệp quá lớn để lưu.".to_owned()); }
    let path = project_dir(&app, &id)?.join("blobs").join(&name);
    if path.exists() { return Ok(()); }
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || write_atomic(&path, &bytes)).await.map_err(|_| "Không ghi được tệp.".to_owned())?
}

#[tauri::command]
pub async fn project_store_blob_get(app: tauri::AppHandle, id: String, name: String) -> Result<tauri::ipc::Response, String> {
    if !valid_name(&name) { return Err("Tên tệp không hợp lệ.".to_owned()); }
    let path = project_dir(&app, &id)?.join("blobs").join(&name);
    tauri::async_runtime::spawn_blocking(move || fs::read(path))
        .await
        .map_err(|_| "Không đọc được tệp.".to_owned())?
        .map(tauri::ipc::Response::new)
        .map_err(|_| "Không tìm thấy tệp đã lưu.".to_owned())
}

#[tauri::command]
pub fn project_store_remove(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let dir = project_dir(&app, &id)?;
    if dir.exists() { fs::remove_dir_all(dir).map_err(|_| "Không xóa được project.".to_owned())?; }
    Ok(())
}

fn state_path(app: &tauri::AppHandle, name: &str) -> Result<PathBuf, String> {
    if !valid_name(name) { return Err("Tên trạng thái không hợp lệ.".to_owned()); }
    Ok(root(app)?.join("state").join(format!("{name}.json")))
}

#[tauri::command]
pub fn app_state_get(app: tauri::AppHandle, name: String) -> Result<Option<String>, String> {
    Ok(fs::read_to_string(state_path(&app, &name)?).ok())
}

#[tauri::command]
pub fn app_state_put(app: tauri::AppHandle, name: String, json: String) -> Result<(), String> {
    if json.len() > MAX_JSON_BYTES { return Err("Trạng thái quá lớn để lưu.".to_owned()); }
    write_atomic(&state_path(&app, &name)?, json.as_bytes())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Location { path: String, is_default: bool }

fn location(app: &tauri::AppHandle) -> Result<Location, String> {
    let current = root(app)?;
    Ok(Location { is_default: current == default_root(app)?, path: current.to_string_lossy().into_owned() })
}

#[tauri::command]
pub fn storage_location_get(app: tauri::AppHandle) -> Result<Location, String> { location(&app) }

#[derive(serde::Serialize)]
pub struct Suggestion { label: String, path: String }

/// Gợi ý nhanh: Desktop và thư mục Google Drive đã đồng bộ trên máy (Drive for Desktop), nếu có.
#[tauri::command]
pub fn storage_location_suggestions(app: tauri::AppHandle) -> Vec<Suggestion> {
    let mut found = Vec::new();
    if let Ok(desktop) = app.path().desktop_dir() { if desktop.is_dir() { found.push(Suggestion { label: "Desktop".to_owned(), path: desktop.to_string_lossy().into_owned() }); } }
    if let Ok(home) = app.path().home_dir() {
        if let Ok(entries) = fs::read_dir(home.join("Library/CloudStorage")) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if !name.starts_with("GoogleDrive") { continue; }
                let drive = entry.path().join("My Drive");
                let chosen = if drive.is_dir() { drive } else { entry.path() };
                found.push(Suggestion { label: format!("Google Drive ({})", name.trim_start_matches("GoogleDrive-")), path: chosen.to_string_lossy().into_owned() });
            }
        }
    }
    found
}

/// Mở hộp thoại chọn thư mục của hệ điều hành (hiện hỗ trợ macOS); người dùng hủy thì trả về None.
#[tauri::command]
pub async fn storage_location_pick() -> Result<Option<String>, String> {
    if !cfg!(target_os = "macos") { return Err("Máy này chưa hỗ trợ hộp chọn thư mục; hãy dán đường dẫn thư mục.".to_owned()); }
    tauri::async_runtime::spawn_blocking(|| {
        let output = std::process::Command::new("osascript")
            .args(["-e", "POSIX path of (choose folder with prompt \"Chọn thư mục lưu dữ liệu Lumina Veyra\")"])
            .output()
            .map_err(|_| "Không mở được hộp chọn thư mục.".to_owned())?;
        if !output.status.success() { return Ok(None); }
        let chosen = String::from_utf8_lossy(&output.stdout).trim().to_owned();
        Ok(if chosen.is_empty() { None } else { Some(chosen) })
    }).await.map_err(|_| "Không mở được hộp chọn thư mục.".to_owned())?
}

fn copy_missing(from: &Path, to: &Path) -> Result<(), String> {
    let Ok(entries) = fs::read_dir(from) else { return Ok(()); };
    fs::create_dir_all(to).map_err(|_| "Không tạo được thư mục đích.".to_owned())?;
    for entry in entries.flatten() {
        let (source, target) = (entry.path(), to.join(entry.file_name()));
        if source.is_dir() { copy_missing(&source, &target)?; }
        else if !target.exists() { fs::copy(&source, &target).map_err(|_| "Không chép được dữ liệu sang thư mục mới.".to_owned())?; }
    }
    Ok(())
}

/// Đổi nơi lưu: `path` là thư mục cha (ví dụ Desktop hoặc thư mục Google Drive đã đồng bộ); `None` quay về mặc định.
/// Dữ liệu hiện có được chép sang (thư mục cũ giữ nguyên).
#[tauri::command]
pub fn storage_location_set(app: tauri::AppHandle, path: Option<String>) -> Result<Location, String> {
    let old = root(&app)?;
    let new_root = match path.as_deref().map(str::trim).filter(|text| !text.is_empty()) {
        None => default_root(&app)?,
        Some(text) => {
            let parent = PathBuf::from(text);
            if !parent.is_absolute() || !parent.is_dir() { return Err("Thư mục không tồn tại hoặc không hợp lệ.".to_owned()); }
            parent.canonicalize().map_err(|_| "Không đọc được thư mục.".to_owned())?.join(DATA_FOLDER)
        }
    };
    if new_root != old {
        fs::create_dir_all(&new_root).map_err(|_| "Không ghi được vào thư mục đã chọn.".to_owned())?;
        for part in ["projects", "state"] { copy_missing(&old.join(part), &new_root.join(part))?; }
    }
    let file = location_file(&app)?;
    if new_root == default_root(&app)? { let _ = fs::remove_file(file); }
    else { write_atomic(&file, serde_json::json!({ "path": new_root.to_string_lossy() }).to_string().as_bytes())?; }
    location(&app)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_restricted() {
        assert!(valid_name("a1-b_2"));
        assert!(!valid_name("../x"));
        assert!(!valid_name(""));
        assert!(!valid_name("a/b"));
    }
}
