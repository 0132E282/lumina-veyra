//! App-owned SQLite cache. Only native-validated account scopes reach this module.
use lumina_storage::{Store, ZaloCachedGroup, ZaloCachedMessage, ZaloSnapshot};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

pub type SharedCache = Arc<Mutex<Option<Arc<Store>>>>;
fn paths(root: &Path) -> (PathBuf, PathBuf) {
    let private = root.join("zalo-private");
    (
        lumina_config::database_path(private.join("veyra.db")),
        private.join("backups"),
    )
}

#[cfg(unix)]
fn check_directory(path: &Path, private: bool) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    let metadata =
        std::fs::symlink_metadata(path).map_err(|_| "Không kiểm tra được thư mục dữ liệu.")?;
    if !metadata.is_dir()
        || metadata.file_type().is_symlink()
        || metadata.permissions().mode() & if private { 0o077 } else { 0o022 } != 0
    {
        return Err("Quyền thư mục dữ liệu không đủ riêng tư.".into());
    }
    Ok(())
}

#[cfg(unix)]
pub fn prepare_authority_dir(root: &Path) -> Result<PathBuf, String> {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(root)
        .map_err(|_| "Không tạo được thư mục dữ liệu.")?;
    check_directory(root, false)?;
    let private = root.join("zalo-private");
    match std::fs::DirBuilder::new().mode(0o700).create(&private) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(_) => return Err("Không tạo được thư mục riêng tư.".into()),
    }
    let metadata =
        std::fs::symlink_metadata(&private).map_err(|_| "Không kiểm tra được thư mục riêng tư.")?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("Thư mục riêng tư không hợp lệ.".into());
    }
    std::fs::set_permissions(&private, std::fs::Permissions::from_mode(0o700))
        .map_err(|_| "Không bảo vệ được thư mục riêng tư.")?;
    check_directory(&private, true)?;
    Ok(private)
}
#[cfg(not(unix))]
pub fn prepare_authority_dir(root: &Path) -> Result<PathBuf, String> {
    let private = root.join("zalo-private");
    std::fs::create_dir_all(&private).map_err(|_| "Không tạo được thư mục dữ liệu.")?;
    Ok(private)
}

#[cfg(unix)]
fn prepare_private_directory(directory: &Path) -> Result<(), String> {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    match std::fs::DirBuilder::new().mode(0o700).create(directory) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(_) => return Err("Không tạo được thư mục riêng tư.".into()),
    }
    let metadata = std::fs::symlink_metadata(directory)
        .map_err(|_| "Không kiểm tra được thư mục riêng tư.")?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("Thư mục riêng tư không hợp lệ.".into());
    }
    std::fs::set_permissions(directory, std::fs::Permissions::from_mode(0o700))
        .map_err(|_| "Không bảo vệ được thư mục riêng tư.")?;
    check_directory(directory, true)
}

#[cfg(unix)]
fn prepare_private(path: &Path, backup: &Path) -> Result<(), String> {
    use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt};
    let private = path.parent().ok_or("Không tìm được thư mục dữ liệu.")?;
    let root = private.parent().ok_or("Không tìm được thư mục dữ liệu.")?;
    std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(root)
        .map_err(|_| "Không tạo được thư mục dữ liệu.")?;
    check_directory(root, false)?;
    for directory in [private, backup] {
        prepare_private_directory(directory)?;
    }
    match std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
    {
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(_) => return Err("Không tạo được dữ liệu riêng tư.".into()),
    }
    let metadata =
        std::fs::symlink_metadata(path).map_err(|_| "Không kiểm tra được dữ liệu riêng tư.")?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.nlink() != 1 {
        return Err("Tệp dữ liệu không hợp lệ.".into());
    }
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))
        .map_err(|_| "Không bảo vệ được dữ liệu riêng tư.")?;
    Ok(())
}

