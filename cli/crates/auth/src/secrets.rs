//! API key của người dùng, lưu trong kho khóa của hệ điều hành (Keychain / Credential Manager / Secret Service).
//!
//! Giá trị key chỉ đi một chiều: giao diện gửi vào để lưu, không bao giờ đọc ngược ra. Biến môi trường cùng tên
//! (nếu có) được ưu tiên hơn kho khóa để tương thích cách cấu hình cũ.

use lumina_protocol::response_error;
use lumina_protocol::response_ok;
use lumina_protocol::response_serialized;
use lumina_protocol::EmptyInput;
use lumina_protocol::Request;
use lumina_protocol::Response;
use serde::Deserialize;
use serde::Serialize;
use serde_json::json;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

const SERVICE: &str = "lumina-veyra";
pub const NAMES: [&str; 3] = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"];

fn entry(name: &str) -> Result<crate::keyring::Entry, String> {
    if !NAMES.contains(&name) {
        return Err("Tên khóa không hợp lệ.".to_owned());
    }
    crate::keyring::Entry::new(SERVICE, name)
        .map_err(|_| "Không truy cập được kho khóa của hệ điều hành.".to_owned())
}

fn from_env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
}

/// Bộ nhớ đệm trong tiến trình: mỗi key chỉ đọc kho khóa một lần, tránh macOS hỏi mật khẩu Keychain lặp lại
/// (giao diện kiểm tra trạng thái key liên tục). Cập nhật khi lưu/xóa key.
fn cache() -> &'static Mutex<HashMap<String, Option<String>>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn from_keychain(name: &str) -> Option<String> {
    if let Some(hit) = cache().lock().ok()?.get(name) {
        return hit.clone();
    }
    let value = entry(name)
        .ok()
        .and_then(|e| e.get_password().ok())
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty());
    if let Ok(mut map) = cache().lock() {
        map.insert(name.to_owned(), value.clone());
    }
    value
}

/// Lấy key: biến môi trường trước, kho khóa sau. Không ghi log.
pub fn get(name: &str) -> Option<String> {
    get_all(name).into_iter().next()
}

pub fn get_all(name: &str) -> Vec<String> {
    let mut keys = Vec::new();
    if let Some(value) = from_env(name) {
        keys.push(value);
    }
    if let Some(value) = from_keychain(name) {
        let stored: Vec<String> = if value.starts_with('[') {
            serde_json::from_str(&value).unwrap_or_default()
        } else {
            vec![value]
        };
        for key in stored {
            if !keys.contains(&key) {
                keys.push(key);
            }
        }
    }
    keys
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretStatus {
    name: &'static str,
    configured: bool,
    stored_ids: Vec<String>,
    /// "env" | "keychain" | null
    source: Option<&'static str>,
}

pub fn secret_status() -> Vec<SecretStatus> {
    NAMES
        .iter()
        .map(|name| {
            let source = if from_env(name).is_some() {
                Some("env")
            } else if from_keychain(name).is_some() {
                Some("keychain")
            } else {
                None
            };
            let stored_ids = stored_keys(name)
                .unwrap_or_default()
                .iter()
                .map(|v| key_id(v))
                .collect();
            SecretStatus {
                name,
                configured: source.is_some(),
                source,
                stored_ids,
            }
        })
        .collect()
}

pub fn secret_set(name: String, value: String) -> Result<(), String> {
    let value = value.trim();
    if value.len() < 8
        || value.len() > 400
        || value.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("Key không hợp lệ: không có khoảng trắng và dài từ 8 ký tự.".to_owned());
    }
    let _lock = CHANGES.lock().map_err(|_| "Không thể cập nhật khóa.")?;
    let mut keys = stored_keys(&name)?;
    if !keys.iter().any(|key| key == value) {
        keys.push(value.to_owned());
    }
    write_keys(name, keys)
}

static CHANGES: Mutex<()> = Mutex::new(());

fn key_id(value: &str) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(value.as_bytes()))[..16].to_owned()
}

fn stored_keys(name: &str) -> Result<Vec<String>, String> {
    match from_keychain(name) {
        Some(existing) if existing.starts_with('[') => {
            serde_json::from_str(&existing).map_err(|_| "Không đọc được danh sách khóa.".to_owned())
        }
        Some(existing) => Ok(vec![existing]),
        None => Ok(Vec::new()),
    }
}

