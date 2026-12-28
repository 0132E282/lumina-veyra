//! Read-only API key access retained for native media generation; Chat AI key management belongs to the CLI.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

const SERVICE: &str = "lumina-veyra";
pub const NAMES: [&str; 3] = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"];

fn entry(name: &str) -> Result<crate::storage::keyring::Entry, String> {
    if !NAMES.contains(&name) {
        return Err("Tên khóa không hợp lệ.".to_owned());
    }
    crate::storage::keyring::Entry::new(SERVICE, name).map_err(|_| "Không truy cập được kho khóa của hệ điều hành.".to_owned())
}

fn from_env(name: &str) -> Option<String> {
    std::env::var(name).ok().map(|v| v.trim().to_owned()).filter(|v| !v.is_empty())
}

struct SecretCache {
    revision: Option<String>,
    values: HashMap<String, Option<String>>,
}

/// Cache reads until the CLI writes its non-secret revision marker after a key change.
fn cache() -> &'static Mutex<SecretCache> {
    static CACHE: OnceLock<Mutex<SecretCache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(SecretCache { revision: None, values: HashMap::new() }))
}

fn from_keychain(name: &str) -> Option<String> {
    let revision = dirs::data_dir()
        .and_then(|dir| std::fs::read_to_string(dir.join("app.luminaveyra.desktop").join("ai-secrets.revision")).ok());
    let mut cache = cache().lock().ok()?;
    if cache.revision != revision {
        cache.revision = revision;
        cache.values.clear();
    }
    if let Some(hit) = cache.values.get(name) {
        return hit.clone();
    }
    let value = entry(name).ok().and_then(|e| e.get_password().ok()).map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
    cache.values.insert(name.to_owned(), value.clone());
    value
}

/// Lấy key: biến môi trường trước, kho khóa sau. Không ghi log.
pub fn get(name: &str) -> Option<String> {
    get_all(name).into_iter().next()
}

pub fn get_all(name: &str) -> Vec<String> {
    let mut keys = Vec::new();
    if let Some(value) = from_env(name) { keys.push(value); }
    if let Some(value) = from_keychain(name) {
        let stored: Vec<String> = if value.starts_with('[') {
            serde_json::from_str(&value).unwrap_or_default()
        } else { vec![value] };
        for key in stored { if !keys.contains(&key) { keys.push(key); } }
    }
    keys
}

