use crate::zalo::cache::get_store_at;
use crate::zalo::cache::SharedCache;
use base64::Engine;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, OnceLock},
};

static CACHE: OnceLock<SharedCache> = OnceLock::new();
const MAX_IMAGE_BYTES: usize = 1024 * 1024;

pub fn save_profile_image_at(
    root: &std::path::Path,
    account_id: &str,
    subject: &str,
    data_url: &str,
) {
    let Some((mime, body)) = data_url
        .strip_prefix("data:")
        .and_then(|rest| rest.split_once(";base64,"))
    else {
        return;
    };
    if !matches!(mime, "image/png" | "image/jpeg" | "image/webp") {
        return;
    }
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(body) else {
        return;
    };
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return;
    }
    let cache = CACHE.get_or_init(|| Arc::new(Mutex::new(None)));
    let Ok(Some(store)) = get_store_at(root, cache, true) else {
        return;
    };
    let _ = store.save_profile_image(account_id, subject, mime, &bytes);
}

pub fn saved_profile_images_at(
    root: &std::path::Path,
    account_id: &str,
) -> HashMap<String, String> {
    let cache = CACHE.get_or_init(|| Arc::new(Mutex::new(None)));
    let Ok(Some(store)) = get_store_at(root, cache, false) else {
        return HashMap::new();
    };
    store
        .profile_images(account_id)
        .unwrap_or_default()
        .into_iter()
        .map(|(subject, mime, bytes)| {
            (
                subject,
                format!(
                    "data:{mime};base64,{}",
                    base64::engine::general_purpose::STANDARD.encode(bytes)
                ),
            )
        })
        .collect()
}
