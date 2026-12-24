//! Messages of the channels that have no cache of their own (personal Messenger, Fanpages) are written to the app database,
//! `veyra.db`, next to the Zalo cache: accounts, conversations, messages and the full-text search index.
use crate::zalo::cache::{get_store_at, SharedCache};
use lumina_veyra_store::{sha256_hex, ConversationUpsert, MessageUpsert, Store, SyncPage};
use std::{collections::HashMap, sync::{Arc, Mutex, OnceLock}};
use tauri::{AppHandle, Manager};

static CACHE: OnceLock<SharedCache> = OnceLock::new();
/// Message ids whose photo is already in the database, so repeated scans do not rewrite it.
static IMAGES_SAVED: Mutex<Option<std::collections::HashSet<String>>> = Mutex::new(None);

/// `remote_id` is the provider's own message id when it has one; otherwise a stable id is derived from the content.
#[derive(Clone)]
pub struct SavedMessage {
    pub remote_id: Option<String>,
    pub sender: String,
    pub text: String,
    pub at_ms: i64,
    pub own: bool,
    /// Shrunk JPEG of a photo in the message.
    pub image: Option<Vec<u8>>,
}

fn clip(value: &str, max: usize) -> String { value.chars().filter(|c| !c.is_control() || *c == '\n').take(max).collect() }

/// A random (version 4) UUID: the primary key of a stored message. The stable identity of a message stays in `remote_id`.
fn new_uuid() -> String {
    let mut b = [0u8; 16];
    if getrandom::fill(&mut b).is_err() { b = rand_fallback(); }
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &h[..8], &h[8..12], &h[12..16], &h[16..20], &h[20..])
}
fn rand_fallback() -> [u8; 16] {
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let mut out = [0u8; 16];
    out[..8].copy_from_slice(&(now_ms() as u64).to_le_bytes());
    out[8..].copy_from_slice(&N.fetch_add(1, std::sync::atomic::Ordering::Relaxed).to_le_bytes());
    out
}

/// Same message, same id, on every scan: thread + sender + text + minute + how many identical ones came before in this batch.
fn remote_id(conversation: &str, m: &SavedMessage, seen: &mut HashMap<String, usize>) -> String {
    if let Some(id) = m.remote_id.as_deref().filter(|id| !id.is_empty() && id.len() <= 200) { return format!("p{}", &sha256_hex(format!("{conversation}|{id}").as_bytes())[..24]); }
    let base = format!("{conversation}|{}|{}|{}", m.sender, m.text, m.at_ms / 60_000);
    let n = seen.entry(base.clone()).or_default();
    *n += 1;
    format!("m{}", &sha256_hex(format!("{base}|{n}").as_bytes())[..24])
}

/// A message found by full-text search: where it lives and a short snippet.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatHit { pub channel: &'static str, pub account_id: String, pub thread_id: String, pub snippet: String }

/// Splits a stored message id `provider:kind:user:conversation:remote` into (account id as the UI knows it, conversation id).
fn parse_hit(resource_id: &str) -> Option<(String, String)> {
    let mut parts = resource_id.splitn(4, ':');
    let (provider, kind, user) = (parts.next()?, parts.next()?, parts.next()?);
    let rest = parts.next()?;
    let conversation = rest.rsplit_once(':')?.0;
    if provider != "messenger" || conversation.is_empty() { return None; }
    Some((if kind == "personal" { "personal".to_owned() } else { user.to_owned() }, conversation.to_owned()))
}

// Build the read-only legacy quarantine once per account. Newly verified live
// messages are still returned by the open Messenger pane.
fn copied_rows(store: &Store, account: &str) -> Arc<std::collections::HashSet<String>> {
    type Copies = Arc<std::collections::HashSet<String>>;
    static COPIES: OnceLock<Mutex<HashMap<String, Copies>>> = OnceLock::new();
    let mut cache = COPIES.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner());
    if let Some(ids) = cache.get(account) { return ids.clone(); }
    let Ok(ids) = store.copied_messenger_rows(account) else { return Default::default() };
    let ids = Arc::new(ids);
    cache.insert(account.to_owned(), ids.clone());
    ids
}