pub fn secret_manage(name: String, id: String, remove: bool) -> Result<(), String> {
    let _lock = CHANGES.lock().map_err(|_| "Không thể cập nhật khóa.")?;
    let mut keys = stored_keys(&name)?;
    let index = keys
        .iter()
        .position(|v| key_id(v) == id)
        .ok_or("Không tìm thấy khóa này.")?;
    let key = keys.remove(index);
    if !remove {
        keys.insert(0, key);
    }
    if keys.is_empty() {
        return secret_clear(name);
    }
    write_keys(name, keys)
}

fn write_keys(name: String, keys: Vec<String>) -> Result<(), String> {
    let stored =
        serde_json::to_string(&keys).map_err(|_| "Không lưu được danh sách key.".to_owned())?;
    entry(&name)?
        .set_password(&stored)
        .map_err(|_| "Không lưu được key vào kho khóa của hệ điều hành.".to_owned())?;
    write_desktop_revision();
    if let Ok(mut map) = cache().lock() {
        map.insert(name, Some(stored));
    }
    Ok(())
}

pub fn secret_clear(name: String) -> Result<(), String> {
    let result = entry(&name)?.delete_credential();
    if matches!(result, Ok(()) | Err(keyring::Error::NoEntry)) {
        if let Ok(mut map) = cache().lock() {
            map.insert(name.clone(), None);
        }
    }
    match result {
        Ok(()) | Err(keyring::Error::NoEntry) => {
            write_desktop_revision();
            Ok(())
        }
        Err(_) => Err("Không xóa được key khỏi kho khóa.".to_owned()),
    }
}

fn write_desktop_revision() {
    let Some(data_dir) = dirs::data_dir() else {
        return;
    };
    let path = PathBuf::from(data_dir)
        .join("app.luminaveyra.desktop")
        .join("ai-secrets.revision");
    let revision = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|time| format!("{}-{}", time.as_nanos(), std::process::id()))
        .unwrap_or_else(|_| std::process::id().to_string());
    let _ = crate::keyring::write_secret(&path, &revision);
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SecretSetInput {
    name: String,
    value: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SecretManageInput {
    name: String,
    id: String,
    remove: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SecretClearInput {
    name: String,
}

pub async fn handle_secret_status(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    if serde_json::from_value::<EmptyInput>(input).is_err() {
        return response_error(
            request_id,
            "INVALID_INPUT",
            "Input secret_status không hợp lệ.",
        );
    }
    response_serialized(request_id, secret_status())
}

pub async fn handle_secret_set(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let input = match serde_json::from_value::<SecretSetInput>(input) {
        Ok(input) => input,
        Err(_) => {
            return response_error(request_id, "INVALID_INPUT", "Yêu cầu lưu key không hợp lệ.")
        }
    };
    match secret_set(input.name, input.value) {
        Ok(()) => response_ok(request_id, json!({})),
        Err(message) => response_error(request_id, "INVALID_INPUT", message),
    }
}

pub async fn handle_secret_manage(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let input = match serde_json::from_value::<SecretManageInput>(input) {
        Ok(input) => input,
        Err(_) => {
            return response_error(
                request_id,
                "INVALID_INPUT",
                "Yêu cầu quản lý key không hợp lệ.",
            )
        }
    };
    match secret_manage(input.name, input.id, input.remove) {
        Ok(()) => response_ok(request_id, json!({})),
        Err(message) => response_error(request_id, "INVALID_INPUT", message),
    }
}

pub async fn handle_secret_clear(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let input = match serde_json::from_value::<SecretClearInput>(input) {
        Ok(input) => input,
        Err(_) => {
            return response_error(request_id, "INVALID_INPUT", "Yêu cầu xóa key không hợp lệ.")
        }
    };
    match secret_clear(input.name) {
        Ok(()) => response_ok(request_id, json!({})),
        Err(message) => response_error(request_id, "INVALID_INPUT", message),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_allowlisted() {
        assert!(entry("SOMETHING_ELSE").is_err());
        assert!(secret_set("ANTHROPIC_API_KEY".into(), "short".into()).is_err());
        assert!(secret_set("ANTHROPIC_API_KEY".into(), "has space in it 123".into()).is_err());
        assert!(secret_set("NOPE".into(), "validvalue123".into()).is_err());
    }
}
