use std::fs;
use std::path::{Path, PathBuf};

pub const MAX_JSON_BYTES: usize = 32 * 1024 * 1024;
pub const MAX_BLOB_BYTES: usize = 200 * 1024 * 1024;
const DATA_FOLDER: &str = "Lumina Veyra";
const APP_DATA_DIR: &str = "app.luminaveyra.desktop";

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 80
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

fn default_root() -> Result<PathBuf, String> {
    dirs::data_dir()
        .map(|path| path.join(APP_DATA_DIR))
        .ok_or_else(|| "Không tìm thấy thư mục dữ liệu ứng dụng.".to_owned())
}

fn location_file() -> Result<PathBuf, String> {
    Ok(default_root()?.join("storage-location.json"))
}

fn root() -> Result<PathBuf, String> {
    if let Ok(text) = fs::read_to_string(location_file()?) {
        if let Some(path) = serde_json::from_str::<serde_json::Value>(&text)
            .ok()
            .and_then(|value| {
                value
                    .get("path")
                    .and_then(|path| path.as_str().map(PathBuf::from))
            })
        {
            if path.is_dir() {
                return Ok(path);
            }
        }
    }
    default_root()
}

fn project_dir(id: &str) -> Result<PathBuf, String> {
    if !valid_name(id) {
        return Err("Mã project không hợp lệ.".to_owned());
    }
    Ok(root()?.join("projects").join(id))
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|_| "Không tạo được thư mục lưu trữ.".to_owned())?;
    }
    let temp = path.with_extension("tmp");
    fs::write(&temp, bytes).map_err(|_| "Không ghi được tệp.".to_owned())?;
    fs::rename(&temp, path).map_err(|_| "Không hoàn tất được việc ghi tệp.".to_owned())
}

pub fn project_store_list() -> Result<Vec<String>, String> {
    let dir = root()?.join("projects");
    let Ok(entries) = fs::read_dir(&dir) else {
        return Ok(Vec::new());
    };
    let mut projects = Vec::new();
    for entry in entries.flatten() {
        if let Ok(text) = fs::read_to_string(entry.path().join("project.json")) {
            projects.push(text);
        }
    }
    Ok(projects)
}

pub fn project_store_save(id: String, json: String, keep: Vec<String>) -> Result<(), String> {
    if json.len() > MAX_JSON_BYTES {
        return Err("Project quá lớn để lưu.".to_owned());
    }
    let dir = project_dir(&id)?;
    write_atomic(&dir.join("project.json"), json.as_bytes())?;
    if let Ok(entries) = fs::read_dir(dir.join("blobs")) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if !keep.iter().any(|kept| *kept == name) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    Ok(())
}

pub fn project_store_blob_put(id: &str, name: &str, bytes: &[u8]) -> Result<(), String> {
    if !valid_name(name) {
        return Err("Tên tệp không hợp lệ.".to_owned());
    }
    if bytes.len() > MAX_BLOB_BYTES {
        return Err("Tệp quá lớn để lưu.".to_owned());
    }
    let path = project_dir(id)?.join("blobs").join(name);
    if path.exists() {
        return Ok(());
    }
    write_atomic(&path, bytes)
}

pub fn project_store_blob_get(id: &str, name: &str) -> Result<Vec<u8>, String> {
    if !valid_name(name) {
        return Err("Tên tệp không hợp lệ.".to_owned());
    }
    let path = project_dir(id)?.join("blobs").join(name);
    fs::read(path).map_err(|_| "Không tìm thấy tệp đã lưu.".to_owned())
}

pub fn project_store_blob_remove(id: &str, name: &str) {
    if let (true, Ok(dir)) = (valid_name(name), project_dir(id)) {
        let _ = fs::remove_file(dir.join("blobs").join(name));
    }
}

pub fn project_store_remove(id: String) -> Result<(), String> {
    let dir = project_dir(&id)?;
    if dir.exists() {
        fs::remove_dir_all(dir).map_err(|_| "Không xóa được project.".to_owned())?;
    }
    Ok(())
}

fn state_path(name: &str) -> Result<PathBuf, String> {
    if !valid_name(name) {
        return Err("Tên trạng thái không hợp lệ.".to_owned());
    }
    Ok(root()?.join("state").join(format!("{name}.json")))
}

pub fn app_state_get(name: String) -> Result<Option<String>, String> {
    Ok(fs::read_to_string(state_path(&name)?).ok())
}

pub fn app_state_put(name: String, json: String) -> Result<(), String> {
    if json.len() > MAX_JSON_BYTES {
        return Err("Trạng thái quá lớn để lưu.".to_owned());
    }
    write_atomic(&state_path(&name)?, json.as_bytes())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    path: String,
    is_default: bool,
}

fn location() -> Result<Location, String> {
    let current = root()?;
    Ok(Location {
        is_default: current == default_root()?,
        path: current.to_string_lossy().into_owned(),
    })
}

pub fn storage_location_get() -> Result<Location, String> {
    location()
}

#[derive(serde::Serialize)]
pub struct Suggestion {
    label: String,
    path: String,
}

pub fn storage_location_suggestions() -> Vec<Suggestion> {
    let mut found = Vec::new();
    if let Some(desktop) = dirs::desktop_dir() {
        if desktop.is_dir() {
            found.push(Suggestion {
                label: "Desktop".to_owned(),
                path: desktop.to_string_lossy().into_owned(),
            });
        }
    }
    if let Some(home) = dirs::home_dir() {
        if let Ok(entries) = fs::read_dir(home.join("Library/CloudStorage")) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if !name.starts_with("GoogleDrive") {
                    continue;
                }
                let drive = entry.path().join("My Drive");
                let chosen = if drive.is_dir() { drive } else { entry.path() };
                found.push(Suggestion {
                    label: format!("Google Drive ({})", name.trim_start_matches("GoogleDrive-")),
                    path: chosen.to_string_lossy().into_owned(),
                });
            }
        }
    }
    found
}

fn copy_missing(from: &Path, to: &Path) -> Result<(), String> {
    let Ok(entries) = fs::read_dir(from) else {
        return Ok(());
    };
    fs::create_dir_all(to).map_err(|_| "Không tạo được thư mục đích.".to_owned())?;
    for entry in entries.flatten() {
        let (source, target) = (entry.path(), to.join(entry.file_name()));
        if source.is_dir() {
            copy_missing(&source, &target)?;
        } else if !target.exists() {
            fs::copy(&source, &target)
                .map_err(|_| "Không chép được dữ liệu sang thư mục mới.".to_owned())?;
        }
    }
    Ok(())
}

pub fn storage_location_set(path: Option<String>) -> Result<Location, String> {
    let old = root()?;
    let new_root = match path
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty())
    {
        None => default_root()?,
        Some(text) => {
            let parent = PathBuf::from(text);
            if !parent.is_absolute() || !parent.is_dir() {
                return Err("Thư mục không tồn tại hoặc không hợp lệ.".to_owned());
            }
            parent
                .canonicalize()
                .map_err(|_| "Không đọc được thư mục.")?
                .join(DATA_FOLDER)
        }
    };
    if new_root != old {
        fs::create_dir_all(&new_root).map_err(|_| "Không ghi được vào thư mục đã chọn.")?;
        for part in ["projects", "state"] {
            copy_missing(&old.join(part), &new_root.join(part))?;
        }
    }
    let file = location_file()?;
    if new_root == default_root()? {
        let _ = fs::remove_file(file);
    } else {
        write_atomic(
            &file,
            serde_json::json!({ "path": new_root.to_string_lossy() })
                .to_string()
                .as_bytes(),
        )?;
    }
    location()
}