/// Full-text search over the messages kept in the database (personal Messenger and Fanpages).
pub fn search_messages(app: &AppHandle, query: &str, limit: usize) -> Result<Vec<ChatHit>, String> {
    let root = app.path().app_data_dir().map_err(|_| "Không tìm được thư mục dữ liệu.".to_owned())?;
    let cache = CACHE.get_or_init(|| Arc::new(Mutex::new(None)));
    let Some(store) = get_store_at(&root, cache, false)? else { return Ok(vec![]) };
    let accounts = store.account_ids("messenger").map_err(|_| "Không đọc được tài khoản.".to_owned())?;
    let hits = store.search(query, &accounts, &[], limit).map_err(|_| "Không tìm kiếm được.".to_owned())?;
    Ok(hits.into_iter().filter(|h| h.kind == "message").filter_map(|h| {
        if h.account_id.starts_with("messenger:personal:") && copied_rows(&store, &h.account_id).contains(&h.resource_id) {
            return None;
        }
        // Messages saved before UUID ids carry their location in the id; newer ones are looked up.
        let (account_id, thread_id) = parse_hit(&h.resource_id).or_else(|| {
            let thread = store.message_conversation(&h.resource_id).ok()??;
            let mut parts = h.account_id.splitn(3, ':');
            let (provider, kind, user) = (parts.next()?, parts.next()?, parts.next()?);
            (provider == "messenger").then(|| (if kind == "personal" { "personal".to_owned() } else { user.to_owned() }, thread))
        })?;
        Some(ChatHit { channel: "messenger", account_id, thread_id, snippet: h.snippet })
    }).collect())
}

#[tauri::command]
pub fn chat_search(app: AppHandle, query: String) -> Result<Vec<ChatHit>, String> {
    let query = query.trim();
    if query.chars().count() < 2 || query.len() > 200 { return Ok(vec![]); }
    search_messages(&app, query, 40)
}

/// Writes one conversation and its messages. Safe to repeat: rows are upserted by their stable remote id.
#[allow(clippy::too_many_arguments)]
pub fn save_conversation(app: &AppHandle, provider: &str, kind: &str, remote_user: &str, display: &str, conversation: &str, subject: Option<&str>, unread: Option<i64>, messages: &[SavedMessage]) -> Result<(), String> {
    if messages.is_empty() || [provider, kind, remote_user, conversation].iter().any(|v| v.is_empty() || v.len() > 128) { return Ok(()); }
    let root = app.path().app_data_dir().map_err(|_| "Không tìm được thư mục dữ liệu.".to_owned())?;
    let cache = CACHE.get_or_init(|| Arc::new(Mutex::new(None)));
    let store = get_store_at(&root, cache, true)?.ok_or_else(|| "Không mở được cơ sở dữ liệu.".to_owned())?;
    write_conversation(&store, provider, kind, remote_user, display, conversation, subject, unread, messages)
}