#[cfg(not(unix))]
fn prepare_private(path: &Path, backup: &Path) -> Result<(), String> {
    std::fs::create_dir_all(path.parent().ok_or("Không tìm được thư mục dữ liệu.")?)
        .map_err(|_| "Không tạo được thư mục dữ liệu.")?;
    std::fs::create_dir_all(backup).map_err(|_| "Không tạo được thư mục sao lưu.")?;
    Ok(())
}
pub fn get_store_at(
    root: &Path,
    cache: &SharedCache,
    create: bool,
) -> Result<Option<Arc<Store>>, String> {
    let mut guard = cache.lock().map_err(|_| "Không mở được cache.")?;
    if let Some(store) = guard.as_ref() {
        return Ok(Some(Arc::clone(store)));
    }
    let (path, backup) = paths(root);
    if !create && !path.exists() {
        return Ok(None);
    }
    if !create {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let private = path.parent().ok_or("Không tìm được thư mục dữ liệu.")?;
            check_directory(
                private.parent().ok_or("Không tìm được thư mục dữ liệu.")?,
                false,
            )?;
            check_directory(private, true)?;
            let metadata =
                std::fs::symlink_metadata(&path).map_err(|_| "Không kiểm tra được dữ liệu.")?;
            if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.nlink() != 1 {
                return Err("Tệp dữ liệu không hợp lệ.".into());
            }
        }
        return Store::open_read_only(&path)
            .map(|store| Some(Arc::new(store)))
            .map_err(|_| "Không đọc được dữ liệu Zalo cục bộ.".to_owned());
    }
    prepare_private(&path, &backup)?;
    let store =
        Arc::new(Store::open(&path, &backup).map_err(|_| "Không mở được dữ liệu Zalo cục bộ.")?);
    *guard = Some(Arc::clone(&store));
    Ok(Some(store))
}
pub fn snapshot_json(snapshot: ZaloSnapshot) -> Value {
    json!({"accountName": snapshot.account_name, "statusText": snapshot.status_text, "groups": snapshot.groups.into_iter().map(|g| json!({"id":g.id,"name":g.name})).collect::<Vec<_>>(), "messages": snapshot.messages.into_iter().map(|m| json!({"threadId":m.thread_id,"group":m.group,"id":m.id,"sender":m.sender,"senderId":m.sender_id,"text":m.text,"timestamp":m.timestamp,"self":m.own,"kind":m.kind})).collect::<Vec<_>>()})
}
pub fn parse_message(value: &Value) -> Option<ZaloCachedMessage> {
    Some(ZaloCachedMessage {
        thread_id: value.get("threadId")?.as_str()?.to_owned(),
        group: value.get("group")?.as_bool()?,
        id: value.get("id")?.as_str()?.to_owned(),
        sender: value.get("sender")?.as_str()?.to_owned(),
        sender_id: value
            .get("senderId")
            .and_then(Value::as_str)
            .filter(|id| {
                !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_digit())
            })
            .map(str::to_owned),
        unsupported: value
            .get("unsupported")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        text: value.get("text")?.as_str()?.to_owned(),
        timestamp: value.get("timestamp")?.as_str()?.to_owned(),
        own: value.get("self")?.as_bool()?,
        kind: value.get("kind").and_then(Value::as_str).map(str::to_owned),
    })
}
/// History is provider data, not a trusted worker envelope. Only allowlisted fields
/// for the requested group cross the boundary; attachment URLs never do.
fn reply_to(value: &Value) -> Value {
    let Some(reply) = value.get("replyTo") else {
        return Value::Null;
    };
    match (
        reply.get("sender").and_then(Value::as_str),
        reply.get("text").and_then(Value::as_str),
    ) {
        (Some(sender), Some(text))
            if sender.chars().count() <= 120 && !text.is_empty() && text.chars().count() <= 300 =>
        {
            json!({"sender":sender,"text":text})
        }
        _ => Value::Null,
    }
}
fn sanitize_mentions(value: &Value, text: &str, group: bool) -> Vec<Value> {
    if !group {
        return Vec::new();
    }
    let Some(mentions) = value
        .get("mentions")
        .and_then(Value::as_array)
        .filter(|items| items.len() <= 100)
    else {
        return Vec::new();
    };
    let utf16: Vec<u16> = text.encode_utf16().collect();
    let mut ranges = Vec::new();
    for mention in mentions {
        let Some(uid) = mention.get("uid").and_then(Value::as_str).filter(|id| {
            !id.is_empty()
                && id.len() <= 128
                && id.as_bytes()[0] != b'0'
                && id.bytes().all(|b| b.is_ascii_digit())
        }) else {
            continue;
        };
        let (Some(pos), Some(len)) = (
            mention.get("pos").and_then(Value::as_u64),
            mention.get("len").and_then(Value::as_u64),
        ) else {
            continue;
        };
        let (Ok(pos), Ok(len)) = (usize::try_from(pos), usize::try_from(len)) else {
            continue;
        };
        let Some(end) = pos
            .checked_add(len)
            .filter(|end| len > 1 && *end <= utf16.len())
        else {
            continue;
        };
        let Ok(tag) = String::from_utf16(&utf16[pos..end]) else {
            continue;
        };
        if !tag.starts_with('@') {
            continue;
        }
        ranges.push((pos, end, uid.to_owned()));
    }
    non_overlapping_mentions(ranges)
}
fn non_overlapping_mentions(mut ranges: Vec<(usize, usize, String)>) -> Vec<Value> {
    ranges.sort_by_key(|item| item.0);
    let mut end = 0;
    ranges
        .into_iter()
        .filter_map(|(start, next, uid)| {
            if start < end {
                return None;
            }
            end = next;
            Some(json!({"uid":uid,"pos":start,"len":next-start}))
        })
        .collect()
}