#[allow(clippy::too_many_arguments)]
fn write_conversation(store: &Store, provider: &str, kind: &str, remote_user: &str, display: &str, conversation: &str, subject: Option<&str>, unread: Option<i64>, messages: &[SavedMessage]) -> Result<(), String> {
    let account = format!("{provider}:{kind}:{remote_user}");
    let conv_id = format!("{account}:{conversation}");
    store.ensure_account(&account, provider, kind, remote_user, &clip(display, 120)).map_err(|_| "Không lưu được tài khoản.".to_owned())?;
    let scope = format!("thread:{conversation}");
    let expected = store.sync_cursor(&account, &scope).map_err(|_| "Không đọc được trạng thái đồng bộ.".to_owned())?;
    let known = store.message_remote_ids(&account, &conv_id).map_err(|_| "Không đọc được tin nhắn đã lưu.".to_owned())?;
    let mut seen = HashMap::new();
    // A message keeps the UUID it was first saved with; its remote id (stable across scans) is what recognises it again.
    let rows: Vec<(String, MessageUpsert, bool)> = messages.iter().enumerate().map(|(i, m)| {
        let rid = remote_id(conversation, m, &mut seen);
        let (id, fresh) = match known.get(&rid) { Some(id) => (id.clone(), false), None => (new_uuid(), true) };
        (m.text.clone(), MessageUpsert { id, account_id: account.clone(), conversation_id: conv_id.clone(), remote_id: Some(rid), direction: if m.own { "outbound" } else { "inbound" }.into(), text: Some(clip(&m.text, 20_000)), remote_at: Some(m.at_ms), local_seq: i as i64 }, fresh)
    }).collect();
    // A save repeats the whole stored history on every change: write and index only the rows the database does not hold yet.
    let fresh: Vec<&(String, MessageUpsert, bool)> = rows.iter().filter(|(_, _, is_new)| *is_new).collect();
    let last = messages.iter().map(|m| m.at_ms).max().unwrap_or(0);
    if !fresh.is_empty() {
    let page = SyncPage {
        account_id: account.clone(), resource_scope: scope, expected_cursor: expected, next_cursor: Some(last.to_string()),
        conversations: vec![ConversationUpsert { id: conv_id.clone(), account_id: account.clone(), remote_id: conversation.to_owned(), kind: "direct".into(), subject: subject.map(|s| clip(s, 200)), last_activity_at: Some(last), unread_count: unread }],
        messages: fresh.iter().map(|(_, m, _)| m.clone()).collect(), message_tombstones: vec![], now_ms: now_ms(),
    };
    store.apply_sync_page(&page).map_err(|_| "Không ghi được tin nhắn vào cơ sở dữ liệu.".to_owned())?;
    let indexed: Vec<(&str, &str)> = fresh.iter().filter(|(text, _, _)| !text.trim().is_empty()).map(|(text, m, _)| (m.id.as_str(), text.as_str())).collect();
    let _ = store.index_texts("message", &account, &indexed);
    }
    for (saved, (_, row, _)) in messages.iter().zip(rows.iter()) {
        let Some(bytes) = saved.image.as_deref().filter(|b| !b.is_empty() && b.len() <= MAX_IMAGE_BYTES) else { continue };
        if IMAGES_SAVED.lock().map(|set| set.as_ref().is_some_and(|s| s.contains(&row.id))).unwrap_or(false) { continue; }
        let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") { "image/png" }
            else if bytes.starts_with(b"GIF89a") || bytes.starts_with(b"GIF87a") { "image/gif" }
            else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") { "image/webp" }
            else { "image/jpeg" };
        if store.save_message_image(&row.id, &account, mime, bytes).is_ok() { if let Ok(mut set) = IMAGES_SAVED.lock() { set.get_or_insert_with(Default::default).insert(row.id.clone()); } }
    }
    Ok(())
}

const AVATAR_PREFIX: &str = "data:image/jpeg;base64,";

/// Stores profile pictures (`items` are (thread id or "self", JPEG data URL)) of a personal Messenger account.
pub fn save_profile_images(app: &AppHandle, remote_user: &str, display: &str, items: &[(String, String)]) {
    use base64::Engine;
    let Ok(root) = app.path().app_data_dir() else { return };
    let cache = CACHE.get_or_init(|| Arc::new(Mutex::new(None)));
    let Ok(Some(store)) = get_store_at(&root, cache, true) else { return };
    write_profile_images(&store, remote_user, display, items.iter().filter_map(|(subject, url)| Some((subject.as_str(), base64::engine::general_purpose::STANDARD.decode(url.strip_prefix(AVATAR_PREFIX)?).ok()?))));
}

fn write_profile_images<'a>(store: &Store, remote_user: &str, display: &str, items: impl Iterator<Item = (&'a str, Vec<u8>)>) {
    let account = format!("messenger:personal:{remote_user}");
    if store.ensure_account(&account, "messenger", "personal", remote_user, &clip(display, 120)).is_err() { return; }
    for (subject, bytes) in items { if !bytes.is_empty() && bytes.len() <= MAX_IMAGE_BYTES { let _ = store.save_profile_image(&account, subject, "image/jpeg", &bytes); } }
}

/// Stores one profile picture (`data_url`: png, jpeg or webp) of an account that already exists in the database (used for Zalo contacts).
pub fn save_profile_image_at(root: &std::path::Path, account_id: &str, subject: &str, data_url: &str) {
    use base64::Engine;
    let Some((mime, body)) = data_url.strip_prefix("data:").and_then(|rest| rest.split_once(";base64,")) else { return };
    if !matches!(mime, "image/png" | "image/jpeg" | "image/webp") { return; }
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(body) else { return };
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES { return; }
    let cache = CACHE.get_or_init(|| Arc::new(Mutex::new(None)));
    let Ok(Some(store)) = get_store_at(root, cache, true) else { return };
    let _ = store.save_profile_image(account_id, subject, mime, &bytes);
}

/// Profile pictures kept for an account, as data URLs by subject.
pub fn saved_profile_images_at(root: &std::path::Path, account_id: &str) -> HashMap<String, String> {
    use base64::Engine;
    let cache = CACHE.get_or_init(|| Arc::new(Mutex::new(None)));
    let Ok(Some(store)) = get_store_at(root, cache, false) else { return HashMap::new() };
    store.profile_images(account_id).unwrap_or_default().into_iter()
        .map(|(subject, mime, bytes)| (subject, format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))).collect()
}

/// The profile pictures kept for a personal Messenger account, as data URLs by thread id ("self" is the account's own).
pub fn saved_profile_images(app: &AppHandle, remote_user: &str) -> HashMap<String, String> {
    use base64::Engine;
    let Ok(root) = app.path().app_data_dir() else { return HashMap::new() };
    let cache = CACHE.get_or_init(|| Arc::new(Mutex::new(None)));
    let Ok(Some(store)) = get_store_at(&root, cache, false) else { return HashMap::new() };
    store.profile_images(&format!("messenger:personal:{remote_user}")).unwrap_or_default().into_iter()
        .map(|(subject, mime, bytes)| (subject, format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))).collect()
}

const MAX_IMAGE_BYTES: usize = 1024 * 1024;

/// Legacy JSON files are keyed by thread only. Check each row against this account.
pub fn personal_store(app: &AppHandle) -> Option<Arc<Store>> {
    let root = app.path().app_data_dir().ok()?;
    get_store_at(&root, CACHE.get_or_init(|| Arc::new(Mutex::new(None))), false).ok()?
}

pub fn saved_positions(store: &Store, user: &str, thread: &str, rows: &[(usize, SavedMessage)]) -> HashMap<usize, String> {
    let account = format!("messenger:personal:{user}");
    let Ok(ids) = store.message_remote_ids(&account, &format!("{account}:{thread}")) else { return HashMap::new() };
    let mut seen = HashMap::new();
    let copies = copied_rows(store, &account);
    rows.iter().filter_map(|(pos, row)| {
        ids.get(&remote_id(thread, row, &mut seen)).filter(|id| !copies.contains(*id)).map(|id| (*pos, id.clone()))
    }).collect()
}