pub fn sanitize_message(value: &Value) -> Option<Value> {
    let message = parse_message(value)?;
    if message.thread_id.is_empty()
        || message.thread_id.len() > 128
        || !message.thread_id.bytes().all(|c| c.is_ascii_digit())
        || message.id.is_empty()
        || message.id.len() > 128
        || !message.id.bytes().all(|c| c.is_ascii_digit())
        || message.sender.len() > 1024
        || message.text.len() > 100_000
        || message.timestamp.len() > 64
        || !matches!(message.kind.as_deref(), None | Some("file") | Some("image"))
    {
        return None;
    }
    let mentions = sanitize_mentions(value, &message.text, message.group);
    let mut result = json!({"threadId":message.thread_id,"group":message.group,"id":message.id,"sender":message.sender,"senderId":message.sender_id,"text":message.text,"timestamp":message.timestamp,"self":message.own,"kind":message.kind,"unsupported":message.unsupported,"quotable":value.get("quotable").and_then(Value::as_bool).unwrap_or(false),"replyTo":reply_to(value)});
    if !mentions.is_empty() {
        result["mentions"] = json!(mentions);
    }
    Some(result)
}
pub fn sanitize_group_history(thread_id: &str, messages: &[Value]) -> Vec<Value> {
    messages
        .iter()
        .filter_map(|value| {
            let clean = sanitize_message(value)?;
            if clean.get("group").and_then(Value::as_bool) != Some(true)
                || clean.get("threadId").and_then(Value::as_str) != Some(thread_id)
            {
                return None;
            }
            Some(clean)
        })
        .collect()
}

#[cfg(test)]
mod history_sanitization_tests {
    use super::*;
    #[test]
    fn preserves_only_valid_non_overlapping_utf16_mentions() {
        let item = json!({"threadId":"123","group":true,"id":"5","sender":"An","text":"😀 @Đàm Dũng và @Đỗ Vũ Thành Nhân","timestamp":"1","self":false,
            "mentions":[{"uid":"11","pos":3,"len":9},{"uid":"22","pos":16,"len":17},{"uid":"99","pos":3,"len":9},{"uid":"-1","pos":3,"len":9},{"uid":"44","pos":0,"len":1},{"uid":"55","pos":200,"len":3}]});
        let clean = sanitize_message(&item).unwrap();
        assert_eq!(
            clean["mentions"],
            json!([{"uid":"11","pos":3,"len":9},{"uid":"22","pos":16,"len":17}])
        );
        let mut direct = item.clone();
        direct["group"] = json!(false);
        assert!(sanitize_message(&direct).unwrap().get("mentions").is_none());
    }
    #[test]
    fn strips_attachment_urls_and_rejects_wrong_thread_or_kind() {
        let item = json!({"threadId":"123","group":true,"id":"5","sender":"An","text":"[Ảnh Zalo]","timestamp":"1","self":false,"unsupported":true,"attachment":{"url":"https://files.zadn.vn/a?token=secret"},"unexpected":"secret"});
        let wrong = json!({"threadId":"999","group":true,"id":"6","sender":"An","text":"hi","timestamp":"1","self":false});
        let direct = json!({"threadId":"123","group":false,"id":"7","sender":"An","text":"hi","timestamp":"1","self":false});
        let live = sanitize_message(&item).unwrap();
        assert!(!live.to_string().contains("secret"));
        let clean = sanitize_group_history("123", &[item, wrong, direct]);
        assert_eq!(clean.len(), 1);
        assert!(!clean[0].to_string().contains("secret"));
        assert!(clean[0].get("attachment").is_none());
    }
}

pub fn parse_groups(value: &Value) -> Vec<ZaloCachedGroup> {
    value
        .get("groups")
        .and_then(Value::as_array)
        .map(|groups| {
            groups
                .iter()
                .filter_map(|g| {
                    Some(ZaloCachedGroup {
                        id: g.get("id")?.as_str()?.to_owned(),
                        name: g.get("name").and_then(Value::as_str).map(str::to_owned),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}