fn now_ms() -> i64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn remote_ids_are_stable_and_count_repeats() {
        let m = |t: &str| SavedMessage { remote_id: None, sender: "A".into(), text: t.into(), at_ms: 120_000, own: false, image: None };
        let (mut a, mut b) = (HashMap::new(), HashMap::new());
        let first = [remote_id("c", &m("ok"), &mut a), remote_id("c", &m("ok"), &mut a)];
        let again = [remote_id("c", &m("ok"), &mut b), remote_id("c", &m("ok"), &mut b)];
        assert_eq!(first, again);
        assert_ne!(first[0], first[1]);
    }

    #[test]
    fn copied_batch_is_isolated_without_deleting_originals_or_single_repeats() {
        let store = Store::open_in_memory().unwrap();
        let rows: Vec<_> = (1..=6).map(|n| SavedMessage {
            remote_id: None, sender: "Test".into(), text: format!("text{n}"),
            at_ms: n * 60000, own: n % 2 == 0, image: None,
        }).collect();
        for (thread, count) in [("a", 6), ("b", 5), ("c", 1)] {
            write_conversation(&store, "messenger", "personal", "777", "Test", thread, None, None, &rows[..count]).unwrap();
        }
        let account = "messenger:personal:777";
        let copied = store.copied_messenger_rows(account).unwrap();
        let b = store.message_remote_ids(account, "messenger:personal:777:b").unwrap();
        assert_eq!(copied, b.into_values().collect());
        assert_eq!(store.message_count(account).unwrap(), 12);
        assert!(store.copied_messenger_rows("messenger:personal:888").unwrap().is_empty());
    }

    #[test]
    fn saving_twice_keeps_one_row_per_message_and_search_finds_it() {
        let store = Store::open_in_memory().unwrap();
        let msg = |t: &str, at: i64, own: bool| SavedMessage { remote_id: None, sender: if own { "Bạn".into() } else { "An".into() }, text: t.into(), at_ms: at, own, image: None };
        let first = [msg("xin chào cả nhà", 60_000, false), msg("chào An", 120_000, true)];
        write_conversation(&store, "messenger", "personal", "100", "Phúc", "t1", Some("An"), None, &first).unwrap();
        let rows = vec![(0, first[0].clone()), (1, first[1].clone())];
        assert_eq!(saved_positions(&store, "100", "t1", &rows).len(), 2);
        assert!(saved_positions(&store, "200", "t1", &rows).is_empty());
        assert!(saved_positions(&store, "100", "t2", &rows).is_empty());
        let more = [msg("xin chào cả nhà", 60_000, false), msg("chào An", 120_000, true), msg("hẹn mai nhé", 180_000, false)];
        write_conversation(&store, "messenger", "personal", "100", "Phúc", "t1", Some("An"), None, &more).unwrap();
        assert_eq!(store.message_count("messenger:personal:100").unwrap(), 3);
        let hits = store.search("hẹn mai", &["messenger:personal:100".to_owned()], &[], 10).unwrap();
        assert_eq!(hits.len(), 1);
    }

    #[test]
    fn a_photo_is_kept_once_and_read_back() {
        let store = Store::open_in_memory().unwrap();
        let photo = SavedMessage { remote_id: None, sender: "An".into(), text: "[Ảnh]".into(), at_ms: 60_000, own: false, image: Some(vec![1, 2, 3]) };
        write_conversation(&store, "messenger", "personal", "100", "Phúc", "t1", None, None, std::slice::from_ref(&photo)).unwrap();
        let mut seen = HashMap::new();
        let ids = store.message_remote_ids("messenger:personal:100", "messenger:personal:100:t1").unwrap();
        let id = &ids[&remote_id("t1", &photo, &mut seen)];
        assert_eq!(store.message_image(id).unwrap(), Some(("image/jpeg".to_owned(), vec![1, 2, 3])));
    }

    #[test]
    fn messages_get_uuid_ids_that_stay_the_same_and_resolve_to_their_conversation() {
        let store = Store::open_in_memory().unwrap();
        let msg = |text: &str, at: i64| SavedMessage { remote_id: None, sender: "An".into(), text: text.into(), at_ms: at, own: false, image: None };
        write_conversation(&store, "messenger", "personal", "100", "Phúc", "t1", None, None, &[msg("một", 60_000)]).unwrap();
        let before = store.message_remote_ids("messenger:personal:100", "messenger:personal:100:t1").unwrap();
        write_conversation(&store, "messenger", "personal", "100", "Phúc", "t1", None, None, &[msg("một", 60_000), msg("hai", 120_000)]).unwrap();
        let after = store.message_remote_ids("messenger:personal:100", "messenger:personal:100:t1").unwrap();
        assert_eq!(after.len(), 2);
        for (rid, id) in &before { assert_eq!(after[rid], *id); }
        let id = after.values().next().unwrap();
        assert_eq!(id.len(), 36);
        assert_eq!(id.as_bytes()[14], b'4');
        assert_eq!(store.message_conversation(id).unwrap(), Some("t1".to_owned()));
    }

    #[test]
    fn profile_pictures_are_kept_per_account_and_replaced() {
        let store = Store::open_in_memory().unwrap();
        write_profile_images(&store, "100", "Phúc", [("self", vec![1]), ("t1", vec![2, 3])].into_iter());
        write_profile_images(&store, "100", "Phúc", [("t1", vec![9])].into_iter());
        let mut all = store.profile_images("messenger:personal:100").unwrap();
        all.sort();
        assert_eq!(all, vec![("self".to_owned(), "image/jpeg".to_owned(), vec![1]), ("t1".to_owned(), "image/jpeg".to_owned(), vec![9])]);
        assert!(store.profile_images("messenger:personal:200").unwrap().is_empty());
    }

    #[test]
    fn hits_map_back_to_the_ids_the_ui_uses() {
        assert_eq!(parse_hit("messenger:personal:100:t1:mabc"), Some(("personal".to_owned(), "t1".to_owned())));
        assert_eq!(parse_hit("messenger:page:555:t_9:pdef"), Some(("555".to_owned(), "t_9".to_owned())));
        assert_eq!(parse_hit("zalo:personal:1:2:3"), None);
    }
}
