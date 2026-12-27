//! Messenger Fanpage integration through the official Meta Graph API.
//! Page tokens stay in the OS vault; only ids, names and plain text reach the webview (never attachment URLs).
pub(crate) mod api;
mod facebook_groups;
mod personal_post;
pub(crate) mod vault;
use serde_json::{json, Value};
use std::{collections::{BTreeMap, HashMap}, path::PathBuf, sync::{atomic::Ordering, Arc, Mutex}, time::Duration};
use crate::slot_registry::Registry;
use crate::web_profile::{self, Launch, Mode};
use tauri::{AppHandle, Manager};

const GRAPH_HOST: &str = "graph.facebook.com";
const GRAPH_VERSION: &str = "v21.0";
const MAX_RESPONSE: usize = 2 * 1024 * 1024;
const MAX_ACCOUNTS: usize = 20;
const MAX_TEXT_CHARS: usize = 2000;
const MAX_TOKEN: usize = 4096;
const NET_ERROR: &str = "Không kết nối được Facebook. Hãy kiểm tra mạng.";
const SEND_NET_ERROR: &str = "Chưa xác định tin đã gửi hay chưa. Hãy kiểm tra cuộc trò chuyện trước khi gửi lại.";
static REGISTRY_LOCK: Mutex<()> = Mutex::new(());

// ---------- pure helpers ----------

fn valid_conversation_id(id: &str) -> bool { !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') }

fn clean(value: &str, max: usize, keep_newlines: bool) -> String {
    value.chars().filter(|ch| !ch.is_control() || (keep_newlines && (*ch == '\n' || *ch == '\t'))).take(max).collect()
}

/// Builds a Graph URL; host, scheme and port are fixed so nothing user-supplied can redirect the token elsewhere.
fn graph_url(path: &str, query: &[(&str, &str)]) -> Result<reqwest::Url, String> {
    let mut url = reqwest::Url::parse(&format!("https://{GRAPH_HOST}/{GRAPH_VERSION}/{path}")).map_err(|_| "Địa chỉ Facebook không hợp lệ.".to_owned())?;
    if url.scheme() != "https" || url.host_str() != Some(GRAPH_HOST) || url.port().is_some() || !url.username().is_empty() { return Err("Địa chỉ Facebook không hợp lệ.".into()); }
    if !query.is_empty() { let mut pairs = url.query_pairs_mut(); for (k, v) in query { pairs.append_pair(k, v); } }
    Ok(url)
}

/// Maps a Graph error body to a short Vietnamese message; never echoes upstream text.
fn map_graph_error(status: u16, body: &[u8]) -> String {
    let parsed: Option<Value> = serde_json::from_slice(body).ok();
    let error = parsed.as_ref().and_then(|v| v.get("error"));
    let code = error.and_then(|e| e.get("code")).and_then(Value::as_i64);
    let sub = error.and_then(|e| e.get("error_subcode")).and_then(Value::as_i64);
    if code == Some(551) || sub == Some(2018108) { return "Đã quá 24 giờ kể từ tin cuối của khách; chưa thể trả lời.".into(); }
    match code {
        Some(190) => "Token Page không hợp lệ hoặc đã hết hạn.".into(),
        Some(10) | Some(200) | Some(230) => "Token Page thiếu quyền pages_messaging.".into(),
        Some(4) | Some(17) | Some(32) | Some(613) => "Facebook đang giới hạn tần suất yêu cầu. Hãy thử lại sau.".into(),
        _ if status == 401 => "Token Page không hợp lệ hoặc đã hết hạn.".into(),
        _ => "Facebook từ chối yêu cầu hoặc xảy ra lỗi. Hãy thử lại sau.".into(),
    }
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// Parses Graph timestamps such as `2024-05-01T10:20:30+0000` into milliseconds since epoch.
fn parse_graph_time(value: &str) -> Option<i64> {
    let b = value.as_bytes();
    if b.len() < 19 || !value.is_ascii() || b[4] != b'-' || b[7] != b'-' || (b[10] != b'T' && b[10] != b' ') || b[13] != b':' || b[16] != b':' { return None; }
    let num = |a: usize, z: usize| value[a..z].parse::<i64>().ok();
    let (y, mo, d, h, mi, s) = (num(0, 4)?, num(5, 7)?, num(8, 10)?, num(11, 13)?, num(14, 16)?, num(17, 19)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || s > 60 { return None; }
    let mut rest = &value[19..];
    if let Some(stripped) = rest.strip_prefix('.') { rest = stripped.trim_start_matches(|ch: char| ch.is_ascii_digit()); }
    let offset = match rest.as_bytes().first() {
        None | Some(b'Z') => 0,
        Some(sign @ (b'+' | b'-')) => {
            let digits: String = rest[1..].chars().filter(|ch| *ch != ':').collect();
            if digits.len() != 4 || !digits.bytes().all(|byte| byte.is_ascii_digit()) { return None; }
            let secs = digits[..2].parse::<i64>().ok()? * 3600 + digits[2..].parse::<i64>().ok()? * 60;
            if *sign == b'-' { -secs } else { secs }
        }
        _ => return None,
    };
    Some((days_from_civil(y, mo, d) * 86400 + h * 3600 + mi * 60 + s - offset) * 1000)
}

fn parse_account(value: &Value, expected_id: &str) -> Result<Value, String> {
    let id = value.get("id").and_then(Value::as_str).unwrap_or_default();
    if id != expected_id { return Err("Token không thuộc Page này.".into()); }
    let name = clean(value.get("name").and_then(Value::as_str).unwrap_or_default(), 200, false);
    Ok(json!({"id": id, "name": if name.is_empty() { id.to_owned() } else { name }}))
}

fn participants<'a>(value: &'a Value) -> Vec<&'a Value> {
    value.get("participants").and_then(|p| p.get("data")).and_then(Value::as_array).map(|a| a.iter().collect()).unwrap_or_default()
}

fn parse_conversations(body: &Value, page_id: &str) -> Vec<Value> {
    let Some(items) = body.get("data").and_then(Value::as_array) else { return vec![] };
    items.iter().filter_map(|item| {
        let id = item.get("id").and_then(Value::as_str).filter(|id| valid_conversation_id(id))?;
        let other = participants(item).into_iter().find(|p| p.get("id").and_then(Value::as_str).is_some_and(|pid| pid != page_id))?;
        let participant_id = other.get("id").and_then(Value::as_str).filter(|p| vault::valid_page_id(p))?;
        Some(json!({
            "id": id,
            "participantId": participant_id,
            "participantName": clean(other.get("name").and_then(Value::as_str).unwrap_or_default(), 200, false),
            "snippet": clean(item.get("snippet").and_then(Value::as_str).unwrap_or_default(), 300, false),
            "updatedTime": item.get("updated_time").and_then(Value::as_str).and_then(parse_graph_time).unwrap_or(0),
            "unreadCount": item.get("unread_count").and_then(Value::as_u64).map_or(Value::Null, |n| json!(n)),
        }))
    }).collect()
}

fn attachment_kind(mime: Option<&str>) -> &'static str {
    match mime { Some(m) if m.starts_with("image/") => "image", Some(_) => "file", None => "other" }
}

/// Normalises a conversation with its messages; fails when the page is not a participant.
fn parse_messages(body: &Value, page_id: &str) -> Result<Vec<Value>, String> {
    if !participants(body).iter().any(|p| p.get("id").and_then(Value::as_str) == Some(page_id)) { return Err("Cuộc trò chuyện không thuộc Page này.".into()); }
    let items = body.get("messages").and_then(|m| m.get("data")).and_then(Value::as_array).cloned().unwrap_or_default();
    let mut out: Vec<Value> = items.iter().filter_map(|item| {
        let id = item.get("id").and_then(Value::as_str).filter(|id| !id.is_empty() && id.len() <= 256)?;
        let from = item.get("from");
        let from_id = from.and_then(|f| f.get("id")).and_then(Value::as_str).unwrap_or_default();
        let attachments: Vec<Value> = item.get("attachments").and_then(|a| a.get("data")).and_then(Value::as_array).map(|list| list.iter().take(20).map(|a| {
            let name = a.get("name").and_then(Value::as_str).map(|n| clean(n, 200, false)).filter(|n| !n.is_empty());
            json!({"kind": attachment_kind(a.get("mime_type").and_then(Value::as_str)), "name": name})
        }).collect()).unwrap_or_default();
        Some(json!({
            "id": id,
            "fromId": clean(from_id, 128, false),
            "fromName": clean(from.and_then(|f| f.get("name")).and_then(Value::as_str).unwrap_or_default(), 200, false),
            "self": from_id == page_id,
            "text": clean(item.get("message").and_then(Value::as_str).unwrap_or_default(), 20_000, true),
            "createdTime": item.get("created_time").and_then(Value::as_str).and_then(parse_graph_time).unwrap_or(0),
            "attachments": attachments,
        }))
    }).collect();
    out.sort_by_key(|m| m["createdTime"].as_i64().unwrap_or(0));
    out.truncate(50);
    Ok(out)
}

fn normalise_token(token: &str) -> Result<String, String> {
    let token = token.trim();
    if token.is_empty() || token.len() > MAX_TOKEN || !token.bytes().all(|b| b.is_ascii_graphic()) { return Err("Token Page không hợp lệ.".into()); }
    Ok(token.to_owned())
}

fn normalise_text(text: &str) -> Result<String, String> {
    let text = text.trim();
    if text.is_empty() { return Err("Nội dung tin nhắn đang trống.".into()); }
    if text.chars().count() > MAX_TEXT_CHARS { return Err("Tin nhắn dài quá 2000 ký tự.".into()); }
    Ok(text.to_owned())
}

fn registry_upsert(mut accounts: Vec<Value>, account: Value) -> Result<Vec<Value>, String> {
    let id = account["id"].as_str().unwrap_or_default().to_owned();
    match accounts.iter_mut().find(|a| a["id"].as_str() == Some(id.as_str())) {
        Some(existing) => *existing = account,
        None => { if accounts.len() >= MAX_ACCOUNTS { return Err("Đã đạt tối đa 20 Page. Hãy gỡ bớt Page trước.".into()); } accounts.push(account); }
    }
    Ok(accounts)
}

fn parse_registry(bytes: &[u8]) -> Vec<Value> {
    let Ok(Value::Array(items)) = serde_json::from_slice::<Value>(bytes) else { return vec![] };
    items.iter().filter_map(|a| {
        let id = a.get("id").and_then(Value::as_str).filter(|id| vault::valid_page_id(id))?;
        Some(json!({"id": id, "name": clean(a.get("name").and_then(Value::as_str).unwrap_or(id), 200, false)}))
    }).take(MAX_ACCOUNTS).collect()
}

// ---------- registry file ----------

fn registry_path(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app.path().app_data_dir().map_err(|_| "Không tìm được thư mục dữ liệu.".to_owned())?;
    Ok(crate::zalo::cache::prepare_authority_dir(&root)?.join("messenger-accounts.json"))
}

fn read_registry(path: &PathBuf) -> Result<Vec<Value>, String> {
    match std::fs::read(path) {
        Ok(bytes) if bytes.len() <= 256 * 1024 => Ok(parse_registry(&bytes)),
        Ok(_) => Err("Danh sách Page đã lưu không hợp lệ.".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(_) => Err("Không đọc được danh sách Page đã lưu.".into()),
    }
}

fn write_registry(path: &PathBuf, accounts: &[Value]) -> Result<(), String> {
    let bytes = serde_json::to_vec(accounts).map_err(|_| "Không lưu được danh sách Page.".to_owned())?;
    let temp = path.with_extension("json.tmp");
    #[cfg(unix)] let written = { use std::{io::Write, os::unix::fs::OpenOptionsExt}; std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&temp).and_then(|mut f| f.write_all(&bytes)) };
    #[cfg(not(unix))] let written = std::fs::write(&temp, &bytes);
    written.and_then(|_| std::fs::rename(&temp, path)).map_err(|_| "Không lưu được danh sách Page.".to_owned())
}

// ---------- network (small, separable) ----------

async fn graph_call(token: &str, url: reqwest::Url, body: Option<&Value>, net_error: &str) -> Result<Value, String> {
    let client = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(10)).https_only(true).build().map_err(|_| "Không tạo được kết nối mạng.".to_owned())?;
    let request = match body { Some(body) => client.post(url).json(body), None => client.get(url) };
    let mut response = request.bearer_auth(token).send().await.map_err(|_| net_error.to_owned())?;
    if response.content_length().is_some_and(|n| n as usize > MAX_RESPONSE) { return Err("Phản hồi từ Facebook quá lớn.".into()); }
    let mut bytes: Vec<u8> = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| net_error.to_owned())? {
        if bytes.len() + chunk.len() > MAX_RESPONSE { return Err("Phản hồi từ Facebook quá lớn.".into()); }
        bytes.extend_from_slice(&chunk);
    }
    let status = response.status();
    if !status.is_success() { return Err(map_graph_error(status.as_u16(), &bytes)); }
    serde_json::from_slice(&bytes).map_err(|_| "Facebook trả về dữ liệu không đúng định dạng.".to_owned())
}

fn page_token(page_id: &str) -> Result<String, String> {
    if !vault::valid_page_id(page_id) { return Err("ID Page không hợp lệ.".into()); }
    vault::load(page_id)?.ok_or_else(|| "Chưa kết nối Page này.".to_owned())
}

// ---------- commands ----------

#[tauri::command]
pub async fn messenger_connect(app: AppHandle, page_id: String, access_token: String) -> Result<Value, String> {
    let page_id = page_id.trim().to_owned();
    if !vault::valid_page_id(&page_id) { return Err("ID Page phải là dãy chữ số.".into()); }
    let token = normalise_token(&access_token)?;
    let body = graph_call(&token, graph_url(&page_id, &[("fields", "id,name")])?, None, NET_ERROR).await?;
    let account = parse_account(&body, &page_id)?;
    let path = registry_path(&app)?;
    let _guard = REGISTRY_LOCK.lock().map_err(|_| "Không lưu được danh sách Page.".to_owned())?;
    let existing = read_registry(&path)?;
    let known = existing.iter().any(|a| a["id"].as_str() == Some(page_id.as_str()));
    let updated = registry_upsert(existing, account.clone())?;
    vault::save(&page_id, &token)?;
    if let Err(e) = write_registry(&path, &updated) {
        if !known { let _ = vault::remove(&page_id); }
        return Err(e);
    }
    Ok(account)
}

#[tauri::command]
pub fn messenger_accounts(app: AppHandle) -> Result<Value, String> {
    let path = registry_path(&app)?;
    let _guard = REGISTRY_LOCK.lock().map_err(|_| "Không đọc được danh sách Page.".to_owned())?;
    Ok(Value::Array(read_registry(&path)?))
}

#[tauri::command]
pub fn messenger_forget(app: AppHandle, page_id: String) -> Result<(), String> {
    if !vault::valid_page_id(&page_id) { return Err("ID Page không hợp lệ.".into()); }
    let path = registry_path(&app)?;
    let _guard = REGISTRY_LOCK.lock().map_err(|_| "Không xóa được Page.".to_owned())?;
    vault::remove(&page_id)?;
    let remaining: Vec<Value> = read_registry(&path)?.into_iter().filter(|a| a["id"].as_str() != Some(page_id.as_str())).collect();
    write_registry(&path, &remaining)
}

#[tauri::command]
pub async fn messenger_conversations(page_id: String) -> Result<Value, String> {
    let token = page_token(&page_id)?;
    let url = graph_url(&format!("{page_id}/conversations"), &[("fields", "id,updated_time,snippet,participants,unread_count"), ("limit", "50"), ("platform", "messenger")])?;
    let body = graph_call(&token, url, None, NET_ERROR).await?;
    Ok(Value::Array(parse_conversations(&body, &page_id)))
}

#[tauri::command]
pub async fn messenger_messages(app: AppHandle, page_id: String, conversation_id: String) -> Result<Value, String> {
    if !valid_conversation_id(&conversation_id) { return Err("Mã cuộc trò chuyện không hợp lệ.".into()); }
    let token = page_token(&page_id)?;
    let url = graph_url(&conversation_id, &[("fields", "participants,messages.limit(50){id,message,from,created_time,attachments{mime_type,name}}")])?;
    let body = graph_call(&token, url, None, NET_ERROR).await?;
    let messages = parse_messages(&body, &page_id)?;
    // Keep a copy in the app database (best effort: reading never fails because saving did).
    let rows: Vec<crate::storage::chat::SavedMessage> = messages.iter().filter_map(|m| Some(crate::storage::chat::SavedMessage {
        remote_id: Some(m["id"].as_str()?.to_owned()), sender: m["fromName"].as_str().unwrap_or("").to_owned(), text: m["text"].as_str().filter(|t| !t.trim().is_empty())?.to_owned(), at_ms: m["createdTime"].as_i64()?, own: m["self"] == true, image: None,
    })).collect();
    let _ = crate::storage::chat::save_conversation(&app, "messenger", "page", &page_id, &page_id, &conversation_id, None, None, &rows);
    Ok(Value::Array(messages))
}

#[tauri::command]
pub async fn messenger_send(page_id: String, recipient_id: String, text: String) -> Result<Value, String> {
    if !vault::valid_page_id(&recipient_id) { return Err("ID người nhận không hợp lệ.".into()); }
    let text = normalise_text(&text)?;
    let token = page_token(&page_id)?;
    let payload = json!({"recipient": {"id": recipient_id}, "messaging_type": "RESPONSE", "message": {"text": text}});
    // No automatic retry: a failed request may already have reached Meta.
    let body = graph_call(&token, graph_url(&format!("{page_id}/messages"), &[])?, Some(&payload), SEND_NET_ERROR).await?;
    let id = body.get("message_id").and_then(Value::as_str).filter(|id| !id.is_empty() && id.len() <= 256).ok_or_else(|| "Chưa xác định tin đã gửi hay chưa. Hãy kiểm tra cuộc trò chuyện.".to_owned())?;
    Ok(json!({"messageId": id}))
}

/// Read-only snapshot of the personal chat list, scraped from what the user's own Messenger page in browser shows on screen.
/// No cookies or tokens are read; the page script only reports visible names, profile links, previews and tiny avatars to the Lumina browser (`web_profile`).
/// Every personal account is a slot: its own browser profile folder, process and snapshot. The legacy single account is the slot "default".
const DEFAULT_SLOT: &str = "default";
const SLOTS_FILE: &str = "messenger-personal-slots.json";
const DUPLICATE_ACCOUNT: &str = "Tài khoản Facebook này đã có sẵn trong danh sách Messenger nên không thêm lại. Hãy dùng mục tài khoản đã có (Mở Trình duyệt Lumina / Cài đặt).";

static SLOTS: Registry = Registry::new(SLOTS_FILE, 8, "Messenger");

fn valid_slot(id: &str) -> bool { id == DEFAULT_SLOT || (id.len() == 32 && id.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))) }

fn unregister_slot(app: &AppHandle, slot: &str, save: bool) {
    SLOTS.unregister(app, slot, save);
    crate::events::forget(&format!("messenger:personal:{slot}"));
    crate::events::forget(&format!("messenger:personal:{slot}:chat"));
}

/// Slots saved by the previous run. Before the registry existed, the flag file meant "the default account is signed in".
fn stored_slots(app: &AppHandle) -> Vec<String> {
    let mut slots = SLOTS.stored(app, valid_slot);
    if personal_flag(app).is_some_and(|path| path.exists()) && !slots.iter().any(|slot| slot == DEFAULT_SLOT) { slots.insert(0, DEFAULT_SLOT.to_owned()); }
    slots.truncate(SLOTS.max());
    slots
}

/// `entries` are (slot, Facebook account id or ""). A query matches a slot id or an account id; no query means the first signed-in account.
fn pick_slot<'a>(entries: &'a [(String, String)], wanted: Option<&str>) -> Option<&'a str> {
    let found = match wanted.filter(|w| !w.is_empty()) {
        Some(w) => entries.iter().find(|(slot, _)| slot == w).or_else(|| entries.iter().find(|(_, account)| account == w)),
        None => entries.iter().find(|(_, account)| !account.is_empty()).or_else(|| entries.first()),
    };
    found.map(|(slot, _)| slot.as_str())
}

/// The slot a query (slot id or Facebook account id) refers to; `None` query means the first account.
pub fn resolve_personal(wanted: Option<&str>) -> Option<String> { pick_slot(&SLOTS.accounts(), wanted).map(str::to_owned) }

/// The default slot may still read data stored before accounts were separated.
pub fn legacy_slot(slot: &str) -> bool { slot == DEFAULT_SLOT }

/// Another slot that already holds this Facebook account.
fn account_owner(slot: &str, account: &str) -> Option<String> {
    SLOTS.accounts().into_iter().find(|(other, id)| other != slot && id == account).map(|(other, _)| other)
}

fn account_json(snap: &Value, slot: &str) -> Value { json!({ "id": snap["accountId"], "name": snap["name"], "slot": slot }) }

fn threads_event(snap: &Value, slot: &str) -> Value {
    let threads: Vec<Value> = snap["threads"].as_array().map(|l| l.iter().map(|t| json!({ "id": t["id"], "name": t["name"], "preview": t["preview"], "ageSeconds": t["ageSeconds"], "unread": t["unread"], "replied": t["replied"], "firstRequest": t["firstRequest"], "group": t["group"] == true, "members": t["members"], "selfUpdate": t["selfUpdate"] })).collect()).unwrap_or_default();
    json!({ "type": "threads", "channel": "messenger", "source": "personal", "account": account_json(snap, slot), "threads": threads })
}

fn messages_event(snap: &Value, slot: &str) -> Option<Value> {
    let chat = &snap["chat"];
    let id = chat["id"].as_str()?;
    let name = snap["threads"].as_array().and_then(|l| l.iter().find(|t| t["id"] == id)).map(|t| t["name"].clone()).unwrap_or(Value::Null);
    let messages: Vec<Value> = chat["messages"].as_array().map(|l| l.iter().map(|m| json!({ "sender": m["sender"], "text": m["text"], "at": m["at"], "self": m["self"], "hasImage": m["image"] != "" })).collect()).unwrap_or_default();
    Some(json!({ "type": "messages", "channel": "messenger", "source": "personal", "account": account_json(snap, slot), "thread": { "id": id, "name": name }, "messages": messages }))
}

// A sent message may reach the conversation list before the open pane.
// Keep that signal in memory only. Only verified message cells enter history.
fn track_self_updates(previous: &Option<Value>, next: &mut Value, now: u64) {
    let Some(prev) = previous else { return };
    if next["accountId"].as_str().is_none_or(str::is_empty) || prev["accountId"] != next["accountId"] { return; }
    let Some(old) = prev["threads"].as_array() else { return };
    if old.is_empty() { return; }
    let by_id: HashMap<_, _> = old.iter().filter_map(|t| Some((t["id"].as_str()?, t))).collect();
    let Some(rows) = next["threads"].as_array_mut() else { return };
    for row in rows {
        let Some(id) = row["id"].as_str() else { continue };
        let preview = row["preview"].as_str().unwrap_or_default();
        let Some(text) = preview.strip_prefix("Bạn:").or_else(|| preview.strip_prefix("You:")).map(str::trim).filter(|t| !t.is_empty()) else { continue };
        let prior = by_id.get(id);
        let age = row["ageSeconds"].as_u64().unwrap_or(0);
        let timed = row["hasTime"] == true;
        let repeated = timed && prior.is_some_and(|p| p["ageSeconds"].as_u64().unwrap_or(0) >= 120 && age < 60);
        if let Some(p) = prior.filter(|p| p["preview"] == row["preview"] && !repeated) {
            row["selfUpdate"] = p["selfUpdate"].clone();
        } else if (timed && age < 120) || (!timed && prior.is_some()) {
            row["selfUpdate"] = json!({"text":text, "at":now.saturating_sub(age * 1000)});
        }
        row["unread"] = json!(false);
    }
}

/// A conversation that is unread and whose preview changed since the last scan carries a new incoming message.
/// The first scan after start-up only sets the baseline.
fn notify_new_messages(app: &AppHandle, previous: &Option<Value>, next: &Value) {
    let Some(prev) = previous else { return };
    if prev["accountId"] != next["accountId"] { return; }
    let owner_id = next["accountId"].as_str().unwrap_or_default();
    // Nhóm: mặc định ("mentions") chỉ báo khi tin nhắc tên tài khoản; "all" báo mọi tin chỉ báo khi tin nhắc tên tài khoản (chat 1-1 luôn báo).
    let mentions_only = crate::notify::notify_scope(&format!("messenger:personal:{owner_id}"), "mentions") == "mentions";
    let account_name = next["name"].as_str().unwrap_or_default();
    let skipped = |group: bool, text: &str| group && mentions_only && mentions_account(text, account_name) == Some(false);
    let (Some(old), Some(new)) = (prev["threads"].as_array(), next["threads"].as_array()) else { return };
    let by_id: HashMap<_, _> = old.iter().filter_map(|t| Some((t["id"].as_str()?, t))).collect();
    for t in new {
        let Some(id) = t["id"].as_str() else { continue };
        if t["unread"] != true || t["preview"].as_str().is_some_and(is_own_preview) { continue; }
        if skipped(t["group"] == true, t["preview"].as_str().unwrap_or_default()) { continue; }
        let changed = by_id.get(id).is_none_or(|o| o["preview"] != t["preview"] || o["unread"] != true);
        let owner = next["accountId"].as_str().unwrap_or_default();
        if changed && !crate::notify::personal_muted(owner, id) {
            crate::notify::message_with_avatar(app, &format!("messenger:personal:{owner}"), id, t["name"].as_str().unwrap_or("Messenger"), t["preview"].as_str().unwrap_or(""), t["avatar"].as_str().filter(|a| a.starts_with("data:image/jpeg;base64,")), crate::notify::NotificationTarget::new("messenger", &format!("personal:{owner}"), id, Some(t["group"] == true)).as_ref());
        }
    }
    // The background browser keeps the last opened chat open, and Messenger marks messages arriving there as read (no unread row): report them from the chat itself.
    if let Some((id, _sender, text)) = new_incoming_in_open_chat(prev, next) {
        let owner = next["accountId"].as_str().unwrap_or_default();
        let row = new.iter().find(|t| t["id"].as_str() == Some(id.as_str()));
        // A row already unread was handled by the loop above.
        if row.is_some_and(|t| t["unread"] != true) && !crate::notify::personal_muted(owner, &id) && !skipped(row.is_some_and(|t| t["group"] == true), &text) {
            let row = row.unwrap_or(&Value::Null);
            crate::notify::message_with_avatar(app, &format!("messenger:personal:{owner}"), &id, row["name"].as_str().unwrap_or("Messenger"), &text, row["avatar"].as_str().filter(|a| a.starts_with("data:image/jpeg;base64,")), crate::notify::NotificationTarget::new("messenger", &format!("personal:{owner}"), &id, Some(row["group"] == true)).as_ref());
        }
    }
}

/// Whether `text` mentions the account: "@<name>" or the full name written in it (Messenger shows a mention as the plain name).
/// None when the account name is unknown or too short to tell, so the caller keeps notifying.
fn mentions_account(text: &str, name: &str) -> Option<bool> {
    let name = name.trim().to_lowercase();
    if name.chars().count() < 2 { return None; }
    Some(text.to_lowercase().contains(&name))
}

/// The open chat of the same account and thread got a message from someone else that the previous snapshot did not have.
/// Returns (thread id, sender, text). Counts equal (sender, text) pairs so timestamps never matter.
fn new_incoming_in_open_chat(prev: &Value, next: &Value) -> Option<(String, String, String)> {
    if prev["accountId"] != next["accountId"] { return None; }
    let id = next["chat"]["id"].as_str().filter(|i| !i.is_empty())?;
    if prev["chat"]["id"].as_str() != Some(id) { return None; }
    let (old, new) = (prev["chat"]["messages"].as_array()?, next["chat"]["messages"].as_array()?);
    if new.len() <= old.len() { return None; }
    let last = new.last()?;
    if last["self"] == true { return None; }
    let text = last["text"].as_str().map(str::trim).filter(|t| !t.is_empty()).unwrap_or("[Ảnh]");
    if text == "[Ảnh]" && last["hasImage"] != true && last["image"].as_str().is_none_or(str::is_empty) { return None; }
    let same = |m: &&Value| m["sender"] == last["sender"] && m["text"] == last["text"] && m["self"] != true;
    if new.iter().filter(same).count() <= old.iter().filter(same).count() { return None; }
    Some((id.to_owned(), last["sender"].as_str().unwrap_or_default().to_owned(), text.to_owned()))
}

/// Publishes only what changed between two snapshots.
fn publish_changes(slot: &str, previous: &Option<Value>, next: &Value) {
    let (old_threads, old_chat) = previous.as_ref().map(|p| (threads_event(p, slot), messages_event(p, slot))).unwrap_or((Value::Null, None));
    let new_threads = threads_event(next, slot);
    if new_threads != old_threads { crate::events::publish(Some(&format!("messenger:personal:{slot}")), &new_threads); }
    if let Some(chat) = messages_event(next, slot) { if Some(&chat) != old_chat.as_ref() { crate::events::publish(Some(&format!("messenger:personal:{slot}:chat")), &chat); } }
}

/// Emitted to the app every time the window reports new data, so the UI refreshes at once instead of waiting for a poll.
const PERSONAL_EVENT: &str = "messenger-personal";
const MAX_PERSONAL_THREADS: usize = 40;
const MAX_AVATAR_CHARS: usize = 40_000;
const MAX_IMAGE_CHARS: usize = 1_250_000;
/// Photos the page already sent (the page sends each one once), by the key it gave them.
static IMAGE_STORE: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());
const MAX_STORED_IMAGES: usize = 24;
const AVATAR_PREFIX: &str = "data:image/jpeg;base64,";
const PERSONAL_SCRIPT: &str = r#"(() => {
  if (window.top !== window || !/(^|\.)(facebook|messenger)\.com$/.test(location.hostname)) return;
  // Đã đăng nhập xong (có cookie c_user) nhưng đang ở bảng tin/trang khác: chuyển sang hộp thư, mỗi lần cách nhau 15 giây để không lặp.
  if (/(^|\.)facebook\.com$/.test(location.hostname) && /(^|;\s*)c_user=/.test(document.cookie)
      && !/^\/(messages|login|checkpoint|two_step_verification|recover|device-based|privacy|policies|help)/.test(location.pathname)) {
    try {
      const last = Number(sessionStorage.getItem('__luminaToMessages') || 0);
      if (Date.now() - last > 15000) { sessionStorage.setItem('__luminaToMessages', String(Date.now())); location.replace('https://www.facebook.com/messages/'); return; }
    } catch { /* storage unavailable */ }
  }
  // Cửa sổ chạy nền (ẩn) bị WebKit báo là "không hiển thị" nên Facebook ngừng cập nhật tin mới. Báo luôn là đang hiển thị và có tiêu điểm.
  try {
    Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
    Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
    document.hasFocus = () => true;
    for (const target of [document, window]) target.addEventListener('visibilitychange', event => event.stopImmediatePropagation(), true);
  } catch { /* trang không cho đổi: bỏ qua */ }
  const NONCE = '__NONCE__';
  // Tin mới của Messenger đi qua WebSocket (gateway.facebook.com/ws/lightspeed, edge-chat.facebook.com/chat), không qua GraphQL.
  // Mỗi khung dữ liệu đến là dấu hiệu có thay đổi: gọi quét ngay (giới hạn 1 lần mỗi 0,6 giây) thay vì chờ chu kỳ.
  let poked = 0;
  window.__luminaPoke = () => { const now = Date.now(); if (now - poked < 600) return; poked = now; setTimeout(() => window.__luminaScan?.(), 120); };
  try {
    const NativeSocket = window.WebSocket;
    window.WebSocket = function (url, protocols) {
      const socket = protocols === undefined ? new NativeSocket(url) : new NativeSocket(url, protocols);
      try { if (/\/(ws\/lightspeed|ws\/realtime|chat)(\?|$)/.test(String(url))) socket.addEventListener('message', () => window.__luminaPoke?.()); } catch { /* bỏ qua */ }
      return socket;
    };
    window.WebSocket.prototype = NativeSocket.prototype;
    for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) window.WebSocket[k] = NativeSocket[k];
  } catch { /* trang không cho đổi: bỏ qua */ }
let last = '', busy = false, rescan = false, listed = [];
  const loadingAvatars = new Set(), retryAvatar = new Map();
  const SEL = 'a[href*="/messages/t/"],a[href*="/messages/e2ee/t/"],a[href*="/messages/requests/t/"],a[href*="/messages/requests/e2ee/t/"]';
  const clip = (t, n) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const units = { 'giây': 1, s: 1, 'phút': 60, m: 60, 'giờ': 3600, h: 3600, 'ngày': 86400, d: 86400, 'tuần': 604800, w: 604800, 'tháng': 2592000, 'năm': 31536000, y: 31536000 };
  const cache = new Map(), sentAvatar = new Map(); // avatars are sent once; the app keeps them
  async function avatar(u) {
    if (!u || !/^https:\/\/[^/]+\.(fbcdn\.net|facebook\.com)\//.test(u)) return '';
    if (cache.has(u)) return cache.get(u);
    let data = '';
    try {
      const bmp = await createImageBitmap(await (await fetch(u, { signal: AbortSignal.timeout(6000) })).blob());
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 112;
      canvas.getContext('2d').drawImage(bmp, 0, 0, 112, 112);
      data = canvas.toDataURL('image/jpeg', 0.85);
    } catch (e) { /* no avatar: the app shows initials */ }
    if (data) {
      if (cache.size >= 100) cache.delete(cache.keys().next().value);
      cache.set(u, data);
    }
    return data;
  }
  const imgUrl = (el) => { const im = el && el.querySelector('img,image'); return im ? (im.currentSrc || im.getAttribute('src') || im.getAttribute('xlink:href') || im.getAttribute('href') || '') : ''; };
  function selfId() {
    for (const sc of document.querySelectorAll('script')) {
      const t = sc.textContent || ''; const i = t.indexOf('CurrentUserInitialData');
      if (i < 0) continue;
      const m = t.slice(i, i + 800).match(/"USER_ID":"(\d{1,30})"/);
      if (m) return m[1];
    }
    return '';
  }
  function selfName() {
    for (const sc of document.querySelectorAll('script')) {
      const t = sc.textContent || ''; const i = t.indexOf('CurrentUserInitialData');
      if (i < 0) continue;
      const m = t.slice(i, i + 800).match(/"NAME":("(?:[^"\\]|\\.)*")/);
      if (m) { try { return JSON.parse(m[1]); } catch (e) { return ''; } }
    }
    return '';
  }
  const DOW = { 'chủ nhật': 0, 'thứ hai': 1, 'thứ ba': 2, 'thứ tư': 3, 'thứ năm': 4, 'thứ sáu': 5, 'thứ bảy': 6 };
  function parseWhen(s) {
    const hm = s.match(/(\d{1,2}):(\d{2})\s*(ch|sáng|pm|am)?/i);
    if (!hm) return Date.now();
    let h = +hm[1]; const tag = (hm[3] || '').toLowerCase();
    if ((tag === 'ch' || tag === 'pm') && h < 12) h += 12; else if ((tag === 'sáng' || tag === 'am') && h === 12) h = 0;
    const d = new Date(); d.setHours(h, +hm[2], 0, 0);
    const full = s.match(/(\d{1,2}) (?:[Tt]háng|[Tt]hg) (\d{1,2}), (\d{4})/);
    if (full) { d.setFullYear(+full[3], +full[2] - 1, +full[1]); return d.getTime(); }
    const low = s.toLowerCase(), w = Object.keys(DOW).find((k) => low.includes(k));
    if (w) { d.setDate(d.getDate() - ((d.getDay() - DOW[w] + 7) % 7)); if (d.getTime() > Date.now()) d.setDate(d.getDate() - 7); }
    return d.getTime();
  }
  // Messages of the conversation that is open in the window; each text cell carries "Lúc <time>, <sender>: <text>" as its label.
  // Photos are cells without a label (or with a "Có một hình ảnh…" label) that contain a large <img>/<canvas>; the newest few are shrunk and sent.
  const MEDIA_RX = /^Có một (hình ảnh|ảnh|nhãn dán|gif|video)/i;
  const stickerLabel = /^(?:(?:Có một |Đã gửi (?:một )?)?nhãn dán|(?:sent )?(?:a )?sticker|contains a sticker|\[Nhãn dán\])/i;
  // Stickers are an <img>/<canvas>, or a <div> that paints the picture as a CSS background (no <img> inside).
  const bgUrl = (e) => /url\(["']?(.+?)["']?\)/.exec(getComputedStyle(e).backgroundImage || '')?.[1] || '';
  function stickerMedia(el, text) {
    if (text && !stickerLabel.test(text)) return;
    const fits = e => e.clientWidth >= 40 && e.clientHeight >= 40 && !e.closest('a');
    const named = e => /sticker|nhãn dán/i.test(e.alt || e.getAttribute('aria-label') || '');
    return [...el.querySelectorAll('img,canvas')].find(e =>
      fits(e) && !/đã xem|seen by/i.test(e.alt || '') && (text || named(e))) ||
      [...el.querySelectorAll('div,span')].find(e => fits(e) && bgUrl(e) && (text || named(e)));
  }
  // The page describes attachments in a sentence ("Có một file đính kèm, tên là a.pdf"); show them like the other channels do.
  const FILE_RX = /^(?:Có một|Đã gửi một|Sent a|Sent an) (?:file|tệp|tập tin|attachment)[^,:]*?(?:,|:)? ?(?:tên là|named|name is)\s*(.+)$/i;
  function attachmentText(text, el) {
    if (stickerLabel.test(text)) return '[Nhãn dán]';
    const file = FILE_RX.exec(text);
    if (!file) return text;
    // The card shows the size next to the name ("22,97 KB").
    const size = /(?:^|\s)(\d{1,4}(?:[.,]\d{1,2})?\s?(?:KB|MB|GB|B))(?:\s|$)/i.exec((el.innerText || '').replace(/\u00a0/g, ' '))?.[1];
    return '[Tệp: ' + file[1].trim().slice(0, 120) + (size ? ' (' + size.replace(/\s+/g, ' ') + ')' : '') + ']';
  }
  const bigMedia = (el) => [...el.querySelectorAll('img,canvas')].find((e) => e.clientWidth >= 100 && e.clientHeight >= 60 && !/đã xem/i.test(e.alt || ''));
  const shrunk = new Map();
  function encodeMedia(src, w, h, sticker) {
    const k = Math.min(1, (sticker ? 192 : 800) / Math.max(w, h)), canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * k)); canvas.height = Math.max(1, Math.round(h * k));
    canvas.getContext('2d').drawImage(src, 0, 0, canvas.width, canvas.height);
    return sticker ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.78);
  }
  const hashOf = (text) => { let h = 5381; for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + text.length.toString(36); };
  const sentImages = new Set(); // each photo is sent once; the app remembers it by key
  // Preserve the original animation when the page can read a small sticker.
  const STICKER_MAX = 900000; // an animated sticker is sent whole; static fallback only when it is bigger
  let animLeft = 1500000; // bytes of animated stickers still allowed in this scan (the bridge message has a size limit)
  async function stickerData(key) {
    try {
      const url = new URL(key);
      if (!['blob:', 'data:'].includes(url.protocol) &&
          !(url.protocol === 'https:' && /\.(fbcdn\.net|fbsbx\.com|facebook\.com)$/.test(url.hostname))) return '';
      const res = await fetch(key, { credentials: 'omit', signal: AbortSignal.timeout(1800) });
      if (!res.ok || Number(res.headers.get('content-length')) > Math.min(STICKER_MAX, animLeft)) return '';
      const blob = await res.blob();
      if (blob.size > Math.min(STICKER_MAX, animLeft) || !/^image\/(gif|webp|png)$/.test(blob.type)) return '';
      animLeft -= blob.size;
      return await new Promise(resolve => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result || '');
        reader.readAsDataURL(blob);
      });
    } catch { return ''; }
  }
  async function mediaData(e, sticker) {
    try {
      if (e.tagName === 'CANVAS') return { key: '', data: encodeMedia(e, e.width, e.height, sticker) };
      const key = e.tagName === 'IMG' ? e.currentSrc || e.src : bgUrl(e);
      const cacheKey = hashOf(sticker ? 'sticker:' + key : key);
      if (shrunk.has(cacheKey)) return { key: cacheKey, data: shrunk.get(cacheKey) };
      let data = sticker ? await stickerData(key) : '';
      // Photos already decoded in the page (data:/blob: URLs, which fetch() may not read) can be drawn directly.
      if (!data && e.tagName === 'IMG' && e.complete && e.naturalWidth > 0) { try { data = encodeMedia(e, e.naturalWidth, e.naturalHeight, sticker); } catch (err) { data = ''; } }
      if (!data) { const bmp = await createImageBitmap(await (await fetch(key)).blob()); data = encodeMedia(bmp, bmp.width, bmp.height, sticker); }
      shrunk.set(cacheKey, data);
      return { key: cacheKey, data };
    } catch (err) { return { key: '', data: '' }; }
  }
  function diagFor(el) {
    const out = { cell: { w: el.clientWidth, h: el.clientHeight }, up: [], near: [] };
    let e = el;
    for (let i = 0; i < 6 && e.parentElement; i++) { e = e.parentElement; out.up.push({ tag: e.tagName.toLowerCase(), role: e.getAttribute('role') || '', scope: e.getAttribute('data-scope') || '', w: e.clientWidth, h: e.clientHeight, kids: e.children.length }); }
    const top = el.getBoundingClientRect().top;
    for (const n of document.querySelectorAll('[role="main"] img,[role="main"] canvas,[role="main"] video,[role="main"] [role="img"],[role="main"] [style*="background-image"]')) {
      const b = n.getBoundingClientRect();
      if (b.width < 80 || b.height < 50 || Math.abs(b.top - top) > 700) continue;
      const cell = n.closest('[data-scope="messages_table"]');
      out.near.push({ tag: n.tagName.toLowerCase(), w: Math.round(b.width), h: Math.round(b.height), dy: Math.round(b.top - top), inCell: !!cell, cellLabelled: !!(cell && cell.getAttribute('aria-label')), src: n.tagName === 'IMG' ? (n.src.startsWith('blob:') ? 'blob' : n.src.startsWith('data:') ? 'data' : 'url') : '', nat: n.naturalWidth || 0 });
      if (out.near.length > 12) break;
    }
    return out;
  }
  const routeId = () => location.pathname.match(/\/messages\/(?:requests\/)?(?:e2ee\/)?t\/([^/?#]+)/)?.[1];
  const visible = el => el.getClientRects().length && !el.closest('[hidden],[inert],[aria-hidden="true"],[role="dialog"]') && getComputedStyle(el).visibility === 'visible';
  const owners = new WeakMap(), reactionTargets = new Map(), replyTargets = new Map();
  let nextTarget = 0;
  const targetSession = Date.now().toString(36);
  let observedId, routeSince = 0;
  // Two conversations can share a name (the header cannot tell them apart), so such a pane is trusted only once the address
  // has stayed on this conversation for a moment; before, a stale pane of the previous conversation could still be on screen.
  const ambiguous = (rows, row) => rows.some(r => r.id !== row.id && r.name === row.name);
  const settled = id => observedId === id && Date.now() - routeSince > 1500;
  function activePane(row) {
    if (routeId() !== row.id) return null;
    const panes = [...document.querySelectorAll('[role="main"]')].filter(main => {
      if (!visible(main)) return false;
      const titles = main.querySelectorAll('h1,h2,h3,[role="heading"],[role="grid"][aria-label]');
      return [main, ...titles].some(el => {
        if (!visible(el) || el.closest('[role="main"]') !== main || el.closest('[data-scope="messages_table"]')) return false;
        const label = clip(el.getAttribute('aria-label'), 200);
        const title = label.replace(/^(?:tin nhắn (?:trong (?:đoạn|cuộc) chat )?với|đoạn chat với|cuộc trò chuyện với|messages (?:in (?:the )?chat )?with|chat with)\s+/i, '');
        return label === row.name || title === row.name ||
          (el.matches('h1,h2,h3,[role="heading"]') && clip(el.innerText, 80) === row.name);
      });
    });
    return panes.length === 1 ? panes[0] : null;
  }
  async function chat(rows, id) {
    if (routeId() !== id) { soon(); return null; }
    if (observedId !== id) {
      observedId = id;
      routeSince = Date.now();
      setTimeout(scan, 450);
      return null;
    }
    const row = rows.find(r => r.id === id);
    if (!row) return null;
    if (ambiguous(rows, row) && !settled(id)) { setTimeout(scan, 600); return null; }
    const main = activePane(row);
    if (!main) return null;
    const mid = main.getBoundingClientRect();
    const items = []; let last = { sender: '', at: Date.now() };
    for (const el of main.querySelectorAll('[data-scope="messages_table"]')) {
      if (!visible(el) || el.closest('[role="main"]') !== main) continue;
      const label = el.getAttribute('aria-label') || '';
      const previous = owners.get(el);
      if (previous && previous.id !== id && previous.label === label) continue;
      if (!previous || previous.id !== id || previous.label !== label) owners.set(el, { id, label, token: targetSession + '-' + (++nextTarget) });
      const x = label.match(/^(?:Lúc|At) ((?:\d{1,2}:\d{2}\S*\s+\d{1,2} (?:[Tt]háng|[Tt]hg) \d{1,2}, \d{4})|[^,]+?), (.+?): ([\s\S]*)$/);
      if (x && x[3].includes('Tin nhắn và cuộc gọi mới được bảo mật') && x[3].includes('mã hóa đầu cuối') && /^\d{4},?$/.test(x[2].trim())) continue;
      if (x && x[3].trim()) {
        const self = /^(Bạn|You|Bạn đã gửi|You sent)$/i.test(x[2].trim());
        const msg = { sender: self ? 'Bạn' : clip(x[2], 80), text: x[3].trim().slice(0, 4000), at: parseWhen(x[1]), self };
        if (msg.self && el.closest('[role="row"]')?.querySelector('[aria-label^="Không gửi được"],[aria-label^="Không thể gửi"],[aria-label^="Failed to send"],[aria-label^="Couldn’t send"]')) continue;
        last = { sender: msg.sender, at: msg.at };
        const sticker = stickerMedia(el, msg.text);
        if (sticker) msg.text = '[Nhãn dán]';
        else msg.text = attachmentText(msg.text, el);
        items.push({ msg, el, sticker, media: sticker || (MEDIA_RX.test(msg.text) && bigMedia(el)) });
      } else if (!label) {
        const sticker = stickerMedia(el, '');
        const media = sticker || bigMedia(el);
        if (!media) continue;
        const r = el.getBoundingClientRect(), self = !!mid && r.left + r.width / 2 > mid.left + mid.width * 0.5;
        items.push({ msg: { sender: self ? 'Bạn' : last.sender, text: sticker ? '[Nhãn dán]' : '', at: last.at, self }, el, sticker, media });
      }
    }
    // The same sticker can appear twice (its described cell, then the bare picture cell): keep the first.
    for (let i = items.length - 1; i > 0; i--) {
      if (items[i].sticker && items[i - 1].sticker && !owners.get(items[i].el)?.label && owners.get(items[i - 1].el)?.label) items.splice(i, 1);
    }
    if (!items.length && (main.querySelector('[data-scope="messages_table"]') ||
        !main.querySelector('[role="textbox"][contenteditable="true"]'))) return null;
    // The page keeps hundreds of cells in the DOM; the newest 80 are the ones to report, not the first 80.
    if (items.length > 80) items.splice(0, items.length - 80);
    let budget = 8;
    animLeft = 1500000;
    for (let i = items.length - 1; i >= 0 && budget > 0; i--) {
      if (!items[i].media) continue;
      budget--;
      const { key, data } = await mediaData(items[i].media, !!items[i].sticker);
      if (!data) continue;
      if (key) { items[i].msg.imageKey = key; if (sentImages.has(id + ':' + key)) continue; }
      items[i].msg.image = data;
    }
    // Navigation and media decoding can finish in either order.
    if (activePane(row) !== main || items.some(({ el }) =>
      !main.contains(el) || !visible(el) || owners.get(el).label !== (el.getAttribute('aria-label') || ''))) return null;
    for (const { msg } of items) if (msg.imageKey) sentImages.add(id + ':' + msg.imageKey);
    // Temporary diagnostics: a photo message whose picture could not be found (structure and sizes only, no content).
    const missed = [...items].reverse().find((it) => MEDIA_RX.test(it.msg.text) && !it.msg.image);
    reactionTargets.clear();
    replyTargets.clear();
    for (const { el, msg } of items) {
      const owner = owners.get(el);
      // Any cell (also a bare picture or sticker) can be answered with the page's own reply button.
      msg.replyToken = owner.token;
      replyTargets.set(owner.token, { el, owner });
      if (!owner.label) continue;
      msg.reactionToken = owner.token;
      const row = el.closest('[role="row"]') || el;
      // Only an avatar link outside the message body can identify a private thread.
      if (!msg.self && row !== el) {
        const links = [...row.querySelectorAll('a[href*="/t/"]')].filter(a =>
          !el.contains(a) && !a.contains(el) && a.origin === location.origin && a.querySelector('img,svg image'));
        const peer = links.length === 1 && links[0].pathname.match(/^\/(?:messages\/)?t\/([0-9]+)\/?$/);
        if (peer && peer[1] !== id) msg.senderId = peer[1];
      }
      const badges = row.querySelectorAll('[aria-label*="reaction" i],[aria-label*="cảm xúc" i]');
      const icons = new Set();
      for (const badge of badges) {
        if (badge === el || !visible(badge)) continue;
        const summary = [badge.getAttribute('aria-label'), badge.innerText, ...[...badge.querySelectorAll('img[alt]')].map(img => img.alt)].join(' ');
        for (const emoji of summary.match(/👍|❤️?|😂|😆|😮|😢|😡/gu) || []) icons.add(emoji === '❤' ? '❤️' : emoji);
      }
      if (icons.size) msg.reactionIcons = [...icons].join('');
      reactionTargets.set(owner.token, { el, owner });
    }
    return { id, messages: items.map((it) => it.msg).filter((msg) => msg.text || msg.image || msg.imageKey), diag: missed ? diagFor(missed.el) : undefined };
  }
  window.__luminaPane = id => {
    const row = listed.find(r => r.id === id);
    return row && (!ambiguous(listed, row) || settled(id)) ? activePane(row) : null;
  };
  let reacting = false;
  // The address a file card links to, handed to the app (which downloads it itself); the page never sends file contents.
  window.__luminaFile = (id, token, request) => {
    const done = url => { void window.__luminaBridge('file', NONCE, JSON.stringify({ request, url: url || '' })); };
    const target = reactionTargets.get(token);
    if (!target || target.owner.id !== id || owners.get(target.el) !== target.owner || !window.__luminaPane(id)?.contains(target.el)) return done('');
    const row = target.el.closest('[role="row"]') || target.el;
    const links = root => [...root.querySelectorAll('a[href]')].filter(a => /^https:\/\//.test(a.href) && !/\/t\/\d+/.test(a.pathname));
    done((links(target.el)[0] || links(row)[0])?.href);
  };
  // Presses the page's own "Reply" button on a message, so the next message sent is a real reply (quoted by Messenger itself).
  window.__luminaReplyTo = async (id, token) => {
    const target = replyTargets.get(token);
    if (!target) return;
    const { el, owner } = target;
    const valid = () => owner.id === id && owners.get(el) === owner && window.__luminaPane(id)?.contains(el) && visible(el);
    if (!valid()) return;
    const row = el.closest('[role="row"]') || el;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const label = b => (b.getAttribute('aria-label') || b.innerText || '').trim();
    row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    for (let i = 0; i < 6 && valid(); i++) {
      await wait(120);
      const buttons = [...row.querySelectorAll('button,[role="button"]')].filter(b => b.getClientRects().length && !b.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"]') && /^(reply|trả lời)(?:$| to | cho )/i.test(label(b)));
      if (buttons.length === 1) { buttons[0].click(); return; }
    }
  };
  // Types the recovery PIN the app hands over into the page's own PIN dialog. The PIN is never stored or reported back; only ok/reason leave the page.
  let pinning = false;
  window.__luminaPin = async pin => {
    const done = (ok, reason) => { void window.__luminaBridge('pin', NONCE, JSON.stringify({ ok, reason: reason || '' })); };
    if (pinning) return;
    pinning = true;
    try {
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const shown = el => el.getClientRects().length && !el.closest('[hidden],[inert],[aria-hidden="true"]') && getComputedStyle(el).visibility === 'visible';
      const pinWords = /pin|mã pin|khôi phục|restore/i;
      const findDialog = () => {
        const roots = [...document.querySelectorAll('[role="dialog"]')].filter(shown);
        for (const root of roots.length ? roots : [document.body]) {
          const inputs = [...root.querySelectorAll('input')].filter(i => shown(i) && !i.disabled && !i.readOnly &&
            (['password', 'tel', 'text', 'number'].includes(i.type) || /numeric/i.test(i.inputMode || '')));
          if (inputs.length && pinWords.test(root.innerText || '')) return { root, inputs };
        }
        return null;
      };
      const found = findDialog();
      if (!found) return done(false, 'no-dialog');
      const { root, inputs } = found;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const fill = (input, value) => {
        input.focus();
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const cells = inputs.filter(i => i.maxLength === 1);
      if (cells.length >= 4) [...pin].slice(0, cells.length).forEach((digit, i) => fill(cells[i], digit));
      else fill(inputs[0], pin);
      await wait(300);
      const label = b => (b.getAttribute('aria-label') || b.innerText || '').trim();
      const buttons = [...root.querySelectorAll('button,[role="button"]')].filter(b => shown(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true' &&
        /^(xác nhận|tiếp tục|gửi|confirm|continue|submit|next|ok|done|xong)/i.test(label(b)));
      if (buttons.length) buttons[0].click();
      else {
        const target = cells.length >= 4 ? cells[cells.length - 1] : inputs[0];
        for (const type of ['keydown', 'keypress', 'keyup']) target.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      }
      await wait(5000);
      const stuck = !!findDialog();
      done(!stuck, stuck ? 'rejected' : '');
    } catch (_) {
      done(false, 'rejected');
    } finally {
      pinning = false;
    }
  };
  window.__luminaReact = async (id, token, emoji, request) => {
    const done = ok => { void window.__luminaBridge('reaction', NONCE, JSON.stringify({request,ok})); };
    if (reacting || !navigator.onLine) return done(false);
    const target = reactionTargets.get(token);
    if (!target) return done(false);
    const { el, owner } = target;
    const valid = () => owner.id === id && owners.get(el) === owner && el.getAttribute('aria-label') === owner.label &&
      window.__luminaPane(id)?.contains(el) && visible(el);
    if (!valid()) return done(false);
    reacting = true;
    let ok = false;
    try {
      const row = el.closest('[role="row"]') || el;
      const buttons = root => [...root.querySelectorAll('button,[role="button"],[role="menuitem"],[role="menuitemradio"]')].filter(b =>
        b.getClientRects().length && !b.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"]') && getComputedStyle(b).visibility === 'visible');
      const label = b => (b.getAttribute('aria-label') || b.querySelector('img')?.alt || b.innerText || '').trim();
      const wait = () => new Promise(resolve => setTimeout(resolve, 75));
      row.dispatchEvent(new MouseEvent('mouseover', {bubbles:true}));
      await wait();
      const triggers = buttons(row).filter(b => /^(react( to message)?|bày tỏ cảm xúc|thả cảm xúc)(?:$| với | to )/i.test(label(b)));
      if (triggers.length !== 1 || !valid()) return;
      const before = new Set(buttons(document));
      triggers[0].click();
      const names = {'👍':['like','thích'], '❤️':['love','yêu thích','yêu'], '😂':['haha','ha ha'], '😮':['wow','ngạc nhiên'], '😢':['sad','buồn'], '😡':['angry','phẫn nộ'], '':['remove reaction','gỡ cảm xúc','xóa cảm xúc']};
      const known = new Set([...Object.keys(names), ...Object.values(names).flat(), '😆']);
      known.delete('');
      for (let i=0; i<12; i++) {
        await wait();
        if (!valid() || !navigator.onLine) return;
        const fresh = buttons(document).filter(b => !before.has(b));
        const choices = fresh.filter(b => known.has(label(b).toLowerCase()) || known.has(b.querySelector('img')?.alt));
        if (choices.length < 3) continue;
        const options = choices.filter(b => {
          const name = label(b).toLowerCase();
          return names[emoji]?.includes(name) || (emoji === '😂' && name === '😆') || (emoji && [name, b.querySelector('img')?.alt].includes(emoji)) ||
            (!emoji && (b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-checked') === 'true'));
        });
        if (options.length === 1) { options[0].click(); ok = true; return; }
      }
    } finally { reacting = false; done(ok); }
  };
  // Unsends one of the account's own messages for everyone through the page's own "More" menu. Every step acts only on an element it found.
  let unsending = false;
  window.__luminaUnsend = async (id, token, request) => {
    const done = (ok, reason) => { void window.__luminaBridge('unsend', NONCE, JSON.stringify({ request, ok, reason: reason || '' })); };
    if (unsending) return done(false, 'busy');
    const target = reactionTargets.get(token);
    if (!target) return done(false, 'not-found');
    const { el, owner } = target;
    const valid = () => owner.id === id && owners.get(el) === owner && el.getAttribute('aria-label') === owner.label &&
      window.__luminaPane(id)?.contains(el) && visible(el);
    if (!window.__luminaPane(id)) return done(false, 'no-chat');
    if (!valid()) return done(false, 'no-chat');
    unsending = true;
    let ok = false, reason = 'not-found';
    try {
      const row = el.closest('[role="row"]') || el;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const shown = b => b.getClientRects().length && !b.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"]') && getComputedStyle(b).visibility === 'visible';
      const label = b => (b.getAttribute('aria-label') || b.innerText || '').trim();
      const pick = (root, selector, rx) => [...root.querySelectorAll(selector)].filter(b => shown(b) && rx.test(label(b)));
      const poll = async (find) => {
        for (let i = 0; i < 12; i++) {
          if (!valid()) return null;
          const found = find();
          if (found.length === 1) return found[0];
          await wait(150);
        }
        return null;
      };
      row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      const more = await poll(() => pick(row, 'button,[role="button"]', /^(thêm|more)/i));
      if (!more) return;
      const before = new Set(document.querySelectorAll('[role="menuitem"],[role="menu"] [role="button"]'));
      more.click();
      const item = await poll(() => pick(document, '[role="menuitem"],[role="menu"] [role="button"]', /^(gỡ|xóa|remove|unsend|thu hồi)/i).filter(b => !before.has(b)));
      if (!item) return;
      item.click();
      let dialog = null;
      for (let i = 0; i < 12 && !dialog; i++) {
        await wait(150);
        dialog = [...document.querySelectorAll('[role="dialog"]')].filter(shown).pop() || null;
      }
      if (!dialog) return;
      const choices = pick(dialog, 'input[type="radio"],[role="radio"],label', /(thu hồi|unsend).*(mọi người|everyone)/i);
      if (choices.length > 1) return;
      if (choices.length === 1) choices[0].click();
      else if (pick(dialog, 'input[type="radio"],[role="radio"]', /./).length) return;
      await wait(200);
      const confirms = pick(dialog, 'button,[role="button"]', /^(gỡ|xóa|thu hồi|remove|unsend)/i);
      if (confirms.length !== 1) return;
      confirms[0].click();
      reason = 'failed';
      for (let i = 0; i < 20; i++) {
        await wait(150);
        if (!el.isConnected || !visible(el) || el.getAttribute('aria-label') !== owner.label) { ok = true; reason = ''; return; }
      }
    } finally { unsending = false; done(ok, reason); }
  };
  window.__luminaScan = () => { void scan(); };
  // Chats older than a week show a date instead of "3 ngày": "20 thg 12", "20/12", "20/12/2025" or a weekday. Returns seconds ago, or null.
  const WEEKDAYS = { 'chủ nhật': 0, cn: 0, 'thứ hai': 1, t2: 1, 'thứ ba': 2, t3: 2, 'thứ tư': 3, t4: 3, 'thứ năm': 4, t5: 4, 'thứ sáu': 5, t6: 5, 'thứ bảy': 6, t7: 6 };
  function ageOfDateLabel(raw) {
    const text = raw.replace(/^[·•\s]+|[·•\s]+$/g, '').toLowerCase();
    const now = new Date();
    const since = (d) => Math.max(0, Math.round((now.getTime() - d.getTime()) / 1000));
    let m = text.match(/^(\d{1,2})\s*(?:thg|th|tháng)\s*(\d{1,2})(?:\s*,?\s*(\d{4}))?$/) || text.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
    if (m) {
      const day = +m[1], month = +m[2];
      if (day < 1 || day > 31 || month < 1 || month > 12) return null;
      let year = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : now.getFullYear();
      let d = new Date(year, month - 1, day, 12, 0, 0);
      if (!m[3] && d.getTime() > now.getTime()) d = new Date(year - 1, month - 1, day, 12, 0, 0);
      return since(d);
    }
    if (text in WEEKDAYS) {
      const d = new Date(now); d.setHours(12, 0, 0, 0);
      let back = (d.getDay() - WEEKDAYS[text] + 7) % 7;
      if (back === 0) back = 7;
      d.setDate(d.getDate() - back);
      return since(d);
    }
    return null;
  }
  // Only provider controls and status labels count. Message text and previews
  // are user-controlled and cannot establish friendship or first contact.
  function firstRequest(link, pane) {
    const labels = [link.getAttribute('aria-label') || ''];
    for (const root of [link, pane]) {
      if (!root) continue;
      for (const el of root.querySelectorAll('[aria-label],[role="status"],[role="button"],button')) {
        if (!visible(el) || el.closest('[data-scope="messages_table"],[contenteditable="true"]')) continue;
        labels.push(el.getAttribute('aria-label') || '');
        if (el.matches('[role="status"],[role="button"],button')) labels.push(el.innerText);
      }
    }
    const tags = labels.map(t => clip(t, 200));
    if (tags.some(t => /^(friends|bạn bè|unfriend|hủy kết bạn|you are friends on facebook|các bạn là bạn bè trên facebook)[.!]?$/i.test(t))) return false;
    const outside = tags.some(t => /^(add friend|thêm bạn bè|kết bạn|not friends|chưa kết bạn|(?:các bạn|bạn và .+) (?:không|chưa) (?:phải )?là bạn bè trên facebook|you (?:and .+ )?(?:are not|aren’t|aren't) friends on facebook)[.!]?$/i.test(t));
    const first = tags.some(t => /^(new message request|tin nhắn đang chờ mới|lời mời nhắn tin mới|tin nhắn đầu tiên từ .+|first message from .+)(?:[,:] .+)?$/i.test(t));
    return outside && first;
  }
  // Conversations known to be groups (several people spoke in them); the app keeps the flag once it has seen it.
  const groupIds = new Set();
  // A group row shows several small portraits left of its title; a private chat shows one. Seen-receipt avatars sit right of the text and are ignored.
  function stackedPortraits(link) {
    const title = link.querySelector('span[dir="auto"]');
    if (!title) return false;
    const edge = title.getBoundingClientRect().left + 2, sources = new Set();
    for (const picture of link.querySelectorAll('img:not([alt]),img[alt=""],svg image')) {
      const box = picture.getBoundingClientRect();
      if (box.width < 20 || box.width > 64 || box.right > edge) continue;
      const source = picture.currentSrc || picture.getAttribute('src') || picture.getAttribute('xlink:href') || picture.getAttribute('href') || '';
      if (source) sources.add(source);
    }
    return sources.size >= 2;
  }
  // The preview of a group names who wrote it ("Bình: ok"); it counts only when that name is one of the people in the default title ("An, Bình và Chi").
  function namedSpeaker(title, preview) {
    const speaker = /^([^:]{1,40}): /.exec(preview)?.[1].trim().toLowerCase();
    if (!speaker || /^(bạn|you)$/.test(speaker)) return false;
    const people = title.split(/,\s*|\s+(?:và|and)\s+/).map(person => person.trim().toLowerCase()).filter(Boolean);
    return people.length > 1 && people.includes(speaker);
  }
  async function scan() {
    if (busy) { rescan = true; return; }
    busy = true;
    try {
      const id = routeId(), seen = new Set(), rows = [], links = new Map();
      for (const a of document.querySelectorAll(SEL)) {
        const m = (a.getAttribute('href') || '').match(/\/messages\/(?:requests\/)?(?:e2ee\/)?t\/([^/?#]+)/);
        if (!m || seen.has(m[1])) continue;
        const lines = a.innerText.split('\n').map((l) => l.trim()).filter((l) => l && !/^(Đang hoạt động|Active now|Hoạt động .+ trước)$/i.test(l));
        if (!lines.length) continue;
        seen.add(m[1]);
        links.set(m[1], a);
        // Row text is: name, preview, "· time", plus noise such as "Trả lời?" and the unread prefix.
        let age = 0, unread = false, hasTime = false;
        const parts = [];
        for (const line of lines.slice(1)) {
          if (/^[·•\s]+$/.test(line) || /^(Trả lời|Trao đổi thêm|Reply|Chat)\?$/i.test(line)) continue;
          if (/^[·•\s]*(vừa xong|vừa mới|just now|now)$/i.test(line)) { hasTime = true; continue; }
          const t = line.replace(/^[·•\s]+|[·•\s]+$/g, '').match(/^(\d+)\s*(giây|phút|giờ|ngày|tuần|tháng|năm|s|m|h|d|w|y)$/i);
          if (t) { age = Number(t[1]) * units[t[2].toLowerCase()]; hasTime = true; continue; }
          const since = ageOfDateLabel(line);
          if (since !== null) { age = since; hasTime = true; continue; }
          if (/^Tin nhắn chưa đọc:?/i.test(line)) unread = true;
          const text = line.replace(/^Tin nhắn chưa đọc:?\s*/i, '').replace(/^[·•\s]+|[·•\s]+$/g, '');
          if (text) parts.push(text);
        }
        const rest = parts.join(' ');
        const name = clip(lines[0], 80), preview = clip(rest, 160);
        rows.push({ id: m[1], name, preview, age, hasTime, unread, img: imgUrl(a), group: groupIds.has(m[1]) || stackedPortraits(a) || namedSpeaker(name, preview) });
        if (rows.length >= 40) break;
      }
      listed = rows;
      if (!rows.length) {
        // Trang đã đăng nhập nhưng đang ở chỗ khác (bảng tin, video…) do chuyển trang trong Facebook không nạp lại script, hoặc kẹt ở trang một thread (kể cả E2EE) không có hàng hội thoại: quay về hộp thư, mỗi lần cách nhau 15 giây.
        if (/(^|\.)facebook\.com$/.test(location.hostname) && /(^|;\s*)c_user=/.test(document.cookie)
            && (!/^\/(messages|login|checkpoint|two_step_verification|recover|device-based|privacy|policies|help)/.test(location.pathname)
                || /^\/messages\/(?:e2ee\/|requests\/)*t\//.test(location.pathname))) {
          try {
            const lastBack = Number(sessionStorage.getItem('__luminaToMessages') || 0);
            if (Date.now() - lastBack > 15000) { sessionStorage.setItem('__luminaToMessages', String(Date.now())); location.replace('https://www.facebook.com/messages/'); return; }
          } catch { /* storage unavailable */ }
        }
        // Không đọc được hàng hội thoại nào (chưa đăng nhập, bị Facebook chặn hoặc giao diện đổi): báo về để app ghi log, tối đa mỗi 60 giây.
        if (Date.now() - (window.__luminaEmptyAt || 0) > 60000) {
          window.__luminaEmptyAt = Date.now();
          void window.__luminaBridge('empty', NONCE, JSON.stringify({ path: location.pathname.slice(0, 40), title: document.title.slice(0, 40), hidden: document.hidden, w: innerWidth, links: document.querySelectorAll('a[href*="/messages/"]').length, rows: document.querySelectorAll(SEL).length, dialog: clip(document.querySelector('[role="dialog"]')?.innerText, 60), main: clip(document.querySelector('[role="main"]')?.innerText, 60) }));
        }
        return;
      }
      const selfUrl = imgUrl(document.querySelector('[role="banner"] svg[role="img"]'));
      const pending = new Map();
      // Fetch list portraits independently of chat navigation and unread status.
      // A slow CDN must not delay the message snapshot.
      function portrait(key, url) {
        if (!url || sentAvatar.get(key) === url) return '';
        if (cache.has(url)) {
          pending.set(key, url);
          return cache.get(url);
        }
        if (loadingAvatars.size < 4 && !loadingAvatars.has(url) && !(retryAvatar.get(url) > Date.now())) {
          loadingAvatars.add(url);
          avatar(url).then(data => {
            loadingAvatars.delete(url);
            if (!data) retryAvatar.set(url, Date.now() + 60000);
            else retryAvatar.delete(url);
            soon();
          });
        }
        return '';
      }
      const selfAvatar = portrait('self', selfUrl);
      for (const r of rows) {
        const pane = r.id === id && (!ambiguous(rows, r) || settled(id)) ? activePane(r) : null;
        r.firstRequest = firstRequest(links.get(r.id), pane);
        if (pane) {
          const profiles = new Set();
          for (const a of pane.querySelectorAll('header a[href], h1 a[href], h2 a[href], h3 a[href], [role="banner"] a[href], [role="heading"] a[href], a[href]:has([role="heading"]), a[href]:has(h2)')) {
            if (!visible(a) || a.closest('[data-scope="messages_table"]') || clip(a.innerText || a.getAttribute('aria-label'), 80) !== r.name) continue;
            let link;
            try { link = new URL(a.getAttribute('href'), location.href); } catch { continue; }
            if (!['https://www.facebook.com', 'https://facebook.com', 'https://m.facebook.com'].includes(link.origin)) continue;
            const slug = link.pathname === '/profile.php' ? link.searchParams.get('id')?.match(/^[0-9]+$/)?.[0] : link.pathname.match(/^[/]([a-zA-Z0-9.]+)[/]?$/)?.[1];
            if (slug) profiles.add(slug);
          }
          if (profiles.size === 1) r.profile = [...profiles][0];
          const head = pane.querySelector('header,[role="banner"],[role="toolbar"]');
          const total = head && visible(head) && !head.closest('[data-scope="messages_table"]') ? /(\d{1,4})\s*(?:thành viên|members?)\b/i.exec(head.innerText) : null;
          if (total) r.members = Number(total[1]);
        }
        const url = r.img;
        delete r.img;
        r.avatar = portrait(r.id, url);
        if ((!url || retryAvatar.has(url)) && pane) {
          const header = pane.querySelector('header,[role="banner"],[role="toolbar"]');
          if (header && visible(header) && !header.closest('[data-scope="messages_table"]')) {
            r.avatar = portrait(r.id, imgUrl(header.querySelector('svg[role="img"]')));
          }
        }
      }
      const opened = await chat(rows, id);
      // Temporary diagnostics: a thread is open but no message was read from it; report at most every 30 seconds.
      if (id && !(opened?.messages || []).length && Date.now() - (window.__luminaChatDiagAt || 0) > 30000) {
        window.__luminaChatDiagAt = Date.now();
        void window.__luminaBridge('chatdiag', NONCE, JSON.stringify({ path: location.pathname.slice(0, 40), rows: (opened?.messages || []).length, dialog: clip(document.querySelector('[role="dialog"]')?.innerText, 80), main: clip(document.querySelector('[role="main"]')?.innerText, 80) }));
      }
      // Two different people other than the user writing in one conversation make it a group.
      if (id && new Set((opened?.messages || []).filter(item => !item.self && item.sender).map(item => item.sender)).size >= 2) groupIds.add(id);
      for (const r of rows) if (groupIds.has(r.id)) r.group = true;
      const json = JSON.stringify({ self: { id: selfId(), name: clip(selfName(), 80), avatar: selfAvatar }, threads: rows, chat: opened });
      if (json === last) return;
      last = json;
      window.__luminaChangedAt = Date.now();
      for (const [k, v] of pending) sentAvatar.set(k, v);
      void window.__luminaBridge('threads', NONCE, json);
    } finally { busy = false; if (rescan) { rescan = false; soon(); } }
  }
  // Scan as soon as the page changes (debounced), with a slow timer as a safety net.
  let timer = 0, lastRun = 0;
  const soon = () => { if (timer) return; timer = setTimeout(() => { timer = 0; lastRun = Date.now(); void scan(); }, Math.max(50, 250 - (Date.now() - lastRun))); };
  new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributeFilter: ['aria-hidden', 'aria-label', 'hidden', 'src', 'href'] });
  setInterval(scan, 4000);
  // Chốt an toàn: nếu bản đọc được không đổi trong 10 phút (trang có thể đã ngừng nhận tin mới), nạp lại trang hộp thư; tối đa mỗi 10 phút một lần.
  const startedAt = Date.now();
  setInterval(() => {
    try {
      if (!/(^|\.)facebook\.com$/.test(location.hostname) || !/^\/messages/.test(location.pathname) || !/(^|;\s*)c_user=/.test(document.cookie)) return;
      const quiet = Date.now() - (window.__luminaChangedAt || startedAt);
      const lastReload = Number(sessionStorage.getItem('__luminaReloaded') || 0);
      if (quiet > 600000 && Date.now() - lastReload > 600000) { sessionStorage.setItem('__luminaReloaded', String(Date.now())); location.reload(); }
    } catch { /* storage unavailable */ }
  }, 60000);
  soon();
})();"#;

fn clean_multiline(value: &Value, max: usize) -> String {
    value.as_str().unwrap_or("").chars().filter(|ch| *ch == '\n' || !ch.is_control()).take(max).collect::<String>().trim().to_owned()
}

pub fn valid_thread_id(id: &str) -> bool { !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.')) }

/// The conversation currently open in the window: validated, newest 80 messages at most.
fn image_body(data: &str) -> Option<&str> {
    [AVATAR_PREFIX, "data:image/png;base64,", "data:image/webp;base64,", "data:image/gif;base64,"]
        .iter().find_map(|prefix| data.strip_prefix(*prefix))
}

fn clean_image(value: Option<&Value>) -> String {
    let Some(text) = value.and_then(Value::as_str) else { return String::new() };
    let Some(body) = image_body(text) else { return String::new() };
    if text.len() > MAX_IMAGE_CHARS || body.is_empty() || !body.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=')) { return String::new(); }
    text.to_owned()
}

fn parse_chat(chat: &Value) -> Option<Value> {
    let id = chat.get("id")?.as_str()?;
    if !valid_thread_id(id) { return None; }
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    let messages: Vec<Value> = chat.get("messages")?.as_array()?.iter().take(80).filter_map(|m| {
        let text = clean_multiline(m.get("text").unwrap_or(&Value::Null), 4000);
        let mut image = clean_image(m.get("image"));
        let key = m.get("imageKey").and_then(Value::as_str).filter(|k| !k.is_empty() && k.len() <= 40 && k.bytes().all(|b| b.is_ascii_alphanumeric())).unwrap_or("");
        if !key.is_empty() {
            let scoped = format!("{id}:{key}");
            let key = scoped.as_str();
            if let Ok(mut store) = IMAGE_STORE.lock() {
                if !image.is_empty() { store.retain(|(k, _)| k != key); store.push((key.to_owned(), image.clone())); if store.len() > MAX_STORED_IMAGES { store.remove(0); } }
                else if let Some((_, data)) = store.iter().find(|(k, _)| k == key) { image = data.clone(); }
            }
        }
        if text.is_empty() && image.is_empty() { return None; }
        let at = m.get("at").and_then(Value::as_u64).unwrap_or(now).min(now + 86_400_000);
        let icons: String = m["reactionIcons"].as_str().unwrap_or_default().chars()
            .filter(|ch| "👍❤️😂😆😮😢😡".contains(*ch)).take(10).collect();
        Some(json!({ "senderId": m["senderId"].as_str().filter(|s| valid_thread_id(s) && s.bytes().all(|b| b.is_ascii_digit())), "reactionIcons": icons, "reactionToken": m["reactionToken"].as_str().filter(|t| valid_thread_id(t)), "replyToken": m["replyToken"].as_str().filter(|t| valid_thread_id(t)), "sender": clean_text(m.get("sender").unwrap_or(&Value::Null), 80), "text": text, "image": image, "at": at, "self": m.get("self").and_then(Value::as_bool).unwrap_or(false) }))
    }).collect();
    Some(json!({ "id": id, "messages": messages }))
}

fn clean_text(value: &Value, max: usize) -> String {
    value.as_str().unwrap_or("").chars().filter(|ch| !ch.is_control()).take(max).collect::<String>().trim().to_owned()
}

/// Accepts only a small base64 JPEG data URL; anything else becomes "no avatar".
fn clean_avatar(value: Option<&Value>) -> String {
    let Some(text) = value.and_then(Value::as_str) else { return String::new() };
    let Some(body) = text.strip_prefix(AVATAR_PREFIX) else { return String::new() };
    if text.len() > MAX_AVATAR_CHARS || body.is_empty() || !body.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=')) { return String::new(); }
    text.to_owned()
}

/// The page sends each avatar only once; keep the ones already known for the same thread.
fn keep_known_avatars(next: &mut Value, previous: &Option<Value>) {
    let Some(prev) = previous else { return };
    if prev["accountId"] != next["accountId"] { return; }
    if next["avatar"] == "" { next["avatar"] = prev["avatar"].clone(); }
    let known: HashMap<_, _> = prev["threads"].as_array().into_iter().flatten()
        .filter_map(|t| Some((t["id"].as_str()?, t["avatar"].as_str().filter(|v| !v.is_empty())?)))
        .collect();
    for row in next["threads"].as_array_mut().into_iter().flatten() {
        if row["avatar"] == "" {
            if let Some(avatar) = row["id"].as_str().and_then(|id| known.get(id)) {
                row["avatar"] = json!(avatar);
            }
        }
    }
}

/// A conversation that was recognised as a group stays one: the page may not show the signals again (portraits scrolled out, chat closed).
fn keep_known_groups(next: &mut Value, previous: &Option<Value>) {
    let Some(prev) = previous else { return };
    if prev["accountId"] != next["accountId"] { return; }
    let known: HashMap<_, _> = prev["threads"].as_array().into_iter().flatten()
        .filter(|t| t["group"] == true)
        .filter_map(|t| Some((t["id"].as_str()?, t["members"].clone())))
        .collect();
    for row in next["threads"].as_array_mut().into_iter().flatten() {
        let Some(members) = row["id"].as_str().and_then(|id| known.get(id)) else { continue };
        row["group"] = json!(true);
        if row["members"].is_null() { row["members"] = members.clone(); }
    }
}

pub fn valid_facebook_profile(slug: &str) -> bool {
    !slug.is_empty()
        && slug.len() <= 80
        && slug.split('.').all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric()))
        && !slug.to_ascii_lowercase().ends_with(".php")
        && !matches!(slug.to_ascii_lowercase().as_str(),
            "0" | "groups" | "messages" | "login" | "logout" | "watch" | "help" | "friends"
            | "settings" | "marketplace" | "search" | "pages" | "events" | "reels" | "notifications")
}

#[test]
fn facebook_profile_paths() {
    for valid in ["123456789", "Test.User"] {
        assert!(valid_facebook_profile(valid));
    }
    for invalid in ["", "..", "/login", "Groups", "logout.php", "a?b", "abc%2F", "https://invalid.test"] {
        assert!(!valid_facebook_profile(invalid));
    }
}

/// Validates the payload coming from the page; anything malformed is dropped.
fn parse_personal_snapshot(raw: &str) -> Option<Value> {
    let Ok(Value::Object(root)) = serde_json::from_str::<Value>(raw) else { return None };
    let Some(Value::Array(items)) = root.get("threads") else { return None };
    let threads: Vec<Value> = items.iter().take(MAX_PERSONAL_THREADS).filter_map(|item| {
        let id = item.get("id")?.as_str()?;
        if !valid_thread_id(id) { return None; }
        let name = clean_text(item.get("name")?, 80);
        if name.is_empty() { return None; }
        let age = item.get("age").and_then(Value::as_u64).unwrap_or(0).min(10 * 31_536_000);
        Some(json!({ "id": id, "name": name, "profile": item["profile"].as_str().filter(|s| valid_facebook_profile(s)), "preview": clean_text(item.get("preview").unwrap_or(&Value::Null), 160), "ageSeconds": age, "hasTime": item.get("hasTime").and_then(Value::as_bool).unwrap_or(true), "unread": item.get("unread").and_then(Value::as_bool).unwrap_or(false), "firstRequest": item["firstRequest"] == true, "group": item["group"] == true, "members": item["members"].as_u64().filter(|count| (2..=1000).contains(count)), "avatar": clean_avatar(item.get("avatar")) }))
    }).collect();
    let me = root.get("self");
    Some(json!({ "accountId": me.and_then(|m| m.get("id")).and_then(Value::as_str).filter(|u| !u.is_empty() && u.len() <= 30 && u.bytes().all(|b| b.is_ascii_digit())).unwrap_or(""), "name": clean_text(me.and_then(|m| m.get("name")).unwrap_or(&Value::Null), 80), "avatar": clean_avatar(me.and_then(|m| m.get("avatar"))), "threads": threads, "chat": root.get("chat").and_then(parse_chat) }))
}

static AVATAR_DB: Mutex<BTreeMap<String, HashMap<String, String>>> = Mutex::new(BTreeMap::new());

/// Profile pictures survive restarts: the ones the page just sent are saved to the database, the ones it did not send are filled in from it.
fn sync_avatars(app: &AppHandle, snapshot: &mut Value) {
    let user = snapshot["accountId"].as_str().unwrap_or("").to_owned();
    if user.is_empty() { return; }
    let name = snapshot["name"].as_str().unwrap_or("").to_owned();
    let Ok(mut guard) = AVATAR_DB.lock() else { return };
    let known = guard.entry(user.clone()).or_insert_with(|| crate::storage::chat::saved_profile_images(app, &user));
    let mut fresh: Vec<(String, String)> = Vec::new();
    let mut apply = |subject: &str, slot: &mut Value| match slot.as_str().filter(|a| !a.is_empty()) {
        Some(avatar) => if known.get(subject).map(String::as_str) != Some(avatar) { known.insert(subject.to_owned(), avatar.to_owned()); fresh.push((subject.to_owned(), avatar.to_owned())); },
        None => if let Some(saved) = known.get(subject) { *slot = json!(saved); },
    };
    apply("self", &mut snapshot["avatar"]);
    if let Some(list) = snapshot["threads"].as_array_mut() { for t in list { if let Some(id) = t["id"].as_str().map(str::to_owned) { apply(&id, &mut t["avatar"]); } } }
    if !fresh.is_empty() { crate::storage::chat::save_profile_images(app, &user, &name, &fresh); }
}

const CHANNEL: &str = "messenger";
const PERSONAL_URL: &str = "https://www.facebook.com/messages/";
// Trang xác minh 2 bước/captcha của Facebook nhúng khung từ các miền Meta và reCAPTCHA; chặn thì trang trống.
const PERSONAL_HOSTS: &[&str] = &["facebook.com", "messenger.com", "meta.com", "fbsbx.com", "fbcdn.net", "facebook.net", "recaptcha.net", "google.com", "gstatic.com"];
const PERSONAL_FLAG: &str = "messenger-personal.flag";
const NO_PERSONAL_PAGE: &str = "Hãy mở Messenger cá nhân trước.";

/// Temporary: stores the page's structure report about missing photos next to the app data so it can be inspected.
fn write_diag(app: &AppHandle, raw: &str) {
    let Ok(root) = serde_json::from_str::<Value>(raw) else { return };
    let diag = &root["chat"]["diag"];
    if !diag.is_object() { return; }
    let text = diag.to_string();
    if text.len() > 8_000 { return; }
    if let Some(path) = app.path().app_data_dir().ok().map(|dir| dir.join("messenger-personal-debug.json")) {
        if let Some(dir) = path.parent() { let _ = std::fs::create_dir_all(dir); }
        if std::fs::read_to_string(&path).ok().as_deref() != Some(text.as_str()) { let _ = std::fs::write(path, text); }
    }
}

/// Temporary diagnostics: stores the raw "empty" page report per account next to the app data so it can be inspected.
fn write_empty_diag(app: &AppHandle, prefix: &str, slot: &str, raw: &str) {
    if slot.is_empty() || !slot.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') || raw.chars().count() > 4_000 { return; }
    let report = serde_json::from_str::<Value>(raw).unwrap_or_else(|_| json!(raw));
    if let Some(path) = app.path().app_data_dir().ok().map(|dir| dir.join(format!("messenger-{prefix}-{slot}.json"))) {
        let same = std::fs::read_to_string(&path).ok().and_then(|old| serde_json::from_str::<Value>(&old).ok()).is_some_and(|old| old["report"] == report);
        if same { return; }
        let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        if let Some(dir) = path.parent() { let _ = std::fs::create_dir_all(dir); }
        let _ = std::fs::write(path, json!({ "at": at, "report": report }).to_string());
    }
}

fn personal_flag(app: &AppHandle) -> Option<PathBuf> { app.path().app_data_dir().ok().map(|dir| dir.join(PERSONAL_FLAG)) }

/// Browser of one account, opened visible for the login and kept headless afterwards.
/// `login_pending` on the slot is set when the user opens browser to sign in; browser goes to the background as soon as the chat list shows up.
fn launch_personal(app: &AppHandle, slot: &str, mode: Mode) -> Result<(), String> {
    let launch = Launch { channel: CHANNEL, slot, url: PERSONAL_URL, hosts: PERSONAL_HOSTS, script: PERSONAL_SCRIPT, mode };
    web_profile::ensure(app, &launch, personal_handler(app, slot))?;
    // The account may have been removed while browser was starting.
    if SLOTS.get(slot).is_none() {
        web_profile::stop(CHANNEL, slot);
        return Err("Tài khoản Messenger không còn trong danh sách.".into());
    }
    Ok(())
}

fn personal_handler(app: &AppHandle, slot: &str) -> web_profile::Handler {
    let (app, slot) = (app.clone(), slot.to_owned());
    Arc::new(move |event| match event {
        web_profile::Event::Data { kind, data } if kind.starts_with("group-sync-") => facebook_groups::report(&app, &slot, &kind, &data),
        web_profile::Event::Data { kind, data } if kind == "personal-post-result" => personal_post::report(&app, &slot, &data),
        web_profile::Event::Data { kind, data } if kind == "personal-composer-diagnostic" => {
            if let Ok(result) = serde_json::from_str::<Value>(&data) {
                let _ = tauri::Emitter::emit(&app, "facebook-composer-diagnostic", json!({ "slot": slot, "result": result }));
            }
        },
        web_profile::Event::Data { kind, data: _ } if kind == "facebook-window-error" => {
            report_personal_error(&app, &slot, "Không mở được cửa sổ Facebook. Hãy thử lại.");
        }
        web_profile::Event::Data { kind, data } => handle_page_report(&app, &slot, &kind, &data),
        web_profile::Event::Closed { lived } => { facebook_groups::stopped(&app, &slot); resume_in_background(&app, &slot, lived); },
    })
}

fn report_personal_error(app: &AppHandle, slot: &str, message: &str) {
    let _ = tauri::Emitter::emit(app, "messenger-personal-error", json!({ "slot": slot, "message": message }));
}

/// Moves a signed-in account's browser to the background (headless) without blocking the thread that reads its page reports.
fn run_in_background(app: &AppHandle, slot: &str) {
    let (app, slot) = (app.clone(), slot.to_owned());
    std::thread::spawn(move || {
        if let Err(message) = launch_personal(&app, &slot, Mode::Headless) { report_personal_error(&app, &slot, &message); }
    });
}

/// The user closed the visible browser (or it crashed) while the account is signed in: keep reading it in the background.
fn resume_in_background(app: &AppHandle, slot: &str, lived: Duration) {
    let signed_in = SLOTS.snapshot(slot).as_ref().is_some_and(personal_connected);
    if signed_in && lived >= Duration::from_secs(5) { run_in_background(app, slot); }
}

/// What the page reported. Everything in it came from the page, so it is validated before it is used.
fn handle_page_report(app: &AppHandle, slot: &str, kind: &str, raw: &str) {
    match kind {
        "reaction" => {
            let Ok(result) = serde_json::from_str::<Value>(raw) else { return };
            let (Some(request), Some(ok)) = (result["request"].as_str().filter(|request| valid_thread_id(request)), result["ok"].as_bool()) else { return };
            let _ = tauri::Emitter::emit(app, "messenger-reaction", json!({ "request": request, "ok": ok }));
        }
        "unsend" => {
            let Ok(result) = serde_json::from_str::<Value>(raw) else { return };
            let (Some(request), Some(ok)) = (result["request"].as_str().filter(|request| valid_thread_id(request)), result["ok"].as_bool()) else { return };
            let reason = result["reason"].as_str().filter(|reason| matches!(*reason, "not-found" | "failed" | "busy" | "no-chat")).unwrap_or_default();
            let _ = tauri::Emitter::emit(app, "messenger-unsend", json!({ "request": request, "ok": ok, "reason": reason }));
        }
        "pin" => {
            let Ok(result) = serde_json::from_str::<Value>(raw) else { return };
            let Some(ok) = result["ok"].as_bool() else { return };
            let reason = result["reason"].as_str().filter(|reason| matches!(*reason, "no-dialog" | "rejected")).unwrap_or_default();
            let _ = tauri::Emitter::emit(app, "messenger-pin", json!({ "slot": slot, "ok": ok, "reason": reason }));
        }
        "file" => {
            let Ok(result) = serde_json::from_str::<Value>(raw) else { return };
            let Some(request) = result["request"].as_str().filter(|request| valid_thread_id(request)).map(str::to_owned) else { return };
            let url = result["url"].as_str().filter(|url| url.len() <= 4096).unwrap_or_default().to_owned();
            let name = take_file_name(&request);
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let outcome = if url.is_empty() { Err("Không tìm thấy liên kết tải của tệp này trên trang Messenger.".to_owned()) } else { fetch_file(&url, &name).await };
                let payload = match outcome {
                    Ok(path) => json!({ "request": request, "ok": true, "path": path.to_string_lossy() }),
                    Err(error) => json!({ "request": request, "ok": false, "error": error }),
                };
                let _ = tauri::Emitter::emit(&app, "messenger-file", payload);
            });
        }
        "threads" => apply_snapshot(app, slot, raw),
        "chatdiag" => write_empty_diag(app, "chatdiag", slot, raw),
        "empty" => {
            eprintln!("[messenger] {slot}: không đọc được danh sách hội thoại từ trang Messenger ({raw}) nên không có gì để cập nhật");
            write_empty_diag(app, "empty", slot, raw);
            // Trang đang ở màn đăng nhập hoặc xác minh: phiên Facebook đã hết hạn hoặc bị yêu cầu xác minh lại, báo cho người dùng thay vì im lặng.
            let path = serde_json::from_str::<Value>(raw).ok().and_then(|v| v["path"].as_str().map(str::to_owned)).unwrap_or_default();
            if ["/login", "/checkpoint", "/two_step_verification", "/recover", "/device-based"].iter().any(|p| path.starts_with(p)) {
                // Mark only this account as signed out (keeping its name and picture) and name it in the message; report once until it signs in again.
                let first = SLOTS.get(slot).is_some_and(|state| state.snapshot.lock().is_ok_and(|mut guard| match guard.as_mut().and_then(Value::as_object_mut) {
                    Some(snapshot) if snapshot.get("expired") != Some(&Value::Bool(true)) => { snapshot.insert("expired".to_owned(), Value::Bool(true)); true }
                    _ => false,
                }));
                if first {
                    let name = personal_snapshot(slot)["name"].as_str().filter(|name| !name.is_empty()).map(|name| format!("tài khoản “{name}”")).unwrap_or_else(|| "tài khoản này".to_owned());
                    report_personal_error(app, slot, &format!("Phiên Facebook của {name} đã hết hạn hoặc cần xác minh. Hãy bấm “Đăng nhập bằng Trình duyệt Lumina” ở tài khoản đó."));
                }
            }
        }
        _ => {}
    }
}

fn apply_snapshot(app: &AppHandle, slot: &str, raw: &str) {
    let Some(state) = SLOTS.get(slot) else { return };
    let mut next = parse_personal_snapshot(raw);
    let account = next.as_ref().and_then(|v| v["accountId"].as_str()).filter(|id| !id.is_empty()).map(str::to_owned);
    // Checked before taking this slot's lock: slots never hold two snapshot locks at once.
    if account.as_deref().is_some_and(|id| account_owner(slot, id).is_some()) {
        reject_duplicate(app, slot);
        return;
    }
    let Ok(mut guard) = state.snapshot.lock() else { return };
    write_diag(app, raw);
    let legacy = slot == DEFAULT_SLOT;
    if let Some(value) = next.as_mut() {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
        track_self_updates(&guard, value, now);
        let chat = &value["chat"];
        let thread = value["threads"].as_array().and_then(|list| list.iter().find(|t| t["id"] == chat["id"]));
        if let Some(thread) = thread {
            let owner = value["accountId"].as_str().filter(|u| !u.is_empty());
            if let Some(owner) = owner { mark_replied_chat(app, owner, legacy, chat); }
            let account = owner.map(|u| (u, value["name"].as_str().unwrap_or_default()));
            record_chat(app, chat, account, thread["name"].as_str(), legacy);
        } else {
            value["chat"] = Value::Null;
        }
    }
    if let Some(value) = next.as_mut() { keep_known_avatars(value, &guard); keep_known_groups(value, &guard); sync_avatars(app, value); annotate_replied(app, legacy, value); publish_changes(slot, &guard, value); notify_new_messages(app, &guard, value); }
    let was_connected = guard.as_ref().is_some_and(personal_connected);
    let signed_in = next.as_ref().is_some_and(personal_connected);
    *guard = next;
    drop(guard);
    CHAT_CHANGED.notify_one();
    if signed_in && !was_connected { web_profile::mark_signed_in(app, CHANNEL, slot); }
    // Signed in: the visible browser is no longer needed, the app reads the same profile in the background.
    if signed_in && state.login_pending.swap(false, Ordering::SeqCst) { run_in_background(app, slot); }
    let _ = tauri::Emitter::emit(app, PERSONAL_EVENT, json!({ "slot": slot }));
}

/// A second slot reported an account another slot already holds: tell the UI and drop the newer slot with its browser profile.
fn reject_duplicate(app: &AppHandle, slot: &str) {
    report_personal_error(app, slot, DUPLICATE_ACCOUNT);
    let (app, slot) = (app.clone(), slot.to_owned());
    tauri::async_runtime::spawn(async move { let _ = remove_personal_slot(&app, &slot, true).await; });
}

/// Opens the account's own the Lumina browser on facebook.com/messages; the logged-out page shows Facebook's own login, so the user signs in to their personal account themselves.
/// The app never reads cookies or tokens; browser keeps them in the account's own profile folder.
/// Without `slot` a new account (own profile) is added, or the first slot still waiting for a login is shown again. With the slot of a signed-in account its visible browser is brought back.
/// Returns the slot id.
#[tauri::command]
pub async fn open_messenger_personal(app: tauri::AppHandle, slot: Option<String>) -> Result<String, String> {
    let slot = match slot.filter(|s| !s.is_empty()) {
        Some(s) => {
            let known = SLOTS.ids();
            if !valid_slot(&s) || !known.contains(&s) { return Err("Tài khoản Messenger không còn trong danh sách.".into()); }
            s
        }
        None => match SLOTS.accounts().into_iter().find(|(slot, account)| account.is_empty() && !web_profile::was_signed_in(&app, CHANNEL, slot)) {
            Some((pending, _)) => pending,
            None => {
                let mut random = [0u8; 16];
                getrandom::fill(&mut random).map_err(|_| "Không tạo được mã an toàn.".to_owned())?;
                random.iter().map(|b| format!("{b:02x}")).collect()
            }
        },
    };
    let created = SLOTS.get(&slot).is_none();
    let state = SLOTS.register(&app, &slot)?;
    let connected = state.snapshot.lock().map_err(|_| "Không đọc được phiên Messenger.")?.as_ref().is_some_and(personal_connected);
    state.login_pending.store(!connected, Ordering::SeqCst);
    let (opener, target) = (app.clone(), slot.clone());
    let opened = tauri::async_runtime::spawn_blocking(move || {
        launch_personal(&opener, &target, Mode::Headed)?;
        web_profile::focus(CHANNEL, &target)
    }).await.map_err(|_| "Không mở được Trình duyệt Lumina.".to_owned()).and_then(|result| result);
    if let Err(message) = opened {
        state.login_pending.store(false, Ordering::SeqCst);
        if created {
            unregister_slot(&app, &slot, true);
            let _ = web_profile::remove_profile(&app, CHANNEL, &slot, "Không xóa được hồ sơ Trình duyệt Lumina.");
        }
        return Err(message);
    }
    Ok(slot)
}

#[tauri::command]
pub async fn messenger_personal_post_login(app: AppHandle, slot: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = SLOTS.get(&slot).ok_or("Tài khoản Messenger không còn trong danh sách.")?;
        let connected = state.snapshot.lock().map_err(|_| "Không đọc được phiên Messenger.")?
            .as_ref().is_some_and(personal_connected);
        if !connected { return Err("Hãy kết nối tài khoản Facebook trước.".into()); }
        personal_post::login(&app, &slot)
    }).await.map_err(|_| "Không mở được Chrome Playwright.".to_owned())?
}

#[tauri::command]
pub async fn messenger_personal_post_ack(app: AppHandle, slot: String, message: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = SLOTS.get(&slot).ok_or("Tài khoản Messenger không còn trong danh sách.")?;
        let owner = {
            let snapshot = state.snapshot.lock().map_err(|_| "Không đọc được phiên Messenger.")?;
            let snapshot = snapshot.as_ref().filter(|value| personal_connected(value)).ok_or("Hãy đăng nhập lại Facebook.")?;
            snapshot["accountId"].as_str().filter(|id| !id.is_empty() && *id != "0").ok_or("Chưa xác minh tài khoản Facebook.")?.to_owned()
        };
        personal_post::acknowledge(&app, &slot, &owner, &message)
    }).await.map_err(|_| "Không xác nhận được lượt đăng.".to_owned())?
}

#[tauri::command]
pub async fn messenger_diagnose_personal(slot: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = SLOTS.get(&slot).ok_or("Tài khoản Messenger không còn trong danh sách.")?;
        let owner = {
            let snapshot = state.snapshot.lock().map_err(|_| "Không đọc được phiên Messenger.")?;
            let snapshot = snapshot.as_ref().filter(|value| personal_connected(value)).ok_or("Hãy đăng nhập lại Facebook.")?;
            snapshot["accountId"].as_str().filter(|id| !id.is_empty() && *id != "0").ok_or("Chưa xác minh tài khoản Facebook.")?.to_owned()
        };
        if !web_profile::is_running(CHANNEL, &slot) { return Err("Hãy đăng nhập lại Facebook.".into()); }
        let mut bytes = [0u8; 16];
        getrandom::fill(&mut bytes).map_err(|_| "Không tạo được mã kiểm tra.")?;
        let nonce: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
        web_profile::diagnose_facebook(CHANNEL, &slot, &owner, &nonce)
    }).await.map_err(|_| "Không thể kiểm tra Facebook.".to_owned())?
}

#[tauri::command]
pub async fn messenger_publish_personal(app: AppHandle, slot: String, message: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
    let state = SLOTS.get(&slot).ok_or("Tài khoản Messenger không còn trong danh sách.")?;
    let owner = {
        let snapshot = state.snapshot.lock().map_err(|_| "Không đọc được phiên Messenger.")?;
        let snapshot = snapshot.as_ref().filter(|value| personal_connected(value)).ok_or("Hãy đăng nhập lại Facebook.")?;
        snapshot["accountId"].as_str().filter(|id| !id.is_empty() && *id != "0").ok_or("Chưa xác minh tài khoản Facebook.")?.to_owned()
    };
    if !web_profile::is_running(CHANNEL, &slot) { return Err("Hãy đăng nhập lại Facebook.".into()); }
    personal_post::start(&app, &slot, &owner, &message)
    }).await.map_err(|_| "Không thể bắt đầu đăng bài.".to_owned())?
}

#[tauri::command]
pub fn messenger_open_facebook(app: AppHandle, slot: String, destination: String) -> Result<(), String> {
    let state = SLOTS.get(&slot).ok_or("Tài khoản Messenger không còn trong danh sách.")?;
    let connected = state.snapshot.lock().map_err(|_| "Không đọc được phiên Messenger.")?
        .as_ref().is_some_and(personal_connected);
    if !connected || !web_profile::is_running(CHANNEL, &slot) {
        return Err("Hãy đăng nhập lại tài khoản Messenger trước khi mở Facebook.".into());
    }
    if let Some(id) = destination.strip_prefix("group:") {
        let owner = personal_snapshot(&slot)["accountId"].as_str().filter(|id| !id.is_empty() && *id != "0").ok_or("Chưa xác định tài khoản Facebook.")?.to_owned();
        if !facebook_groups::status(&app, &slot, &owner).groups.iter().any(|group| group.id == id) {
            return Err("Nhóm không có trong danh sách đã đồng bộ của tài khoản này.".into());
        }
    }
    web_profile::open_facebook(CHANNEL, &slot, &destination)
}

#[tauri::command]
pub async fn messenger_sync_facebook_groups(app: AppHandle, slot: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
    let state = SLOTS.get(&slot).ok_or("Tài khoản Messenger không còn trong danh sách.")?;
    let connected = state.snapshot.lock().map_err(|_| "Không đọc được phiên Messenger.")?
        .as_ref().is_some_and(personal_connected);
    if !connected || !web_profile::is_running(CHANNEL, &slot) {
        return Err("Hãy đăng nhập lại tài khoản Facebook trước khi đồng bộ nhóm.".into());
    }
    let owner = personal_snapshot(&slot)["accountId"].as_str().filter(|id| !id.is_empty() && *id != "0").ok_or("Chưa xác định tài khoản Facebook.")?.to_owned();
        facebook_groups::start(&app, &slot, &owner)
    }).await.map_err(|_| "Không thể bắt đầu đồng bộ nhóm.".to_owned())?
}

#[tauri::command]
pub async fn messenger_facebook_groups_status(app: AppHandle, slot: String) -> Result<facebook_groups::Status, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if SLOTS.get(&slot).is_none() { return Err("Tài khoản Messenger không còn trong danh sách.".into()); }
        let owner = personal_snapshot(&slot)["accountId"].as_str().filter(|id| !id.is_empty() && *id != "0").ok_or("Chưa xác định tài khoản Facebook.")?.to_owned();
        Ok(facebook_groups::status(&app, &slot, &owner))
    }).await.map_err(|_| "Không đọc được trạng thái đồng bộ nhóm.".to_owned())?
}

/// Called at startup: every account that was signed in before gets its browser back in the background so its list keeps syncing.
/// Accounts from before browser was used kept their login in the app's web view store, which browser cannot read: they stay listed and sign in again.
pub fn restore_personal(app: &AppHandle) {
    let slots = stored_slots(app);
    for slot in &slots { let _ = SLOTS.register(app, slot); }
    // The registry now holds the migrated flag, so the flag file is no longer needed.
    if slots.iter().any(|slot| slot == DEFAULT_SLOT) && SLOTS.save(app).is_ok() {
        if let Some(path) = personal_flag(app) { let _ = std::fs::remove_file(path); }
    }
    let app = app.clone();
    std::thread::spawn(move || {
        for slot in slots.iter().filter(|slot| SLOTS.get(slot).is_some() && web_profile::was_signed_in(&app, CHANNEL, slot)) {
            if let Err(message) = launch_personal(&app, slot, Mode::Headless) { report_personal_error(&app, slot, &message); }
        }
    });
}

// A previous reply rules out first contact. Silence alone proves nothing. One set per Facebook account.
static REPLIED: Mutex<BTreeMap<String, std::collections::HashSet<String>>> = Mutex::new(BTreeMap::new());

fn valid_account_id(id: &str) -> bool { !id.is_empty() && id.len() <= 30 && id.bytes().all(|b| b.is_ascii_digit()) }

/// `legacy` is true for the default slot, which may still hold the file written before accounts were separated.
fn replied_path(app: &AppHandle, account: &str, legacy: bool) -> Option<PathBuf> {
    if !valid_account_id(account) { return None; }
    let dir = app.path().app_data_dir().ok()?;
    let own = dir.join(format!("messenger-personal-replied-{account}.json"));
    Some(if legacy && !own.exists() { dir.join("messenger-personal-replied.json") } else { own })
}

/// Runs `change` on the set of answered conversation ids of one account (loaded on first use) and saves it when it grew.
fn with_replied<R>(app: &AppHandle, account: &str, legacy: bool, change: impl FnOnce(&mut std::collections::HashSet<String>) -> R) -> Option<R> {
    if !valid_account_id(account) { return None; }
    let mut guard = REPLIED.lock().ok()?;
    let set = guard.entry(account.to_owned()).or_insert_with(|| replied_path(app, account, legacy).and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice::<Vec<String>>(&b).ok()).unwrap_or_default().into_iter().collect());
    let before = set.len();
    let out = change(set);
    if set.len() != before {
        if let Some(path) = app.path().app_data_dir().ok().map(|dir| dir.join(format!("messenger-personal-replied-{account}.json"))) {
            if let Some(dir) = path.parent() { let _ = std::fs::create_dir_all(dir); }
            let mut ids: Vec<&String> = set.iter().collect();
            ids.sort();
            if let Ok(bytes) = serde_json::to_vec(&ids) { let _ = std::fs::write(path, bytes); }
        }
    }
    Some(out)
}

/// Previews that start with the user's own action: "Bạn: …", "Bạn đã gửi một ảnh.", "Bạn đã trả lời …".
fn is_own_preview(preview: &str) -> bool {
    let p = preview.trim_start();
    ["Bạn:", "You:", "Bạn đã gửi", "Bạn đã trả lời", "Bạn đã thả cảm xúc", "Bạn đã chuyển tiếp", "You sent", "You replied"].iter().any(|prefix| p.starts_with(prefix))
}

fn mark_replied_chat(app: &AppHandle, account: &str, legacy: bool, chat: &Value) {
    if !chat["messages"].as_array().is_some_and(|l| l.iter().any(|m| m["self"] == true)) { return; }
    if let Some(id) = chat["id"].as_str() { let id = id.to_owned(); with_replied(app, account, legacy, |set| { set.insert(id); }); }
}

/// Adds `replied` to every thread: true when the user answered, false when we read the conversation and found no message of theirs,
/// null while the conversation has not been read yet.
fn annotate_replied(app: &AppHandle, legacy: bool, snapshot: &mut Value) {
    let account = snapshot["accountId"].as_str().unwrap_or_default().to_owned();
    let Some(list) = snapshot["threads"].as_array_mut() else { return };
    with_replied(app, &account, legacy, |set| {
        for t in list.iter_mut() {
            let id = t["id"].as_str().unwrap_or("").to_owned();
            if t["preview"].as_str().is_some_and(is_own_preview) { set.insert(id.clone()); }
            if set.contains(&id) { t["firstRequest"] = json!(false); }
            let read = history_path(app, &account, &id).is_some_and(|p| p.exists()) || (legacy && legacy_history_path(app, &id).is_some_and(|p| p.exists()));
            t["replied"] = if set.contains(&id) { json!(true) } else if read { json!(false) } else { Value::Null };
        }
    });
}

// ---- Local chat history: every conversation the window shows is merged into a file so it survives restarts and scrolling limits.
static HISTORY_LOCK: Mutex<()> = Mutex::new(());
const MAX_HISTORY: usize = 2000;

/// History is kept per Facebook account: two accounts can talk to the same person under the same thread id.
fn history_path(app: &AppHandle, account: &str, id: &str) -> Option<PathBuf> {
    if !valid_thread_id(id) || !valid_account_id(account) { return None; }
    app.path().app_data_dir().ok().map(|dir| dir.join("messenger-personal-history").join(account).join(format!("{id}.json")))
}

/// The flat file written before accounts were separated; only the default slot may read it.
fn legacy_history_path(app: &AppHandle, id: &str) -> Option<PathBuf> {
    if !valid_thread_id(id) { return None; }
    app.path().app_data_dir().ok().map(|dir| dir.join("messenger-personal-history").join(format!("{id}.json")))
}

/// The same attachment can be worded three ways over time (the page's sentence, "[Tệp: name]", "[Tệp: name (size)]"); they count as one message.
fn canon_text(text: &str) -> String {
    if let Some(name) = text.strip_prefix("Có một file đính kèm, tên là ") { return format!("[Tệp: {}]", name.trim()); }
    if text.starts_with("Có một nhãn dán đính kèm") { return "[Nhãn dán]".into(); }
    if let Some(body) = text.strip_prefix("[Tệp: ").and_then(|rest| rest.strip_suffix(")]")) {
        if let Some(at) = body.rfind(" (") { return format!("[Tệp: {}]", &body[..at]); }
    }
    text.to_owned()
}
fn message_key(m: &Value) -> String { format!("{}|{}|{}", m["sender"].as_str().unwrap_or(""), canon_text(m["text"].as_str().unwrap_or("")), m["at"].as_u64().unwrap_or(0) / 60_000) }

/// Photos are not written to disk; only a flag that there was one.
fn stored_form(m: &Value) -> Value {
    json!({ "sender": m["sender"], "text": m["text"], "at": m["at"], "self": m["self"], "hasImage": m["hasImage"].as_bool().unwrap_or_else(|| m["image"].as_str().is_some_and(|i| !i.is_empty())) })
}

/// Adds the incoming messages that are not stored yet. Identical messages in the same minute are counted, not collapsed.
fn merge_messages(existing: Vec<Value>, incoming: &[Value]) -> Vec<Value> {
    // Track unmatched occurrences and the last row for late photo updates.
    let mut index = HashMap::<String, (usize, usize)>::with_capacity(existing.len());
    for (position, message) in existing.iter().enumerate() {
        let entry = index.entry(message_key(message)).or_default();
        entry.0 += 1;
        entry.1 = position;
    }
    let mut out = existing;
    let mut photos = Vec::new();
    for message in incoming {
        let key = message_key(message);
        let (remaining, last) = index.entry(key.clone()).or_default();
        if *remaining == 0 {
            *last = out.len();
            out.push(stored_form(message));
        } else {
            *remaining -= 1;
        }
        if message["image"].as_str().is_some_and(|image| !image.is_empty()) {
            photos.push(key);
        }
    }
    for key in photos {
        let (_, last) = index[&key];
        out[last]["hasImage"] = json!(true);
    }
    out.sort_by_key(|m| m["at"].as_u64().unwrap_or(0));
    if out.len() > MAX_HISTORY { out.drain(..out.len() - MAX_HISTORY); }
    out
}

fn load_history(app: &AppHandle, account: &str, id: &str, legacy: bool) -> Vec<Value> {
    let bytes = history_path(app, account, id).and_then(|p| std::fs::read(p).ok())
        .or_else(|| if legacy { legacy_history_path(app, id).and_then(|p| std::fs::read(p).ok()) } else { None });
    let mut list = bytes.and_then(|b| serde_json::from_slice::<Vec<Value>>(&b).ok()).unwrap_or_default();
    list.retain(|m| !is_corrupt_sender(m["sender"].as_str().unwrap_or("")));
    list
}

/// Senders like "2026, Việt" come from a label-parsing bug (year split off the date); hide them without touching the file.
fn is_corrupt_sender(sender: &str) -> bool {
    let b = sender.as_bytes();
    b.len() >= 6 && b[..4].iter().all(u8::is_ascii_digit) && b[4] == b',' && sender[5..].starts_with(char::is_whitespace)
}

static DB_LAST_WRITE: Mutex<std::collections::BTreeMap<String, std::time::Instant>> = Mutex::new(std::collections::BTreeMap::new());

/// The stored history as database rows; photos come from `incoming` (the history itself never holds picture data).
/// A photo-only message gets the text "[Ảnh]" so that it is a row of its own. Used for saving and for reading back, so both agree on the ids.
fn db_rows(history: &[Value], incoming: &[Value]) -> Vec<(usize, crate::storage::chat::SavedMessage)> {
    use base64::Engine;
    let images: std::collections::HashMap<String, &str> = incoming.iter().filter_map(|m| Some((message_key(m), m["image"].as_str().filter(|i| !i.is_empty())?))).collect();
    history.iter().enumerate().filter_map(|(index, m)| {
        let image = images.get(&message_key(m)).and_then(|data| image_body(data)).and_then(|b64| base64::engine::general_purpose::STANDARD.decode(b64).ok());
        let has_image = image.is_some() || m["hasImage"] == true;
        let text = m["text"].as_str().map(str::trim).unwrap_or("");
        if text.is_empty() && !has_image { return None; }
        Some((index, crate::storage::chat::SavedMessage { remote_id: None, sender: m["sender"].as_str()?.to_owned(), text: if text.is_empty() { "[Ảnh]".to_owned() } else { text.to_owned() }, at_ms: m["at"].as_u64()? as i64, own: m["self"] == true, image }))
    }).collect()
}

/// Only write the current scan. Opening a chat must not reimport the JSON archive.
fn record_chat(app: &AppHandle, chat: &Value, account: Option<(&str, &str)>, subject: Option<&str>, legacy: bool) {
    let (Some(id), Some(incoming)) = (chat["id"].as_str(), chat["messages"].as_array()) else { return };
    let Some((user, name)) = account else { return };
    let Some(path) = history_path(app, user, id) else { return };
    let Ok(_guard) = HISTORY_LOCK.lock() else { return };
    let before = load_history(app, user, id, legacy);
    let merged = merge_messages(before.clone(), incoming);
    let changed = merged != before;
    if changed {
        if let Some(dir) = path.parent() { let _ = std::fs::create_dir_all(dir); }
        if let Ok(bytes) = serde_json::to_vec(&merged) { let _ = std::fs::write(path, bytes); }
    }
    let new_photo = incoming.iter().any(|m| m["image"].as_str().is_some_and(|i| !i.is_empty()));
    if !(changed || new_photo) { return; }
    // A photo on screen is resolved on every scan; do not rewrite the whole conversation each time.
    if !changed {
        let key = format!("{user}|{id}");
        let recent = DB_LAST_WRITE.lock().map(|mut map| { let now = std::time::Instant::now(); let recent = map.get(&key).is_some_and(|at| now.duration_since(*at) < Duration::from_secs(30)); if !recent { map.insert(key, now); } recent }).unwrap_or(true);
        if recent { return; }
    }
    let rows: Vec<crate::storage::chat::SavedMessage> = db_rows(incoming, incoming).into_iter().map(|(_, row)| row).collect();
    let _ = crate::storage::chat::save_conversation(app, "messenger", "personal", user, name, id, subject, None, &rows);
}

// Older scans misread the encryption banner as a message from "1970,".
fn encryption_notice(message: &Value) -> bool {
    let sender = message["sender"].as_str().unwrap_or_default();
    let text = message["text"].as_str().unwrap_or_default();
    sender.trim_end_matches(',').parse::<u16>().is_ok()
        && text.contains("Tin nhắn và cuộc gọi mới được bảo mật")
        && text.contains("mã hóa đầu cuối")
}

/// Use the account captured with the snapshot. Never lock a slot snapshot inside HISTORY_LOCK.
pub fn personal_history(app: &AppHandle, user: &str, id: &str, live: &[Value], legacy: bool) -> Vec<Value> {
    use base64::Engine;
    if user.is_empty() { return live.to_vec(); }
    let Some(store) = crate::storage::chat::personal_store(app) else { return live.to_vec() };
    let history = {
        let Ok(_guard) = HISTORY_LOCK.lock() else { return live.to_vec() };
        load_history(app, user, id, legacy)
    };
    let positions = crate::storage::chat::saved_positions(&store, user, id, &db_rows(&history, &[]));
    let mut photos = HashMap::new();
    let saved = history.into_iter().enumerate().filter_map(|(index, m)| {
        let row = positions.get(&index)?;
        if m["hasImage"] == true { photos.insert(message_key(&m), row); }
        Some(m)
    }).collect();
    let mut messages = merge_messages(saved, live);
    messages.retain(|m| !encryption_notice(m));
    // Do not expose a control for ambiguous or cached-only messages.
    let mut targets = HashMap::new();
    for m in live {
        targets.entry(message_key(m)).and_modify(|token| *token = None).or_insert(m["reactionToken"].as_str().map(|token| (token, &m["reactionIcons"], &m["senderId"])));
    }
    let mut reply_targets: HashMap<String, Option<&str>> = HashMap::new();
    for m in live {
        reply_targets.entry(message_key(m)).and_modify(|token| *token = None).or_insert(m["replyToken"].as_str());
    }
    let mut unique = std::collections::HashSet::new();
    for m in &messages {
        let key = message_key(m);
        if !unique.insert(key.clone()) { targets.remove(&key); reply_targets.remove(&key); }
    }
    for m in &mut messages {
        if let Some(Some(token)) = reply_targets.get(&message_key(m)) { m["replyToken"] = json!(token); }
        if let Some(Some((token, icons, peer))) = targets.get(&message_key(m)) {
            m["reactionToken"] = json!(token);
            m["reactionIcons"] = json!(icons);
            if peer.is_string() { m["senderId"] = json!(peer); }
        }
    }
    let images: HashMap<_, _> = live.iter().filter_map(|m| {
        Some((message_key(m), m["image"].as_str().filter(|s| !s.is_empty())?))
    }).collect();
    for m in messages.iter_mut().filter(|m| m["hasImage"] == true) {
        let key = message_key(m);
        if let Some(data) = images.get(&key) {
            m["image"] = json!(data);
        } else if let Some(row) = photos.get(&key) {
            if let Ok(Some((mime, bytes))) = store.message_image(row) {
                let data = base64::engine::general_purpose::STANDARD.encode(bytes);
                m["image"] = json!(format!("data:{mime};base64,{data}"));
            }
        }
    }
    messages
}

/// Runs a script in the account's browser page; the outcome is confirmed by the next page report, not by this call.
fn page_eval(slot: &str, script: &str, failure: &str) -> Result<(), String> {
    if !web_profile::is_running(CHANNEL, slot) { return Err(NO_PERSONAL_PAGE.into()); }
    web_profile::eval(CHANNEL, slot, script).map_err(|_| failure.to_owned())
}

/// Types the end-to-end chat recovery PIN into the PIN dialog of the account's Messenger page. The PIN only passes through memory:
/// it is not stored, logged, emitted or put in an error; the page reports just `messenger-pin` {slot, ok, reason}.
#[tauri::command]
pub fn messenger_enter_pin(slot: String, pin: String) -> Result<(), String> {
    if !(4..=12).contains(&pin.len()) || !pin.bytes().all(|byte| byte.is_ascii_digit()) { return Err("Mã PIN chỉ gồm 4–12 chữ số.".into()); }
    if SLOTS.get(&slot).is_none() { return Err(NO_PERSONAL_PAGE.into()); }
    let literal = serde_json::to_string(&pin).map_err(|_| "Mã PIN chỉ gồm 4–12 chữ số.".to_owned())?;
    page_eval(&slot, &format!("window.__luminaPin?.({literal})"), "Không gửi được mã PIN tới trang Messenger.")
}

/// Opens one conversation inside the personal page (an in-page click on its list entry), then asks the page to report it.
pub fn open_personal_thread(slot: &str, thread_id: &str) -> Result<(), String> {
    if !valid_thread_id(thread_id) { return Err("Hội thoại không hợp lệ.".into()); }
    let script = format!(r#"(() => {{
      const id = '{thread_id}';
      if (location.pathname.split('/t/')[1]?.split('/')[0] !== id) {{
        const a = [...document.querySelectorAll('a[href*="/t/"]')].find(a => a.pathname.split('/t/')[1]?.split('/')[0] === id);
        // The list may not show this conversation right now (scrolled or re-sorted): open its address directly instead of doing nothing.
        if (a) a.click(); else if (/^\d{{5,25}}$/.test(id) && location.hostname.endsWith('facebook.com')) location.assign('/messages/t/' + id + '/');
      }}
      setTimeout(() => window.__luminaScan?.(), 300);
    }})();"#);
    page_eval(slot, &script, "Không mở được hội thoại.")
}

/// Attaches a file to the open conversation by giving the page's own file input the bytes, then presses Enter to send, like the user would.
pub fn send_file_personal(slot: &str, thread_id: &str, name: &str, mime: &str, data_base64: &str) -> Result<(), String> {
    if !valid_thread_id(thread_id) { return Err("Hội thoại không hợp lệ.".into()); }
    let name_literal = serde_json::to_string(name).map_err(|_| "Tên tệp không hợp lệ.".to_owned())?;
    let mime_literal = serde_json::to_string(mime).map_err(|_| "Loại tệp không hợp lệ.".to_owned())?;
    let script = format!(r#"(async () => {{
  const id = '{thread_id}', name = {name_literal}, type = {mime_literal}, b64 = '{data_base64}', wait = (ms) => new Promise((r) => setTimeout(r, ms));
  if (location.pathname.split('/t/')[1]?.split('/')[0] !== id) {{
    const a = [...document.querySelectorAll('a[href*="/t/"]')].find(a => a.pathname.split('/t/')[1]?.split('/')[0] === id); if (!a) return; a.click();
    for (let i = 0; i < 20 && location.pathname.split('/t/')[1]?.split('/')[0] !== id; i++) await wait(250);
    await wait(800);
    if (location.pathname.split('/t/')[1]?.split('/')[0] !== id) return;
  }}
  let inputs = [];
  for (let i = 0; i < 20 && !inputs.length; i++) {{ inputs = [...document.querySelectorAll('[role="main"] input[type="file"]')]; if (!inputs.length) await wait(250); }}
  if (!inputs.length) return;
  const inThread = () => location.pathname.split('/t/')[1]?.split('/')[0] === id;
  const family = type.split('/')[0] + '/*';
  const extension = '.' + name.split('.').pop().toLowerCase();
  const input = inputs.find(el => el.accept.toLowerCase().split(',').some(v => [type, family, extension].includes(v.trim())))
    || inputs.find(el => !el.accept || el.accept === '*/*');
  if (!input || !inThread()) return;
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const transfer = new DataTransfer(); transfer.items.add(new File([bytes], name, {{ type }}));
  input.files = transfer.files;
  input.dispatchEvent(new Event('input', {{ bubbles: true }})); input.dispatchEvent(new Event('change', {{ bubbles: true }}));
  await wait(2500);
  if (!inThread()) return;
  const box = document.querySelector('[role="main"] [role="textbox"][contenteditable="true"]');
  if (!box || box.innerText.trim() || !navigator.onLine) return;
  box.focus();
  const key = (t) => box.dispatchEvent(new KeyboardEvent(t, {{ key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }}));
  key('keydown'); key('keypress'); key('keyup');
  setTimeout(() => window.__luminaScan && window.__luminaScan(), 2000);
}})();"#);
    page_eval(slot, &script, "Không gửi được tệp.")
}

pub(crate) fn valid_reaction(emoji: &str, request: &str) -> bool {
    matches!(emoji, "👍" | "❤️" | "😂" | "😮" | "😢" | "😡" | "") && valid_thread_id(request)
}

#[tauri::command]
pub fn messenger_react(thread_id: String, message_id: String, emoji: String, request_id: String, account: Option<String>) -> Result<(), String> {
    if !valid_thread_id(&thread_id) || !valid_thread_id(&message_id) || !valid_reaction(&emoji, &request_id) {
        return Err("Cảm xúc không hợp lệ.".into());
    }
    // The inbox names the account "personal:<Facebook id>" ("personal" for the first one).
    let wanted = account.as_deref().map(|a| a.strip_prefix("personal:").unwrap_or(a)).filter(|a| *a != "personal");
    let slot = resolve_personal(wanted).ok_or("Messenger chưa kết nối.")?;
    if !web_profile::is_running(CHANNEL, &slot) { return Err("Messenger chưa kết nối.".into()); }
    web_profile::eval(CHANNEL, &slot, &format!("window.__luminaReact?.('{thread_id}','{message_id}','{emoji}','{request_id}')"))
        .map_err(|_| "Không thể gửi cảm xúc.".to_owned())
}

#[tauri::command]
pub fn messenger_unsend(thread_id: String, message_id: String, request_id: String, account: Option<String>) -> Result<(), String> {
    if !valid_thread_id(&thread_id) || !valid_thread_id(&message_id) || !valid_thread_id(&request_id) {
        return Err("Tin nhắn không hợp lệ.".into());
    }
    let wanted = account.as_deref().map(|a| a.strip_prefix("personal:").unwrap_or(a)).filter(|a| *a != "personal");
    let slot = resolve_personal(wanted).ok_or("Messenger chưa kết nối.")?;
    if !web_profile::is_running(CHANNEL, &slot) { return Err("Messenger chưa kết nối.".into()); }
    web_profile::eval(CHANNEL, &slot, &format!("window.__luminaUnsend?.('{thread_id}','{message_id}','{request_id}')"))
        .map_err(|_| "Không thể thu hồi tin nhắn.".to_owned())
}

// File cards: the page reports the address, the app downloads it into the user's Downloads folder (only from Facebook's own hosts).
const FILE_HOSTS: [&str; 4] = ["fbsbx.com", "fbcdn.net", "facebook.com", "messenger.com"];
const MAX_DOWNLOAD: usize = 25 * 1024 * 1024;
static FILE_NAMES: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());

fn remember_file_name(request: &str, name: &str) {
    if let Ok(mut names) = FILE_NAMES.lock() {
        if names.len() >= 16 { names.remove(0); }
        names.push((request.to_owned(), name.to_owned()));
    }
}
fn take_file_name(request: &str) -> String {
    FILE_NAMES.lock().ok().and_then(|mut names| names.iter().position(|(key, _)| key == request).map(|at| names.remove(at).1)).unwrap_or_default()
}
fn file_host_ok(url: &reqwest::Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some_and(|host| FILE_HOSTS.iter().any(|allowed| host == *allowed || host.ends_with(&format!(".{allowed}"))))
}
fn safe_file_name(name: &str) -> String {
    let cleaned: String = name.chars().filter(|c| !c.is_control() && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')).collect();
    let cleaned: String = cleaned.trim().trim_start_matches('.').chars().take(120).collect();
    if cleaned.is_empty() { "tep-messenger".to_owned() } else { cleaned }
}
fn unique_path(dir: &std::path::Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() { return first; }
    let (stem, extension) = match name.rsplit_once('.') { Some((stem, extension)) if !stem.is_empty() => (stem, format!(".{extension}")), _ => (name, String::new()) };
    (1..1000).map(|n| dir.join(format!("{stem} ({n}){extension}"))).find(|path| !path.exists()).unwrap_or(first)
}
async fn fetch_file(url: &str, name: &str) -> Result<PathBuf, String> {
    let url = reqwest::Url::parse(url).map_err(|_| "Địa chỉ tệp không hợp lệ.".to_owned())?;
    if !file_host_ok(&url) { return Err("Địa chỉ tệp không thuộc Facebook nên không được tải.".into()); }
    let policy = reqwest::redirect::Policy::custom(|attempt| if attempt.previous().len() < 4 && file_host_ok(attempt.url()) { attempt.follow() } else { attempt.stop() });
    let client = reqwest::Client::builder().redirect(policy).timeout(Duration::from_secs(60)).https_only(true).build().map_err(|_| "Không tạo được kết nối tải tệp.".to_owned())?;
    let mut response = client.get(url).send().await.map_err(|_| "Không kết nối được tới Facebook để tải tệp.".to_owned())?;
    if !response.status().is_success() { return Err(format!("Facebook không cho tải tệp này (mã {}).", response.status().as_u16())); }
    let mut data: Vec<u8> = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "Tải tệp bị gián đoạn.".to_owned())? {
        if data.len() + chunk.len() > MAX_DOWNLOAD { return Err("Tệp lớn hơn 25 MB nên không tải được.".into()); }
        data.extend_from_slice(&chunk);
    }
    let dir = dirs::download_dir().ok_or_else(|| "Không tìm thấy thư mục Tải xuống.".to_owned())?;
    let path = unique_path(&dir, &safe_file_name(name));
    std::fs::write(&path, &data).map_err(|_| "Không ghi được tệp vào thư mục Tải xuống.".to_owned())?;
    Ok(path)
}

/// Asks the open page for the address of a file card (answer arrives as the "messenger-file" event once downloaded).
#[tauri::command]
pub fn messenger_download_file(thread_id: String, message_id: String, request_id: String, name: String, account: Option<String>) -> Result<(), String> {
    if !valid_thread_id(&thread_id) || !valid_thread_id(&message_id) || !valid_thread_id(&request_id) { return Err("Tệp không hợp lệ.".into()); }
    let wanted = account.as_deref().map(|a| a.strip_prefix("personal:").unwrap_or(a)).filter(|a| *a != "personal");
    let slot = resolve_personal(wanted).ok_or("Messenger chưa kết nối.")?;
    if !web_profile::is_running(CHANNEL, &slot) { return Err("Messenger chưa kết nối.".into()); }
    remember_file_name(&request_id, &name);
    web_profile::eval(CHANNEL, &slot, &format!("window.__luminaFile?.('{thread_id}','{message_id}','{request_id}')")).map_err(|_| "Không thể lấy tệp từ trang Messenger.".to_owned())
}

pub fn personal_snapshot(slot: &str) -> Value { SLOTS.snapshot(slot).unwrap_or_else(|| json!({ "name": "", "avatar": "", "threads": [], "chat": null })) }

/// Every registered account for the API and the UI: the slot, the Facebook account once known, and whether it is signed in.
pub fn personal_accounts() -> Vec<Value> {
    SLOTS.ids().into_iter().map(|slot| {
        let snap = personal_snapshot(&slot);
        json!({ "slot": slot, "id": snap["accountId"], "name": snap["name"].as_str().unwrap_or_default(), "hasAvatar": snap["avatar"] != "", "avatar": snap["avatar"], "connected": personal_connected(&snap) })
    }).collect()
}

// The API serializes sends. Wait for a new outgoing occurrence in the same
// conversation, even if the user repeats the same text within one minute.
static CHAT_CHANGED: tokio::sync::Notify = tokio::sync::Notify::const_new();

fn outgoing_count(chat: &Value, id: &str, text: &str) -> Option<usize> {
    if chat["id"] != id { return None; }
    Some(chat["messages"].as_array()?.iter()
        .filter(|m| m["self"] == true && m["text"] == text).count())
}

async fn wait_for_chat(slot: &str, id: &str, text: &str, minimum: usize, seconds: u64) -> Option<usize> {
    tokio::time::timeout(Duration::from_secs(seconds), async {
        loop {
            let count = SLOTS.get(slot).and_then(|state| state.snapshot.lock().ok().and_then(|snap| {
                outgoing_count(&snap.as_ref()?["chat"], id, text)
            }));
            if let Some(n) = count.filter(|n| *n >= minimum) { return n; }
            CHAT_CHANGED.notified().await;
        }
    }).await.ok()
}

/// Types a message into the composer of the open conversation in the personal window and presses Enter, exactly like the user would.
pub async fn send_personal(slot: &str, thread_id: &str, text: &str, typing: bool, reply: Option<&str>) -> Result<(), String> {
    if !valid_thread_id(thread_id) { return Err("Hội thoại không hợp lệ.".into()); }
    let body = text.trim();
    if body.is_empty() || body.chars().count() > MAX_TEXT_CHARS || body.chars().any(|ch| ch == '\0') { return Err("Tin nhắn không hợp lệ.".into()); }
    if !web_profile::is_running(CHANNEL, slot) { return Err(NO_PERSONAL_PAGE.into()); }
    let literal = serde_json::to_string(body).map_err(|_| "Tin nhắn không hợp lệ.".to_owned())?;
    open_personal_thread(slot, thread_id)?;
    let prior = wait_for_chat(slot, thread_id, body, 0, 5).await
        .ok_or_else(|| "Chưa mở được đúng hội thoại để gửi.".to_owned())?;
    // A real reply: press the page's Reply button on that message first, so the composer holds the quote when the text is typed.
    if let Some(token) = reply.filter(|token| valid_thread_id(token)) {
        page_eval(slot, &format!("window.__luminaReplyTo?.('{thread_id}','{token}')"), "Không chọn được tin để trả lời.")?;
        tokio::time::sleep(Duration::from_millis(1100)).await;
    }
    let delay = if typing { 3000 } else { 100 };
    let script = format!(r#"(async () => {{
  const id = '{thread_id}', text = {literal};
  const pane = window.__luminaPane?.(id);
  if (!pane || !navigator.onLine) return;
  const boxes = [...pane.querySelectorAll('[role="textbox"][contenteditable="true"]')]
    .filter(el => el.getClientRects().length && !el.closest('[hidden],[aria-hidden="true"],[role="dialog"]'));
  if (boxes.length !== 1) return;
  const box = boxes[0];
  if (box.innerText.trim()) return;
  box.focus();
  if (!document.execCommand('insertText', false, text)) return;
  await new Promise(resolve => setTimeout(resolve, {delay}));
  if (!navigator.onLine || window.__luminaPane?.(id) !== pane || !pane.contains(box) || box.innerText.trim() !== text) return;
  const key = (type) => box.dispatchEvent(new KeyboardEvent(type, {{ key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }}));
  key('keydown'); key('keypress'); key('keyup');
  // Quét lại nhiều lần sau khi gửi để tin vừa gửi sớm xuất hiện trong bản đọc và được xác nhận.
  for (const ms of [150, 700, 1500, 3000, 5000, 8000, 12000]) setTimeout(() => window.__luminaScan?.(), ms);
}})();"#);
    page_eval(slot, &script, "Không gửi được tin nhắn.")?;
    wait_for_chat(slot, thread_id, body, prior + 1, 20).await
        .map(|_| ()).ok_or_else(|| "Messenger chưa xác nhận. Kiểm tra hội thoại trước khi gửi lại.".to_owned())
}


#[cfg(test)]
mod tests {
    #[test]
    fn mention_by_account_name() {
        assert_eq!(mentions_account("Lan: @Minh Anh xem giúp", " Minh Anh "), Some(true));
        assert_eq!(mentions_account("minh anh ơi", "Minh Anh"), Some(true));
        assert_eq!(mentions_account("hello cả nhà", "Minh Anh"), Some(false));
        assert_eq!(mentions_account("hello", ""), None);
        assert_eq!(mentions_account("hello", "A"), None);
    }

    #[test]
    fn open_chat_incoming_detection() {
        let m = |s: &str, t: &str, own: bool| json!({"sender": s, "text": t, "at": 1, "self": own});
        let snap = |id: &str, msgs: Vec<Value>| json!({"accountId": "u1", "chat": {"id": id, "messages": msgs}});
        let prev = snap("7", vec![m("A", "hi", false)]);
        let got = super::new_incoming_in_open_chat(&prev, &snap("7", vec![m("A", "hi", false), m("A", "yo", false)]));
        assert_eq!(got, Some(("7".into(), "A".into(), "yo".into())));
        assert_eq!(super::new_incoming_in_open_chat(&prev, &snap("7", vec![m("A", "hi", false), m("Me", "ok", true)])), None);
        assert_eq!(super::new_incoming_in_open_chat(&prev, &snap("8", vec![m("A", "hi", false), m("A", "yo", false)])), None);
        assert_eq!(super::new_incoming_in_open_chat(&prev, &prev.clone()), None);
    }

    use super::*;

    #[test]
    fn graph_url_is_pinned_to_graph_host() {
        let url = graph_url("123/conversations", &[("fields", "a,b{c}")]).unwrap();
        assert_eq!(url.host_str(), Some("graph.facebook.com"));
        assert_eq!(url.scheme(), "https");
        assert!(url.as_str().starts_with("https://graph.facebook.com/v21.0/123/conversations?"));
    }

    #[test]
    fn corrupt_year_senders_are_detected() {
        assert!(is_corrupt_sender("2026, Việt"));
        assert!(!is_corrupt_sender("Việt"));
        assert!(!is_corrupt_sender("2026"));
        assert!(!is_corrupt_sender("Bạn, 2026"));
    }

    #[test]
    fn ids_are_validated() {
        assert!(valid_conversation_id("t_123456"));
        assert!(valid_conversation_id("abc123"));
        assert!(!valid_conversation_id(""));
        assert!(!valid_conversation_id("t_1/../me"));
        assert!(!valid_conversation_id("t_1?fields=x"));
        assert!(!valid_conversation_id(&"a".repeat(129)));
    }

    #[test]
    fn graph_errors_map_to_vietnamese_without_upstream_text() {
        let e = |code: i64, sub: Option<i64>| { let b = json!({"error": {"message": "EAAB-secret", "code": code, "error_subcode": sub}}).to_string(); map_graph_error(400, b.as_bytes()) };
        assert_eq!(e(190, None), "Token Page không hợp lệ hoặc đã hết hạn.");
        for code in [10, 200, 230] { assert!(e(code, None).contains("pages_messaging")); }
        assert!(e(551, None).contains("24 giờ"));
        assert!(e(100, Some(2018108)).contains("24 giờ"));
        for code in [4, 17, 32, 613] { assert!(e(code, None).contains("giới hạn")); }
        assert!(!e(1, None).contains("EAAB"));
        assert!(map_graph_error(500, b"not json").contains("từ chối"));
    }

    #[test]
    fn time_parsing_handles_graph_formats() {
        assert_eq!(parse_graph_time("1970-01-01T00:00:00+0000"), Some(0));
        assert_eq!(parse_graph_time("2024-05-01T10:20:30+0000"), Some(1_714_558_830_000));
        assert_eq!(parse_graph_time("2024-05-01T17:20:30+07:00"), Some(1_714_558_830_000));
        assert_eq!(parse_graph_time("2024-05-01T10:20:30Z"), Some(1_714_558_830_000));
        assert_eq!(parse_graph_time("garbage"), None);
        assert_eq!(parse_graph_time("2024-13-01T10:20:30+0000"), None);
    }

    #[test]
    fn account_must_match_page_id() {
        let body = json!({"id": "111", "name": "Shop\u{0}A"});
        assert_eq!(parse_account(&body, "111").unwrap(), json!({"id": "111", "name": "ShopA"}));
        assert!(parse_account(&body, "222").is_err());
    }

    #[test]
    fn conversations_pick_non_page_participant() {
        let body: Value = serde_json::from_str(r#"{"data":[
          {"id":"t_1","updated_time":"2024-05-01T10:20:30+0000","snippet":"Xin chào","unread_count":2,
           "participants":{"data":[{"id":"900","name":"Page"},{"id":"555","name":"Khách"}]}},
          {"id":"t_2","updated_time":"bad","participants":{"data":[{"id":"900","name":"Page"}]}},
          {"id":"bad/id","participants":{"data":[{"id":"900"},{"id":"5"}]}}
        ]}"#).unwrap();
        let list = parse_conversations(&body, "900");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["participantId"], "555");
        assert_eq!(list[0]["participantName"], "Khách");
        assert_eq!(list[0]["updatedTime"], 1_714_558_830_000i64);
        assert_eq!(list[0]["unreadCount"], 2);
        let none = parse_conversations(&json!({"data":[{"id":"t_3","participants":{"data":[{"id":"900"},{"id":"7"}]}}]}), "900");
        assert!(none[0]["unreadCount"].is_null());
    }

    #[test]
    fn downloads_only_from_facebook_hosts_and_save_under_safe_names() {
        let ok = |url: &str| file_host_ok(&reqwest::Url::parse(url).unwrap());
        assert!(ok("https://cdn.fbsbx.com/v/t59/a.pdf?token=1"));
        assert!(ok("https://l.facebook.com/l.php?u=x"));
        assert!(!ok("http://cdn.fbsbx.com/a.pdf"));
        assert!(!ok("https://fbsbx.com.evil.example/a.pdf"));
        assert!(!ok("https://evilfacebook.com/a.pdf"));
        assert_eq!(safe_file_name("../../etc/passwd"), "etcpasswd");
        assert_eq!(safe_file_name("a:b*c?.pdf"), "abc.pdf");
        assert_eq!(safe_file_name("   "), "tep-messenger");
        let dir = std::env::temp_dir().join(format!("lumina-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("CV.pdf"), b"x").unwrap();
        assert_eq!(unique_path(&dir, "CV.pdf"), dir.join("CV (1).pdf"));
        assert_eq!(unique_path(&dir, "new.pdf"), dir.join("new.pdf"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn attachment_wordings_count_as_one_message() {
        let key = |text: &str| message_key(&json!({ "sender": "A", "text": text, "at": 120_000 }));
        let file = key("[Tệp: CV.pdf]");
        assert_eq!(file, key("Có một file đính kèm, tên là CV.pdf"));
        assert_eq!(file, key("[Tệp: CV.pdf (22,97 KB)]"));
        assert_ne!(file, key("[Tệp: Other.pdf]"));
        assert_eq!(key("[Nhãn dán]"), key("Có một nhãn dán đính kèm, tiêu đề là Coffee"));
    }

    #[test]
    fn messages_are_oldest_first_and_hide_attachment_urls() {
        let body: Value = serde_json::from_str(r#"{"participants":{"data":[{"id":"900"},{"id":"555"}]},"messages":{"data":[
          {"id":"m2","message":"Dạ vâng","from":{"id":"900","name":"Page"},"created_time":"2024-05-01T10:21:00+0000"},
          {"id":"m1","message":"Hi","from":{"id":"555","name":"Khách"},"created_time":"2024-05-01T10:20:00+0000",
           "attachments":{"data":[{"mime_type":"image/png","name":"a.png","image_data":{"url":"https://cdn/x"}},{"mime_type":"application/pdf","name":"b.pdf","file_url":"https://cdn/y"},{}]}}
        ]}}"#).unwrap();
        let list = parse_messages(&body, "900").unwrap();
        assert_eq!(list[0]["id"], "m1");
        assert_eq!(list[0]["self"], false);
        assert_eq!(list[1]["self"], true);
        assert_eq!(list[0]["attachments"], json!([{"kind":"image","name":"a.png"},{"kind":"file","name":"b.pdf"},{"kind":"other","name":null}]));
        assert!(!serde_json::to_string(&list).unwrap().contains("https://"));
    }

    #[test]
    fn foreign_conversation_is_rejected() {
        let body = json!({"participants":{"data":[{"id":"1"},{"id":"2"}]},"messages":{"data":[]}});
        assert!(parse_messages(&body, "900").is_err());
    }

    #[test]
    fn send_text_and_token_validation() {
        assert_eq!(normalise_text("  hi  ").unwrap(), "hi");
        assert!(normalise_text("   ").is_err());
        assert!(normalise_text(&"a".repeat(2001)).is_err());
        assert!(normalise_text(&"a".repeat(2000)).is_ok());
        assert!(normalise_token(" EAAB123 ").is_ok());
        assert!(normalise_token("").is_err());
        assert!(normalise_token("a b").is_err());
    }

    #[test]
    fn registry_is_capped_and_refreshes_existing() {
        let mut list = vec![];
        for i in 0..20 { list = registry_upsert(list, json!({"id": i.to_string(), "name": "n"})).unwrap(); }
        assert!(registry_upsert(list.clone(), json!({"id": "99", "name": "n"})).is_err());
        let refreshed = registry_upsert(list, json!({"id": "3", "name": "new"})).unwrap();
        assert_eq!(refreshed.len(), 20);
        assert_eq!(refreshed[3]["name"], "new");
        let parsed = parse_registry(br#"[{"id":"1","name":"A","token":"EAAB"},{"id":"x/y","name":"B"}]"#);
        assert_eq!(parsed, vec![json!({"id":"1","name":"A"})]);
    }

    #[test]
    fn personal_snapshot_is_validated_and_capped() {
        let good = format!("{AVATAR_PREFIX}AAAA");
        let raw = json!({"self": {"name": "Tôi\n", "avatar": good}, "threads": [
            {"id":"123","name":"An\n","preview":"hi","age":60,"avatar": good},
            {"id":"../x","name":"Bad"}, {"id":"9","name":""}, {"name":"no id"},
            {"id":"7","name":"Evil","avatar":"https://evil.example/x.png"}]}).to_string();
        let out = parse_personal_snapshot(&raw).unwrap();
        assert_eq!(out["name"], "Tôi");
        assert_eq!(out["avatar"], good);
        let threads = out["threads"].as_array().unwrap();
        assert_eq!(threads.len(), 2);
        assert_eq!(threads[0]["name"], "An");
        assert_eq!(threads[0]["ageSeconds"], 60);
        assert_eq!(threads[1]["avatar"], "");
        assert!(parse_personal_snapshot("not json").is_none());
        let chat = json!({"threads": [], "chat": {"id": "55", "messages": [{"sender": "Bạn", "text": "a\nb", "at": 1000, "self": true}, {"sender": "x", "text": "  "}]}}).to_string();
        let snapshot_chat = parse_personal_snapshot(&chat).unwrap()["chat"].clone();
        assert_eq!(snapshot_chat["id"], "55");
        assert_eq!(snapshot_chat["messages"].as_array().unwrap().len(), 1);
        assert_eq!(snapshot_chat["messages"][0]["text"], "a\nb");
        assert!(parse_personal_snapshot(&json!({"threads": [], "chat": {"id": "../x", "messages": []}}).to_string()).unwrap()["chat"].is_null());
        let many = json!({"threads": (0..100).map(|i| json!({"id": i.to_string(), "name": "x"})).collect::<Vec<_>>()}).to_string();
        assert_eq!(parse_personal_snapshot(&many).unwrap()["threads"].as_array().unwrap().len(), MAX_PERSONAL_THREADS);
        assert_eq!(clean_avatar(Some(&json!(format!("{AVATAR_PREFIX}{}", "A".repeat(MAX_AVATAR_CHARS))))), "");
    }

    #[test]
    fn avatars_sent_once_are_kept_for_the_same_thread() {
        let prev = Some(json!({"avatar": "me", "threads": [{"id": "1", "avatar": "a1"}, {"id": "2", "avatar": ""}]}));
        let mut next = json!({"avatar": "", "threads": [{"id": "1", "avatar": ""}, {"id": "2", "avatar": ""}, {"id": "3", "avatar": "new"}]});
        keep_known_avatars(&mut next, &prev);
        assert_eq!(next["avatar"], "me");
        assert_eq!(next["threads"][0]["avatar"], "a1");
        assert_eq!(next["threads"][1]["avatar"], "");
        assert_eq!(next["threads"][2]["avatar"], "new");
    }

    #[test]
    fn live_events_never_carry_avatars_and_follow_the_open_chat() {
        let snap = json!({"name": "Tôi", "avatar": "x", "threads": [{"id": "1", "name": "An", "preview": "hi", "ageSeconds": 5, "unread": true, "avatar": "secret"}],
            "chat": {"id": "1", "messages": [{"text": "a"}]}});
        let t = threads_event(&snap, "s");
        assert_eq!(t["type"], "threads");
        assert!(t["threads"][0].get("avatar").is_none());
        let m = messages_event(&snap, "s").unwrap();
        assert_eq!((m["type"].clone(), m["thread"]["name"].clone()), (json!("messages"), json!("An")));
        assert!(messages_event(&json!({"threads": [], "chat": null}), "s").is_none());
    }

    #[test]
    fn history_photo_matches_last_duplicate_without_adding_rows() {
        let row = json!({"sender":"A","text":"x","at":60000,"self":false,"image":""});
        let mut photo = row.clone();
        photo["image"] = json!("data");
        let result = merge_messages(vec![stored_form(&row), stored_form(&row)], &[photo]);
        assert_eq!(result.len(), 2);
        assert_eq!(result[0]["hasImage"], false);
        assert_eq!(result[1]["hasImage"], true);
    }

    #[test]
    #[ignore = "local performance measurement"]
    fn history_merge_workload() {
        let rows: Vec<_> = (0..2000).map(|i| json!({"sender":"A","text":i.to_string(),"at":60000*i,"self":false,"image":""})).collect();
        let mut live = rows[..80].to_vec();
        for photo in &mut live[..8] { photo["image"] = json!("data"); }
        let start = std::time::Instant::now();
        for _ in 0..30 { assert_eq!(merge_messages(rows.clone(), &live).len(), 2000); }
        eprintln!("30 merges: {:?}", start.elapsed());
    }

    #[test]
    fn self_updates_are_scoped_to_account_and_do_not_replay_history() {
        let snapshot = |user: &str, preview: &str, age: u64| json!({
            "accountId":user, "threads":[{"id":"12","preview":preview,"ageSeconds":age,"hasTime":true,"unread":true}]
        });
        let mut old = snapshot("1", "Bạn: old", 600);
        track_self_updates(&None, &mut old, 1000000);
        assert!(old["threads"][0]["selfUpdate"].is_null());
        for mut other in [snapshot("2", "Bạn: hi", 0), snapshot("1", "Bạn: old chat", 900), snapshot("1", "Hi", 0)] {
            track_self_updates(&Some(old.clone()), &mut other, 1000000);
            assert!(other["threads"][0]["selfUpdate"].is_null());
        }
        let mut next = snapshot("1", "Bạn: hi", 0);
        track_self_updates(&Some(old), &mut next, 1000000);
        assert_eq!(next["threads"][0]["selfUpdate"]["text"], "hi");
        assert_eq!(next["threads"][0]["unread"], false);
        let mut again = snapshot("1", "Bạn: hi", 10);
        track_self_updates(&Some(next), &mut again, 1010000);
        assert_eq!(again["threads"][0]["selfUpdate"]["at"], 1000000);
    }

    #[test]
    fn send_confirmation_matches_thread_direction_and_occurrence() {
        let chat = json!({"id":"12","messages":[
            {"self":true,"text":"hi"},{"self":false,"text":"hi"},
            {"self":true,"text":"hi"},{"self":true,"text":"other"}]});
        assert_eq!(outgoing_count(&chat, "12", "hi"), Some(2));
        assert_eq!(outgoing_count(&chat, "123", "hi"), None);
        assert_eq!(outgoing_count(&chat, "12", "new"), Some(0));
    }

    #[test]
    fn history_merge_adds_only_new_messages_and_keeps_order() {
        let m = |sender: &str, text: &str, at: u64| json!({"sender": sender, "text": text, "at": at, "self": false, "image": ""});
        let first = merge_messages(Vec::new(), &[m("A", "hi", 120_000), m("A", "ok", 180_000), m("A", "ok", 181_000)]);
        assert_eq!(first.len(), 3);
        // The window scrolled: one old message dropped out, one new arrived; repeated scans change nothing.
        let next = [m("A", "ok", 180_000), m("A", "ok", 181_000), m("B", "new", 300_000)];
        let second = merge_messages(first.clone(), &next);
        assert_eq!(second.len(), 4);
        assert_eq!(merge_messages(second.clone(), &next), second);
        assert_eq!(second[0]["text"], "hi");
        assert_eq!(second[3]["text"], "new");
        assert!(second[0].get("image").is_none());
    }

    #[test]
    fn own_previews_count_as_answered() {
        assert!(is_own_preview("Bạn: ok"));
        assert!(is_own_preview("  You: ok"));
        assert!(is_own_preview("Bạn đã gửi một ảnh."));
        assert!(!is_own_preview("Bạn đã bỏ lỡ cuộc gọi của Ngân."));
        assert!(!is_own_preview("Anh Bạn: hi"));
    }
}

fn personal_connected(snap: &Value) -> bool {
    snap["expired"] != true && (snap["accountId"].as_str().is_some_and(|id| !id.is_empty() && id != "0")
        || snap["threads"].as_array().is_some_and(|list| !list.is_empty()))
}

#[test]
fn expired_session_is_not_connected_even_with_a_known_account() {
    assert!(personal_connected(&json!({ "accountId": "100", "threads": [] })));
    assert!(!personal_connected(&json!({ "accountId": "100", "threads": [{ "id": "1" }], "expired": true })));
}

#[test]
fn personal_login_is_independent_of_thread_count() {
    assert!(!personal_connected(&json!({"accountId":"0","threads":[]})));
    assert!(personal_connected(&json!({"accountId":"123","threads":[]})));
    assert!(personal_connected(&json!({"threads":[{"id":"123"}]})));
}

// Account settings stay available even with the loopback API off or an empty inbox.
#[tauri::command]
pub fn messenger_personal_accounts(app: AppHandle) -> Vec<Value> {
    let mut accounts = personal_accounts();
    for account in &mut accounts {
        let open = account["slot"].as_str().is_some_and(|slot| web_profile::is_running(CHANNEL, slot));
        account["connected"] = json!(open && account["connected"] == true);
        account["previouslySignedIn"] = json!(account["slot"].as_str().is_some_and(|slot| web_profile::was_signed_in(&app, CHANNEL, slot)));
        if let Some(object) = account.as_object_mut() { object.remove("hasAvatar"); }
    }
    accounts
}

/// Closes the account's browser, deletes its profile folder (the login) and forgets the slot. Local chat history, labels and notes stay on disk.
async fn remove_personal_slot(app: &AppHandle, slot: &str, force: bool) -> Result<(), String> {
    let account = personal_snapshot(slot)["accountId"].clone();
    // Quên bản đọc hiện tại trước khi đóng trình duyệt: nếu không, khi trình duyệt thoát app tưởng tài khoản vẫn đăng nhập và mở lại nó chạy nền,
    // làm việc xóa phiên ngay sau đó thất bại ("Không xóa được phiên Trình duyệt Lumina").
    if let Some(state) = SLOTS.get(slot) {
        state.login_pending.store(false, Ordering::SeqCst);
        if let Ok(mut snapshot) = state.snapshot.lock() { *snapshot = None; }
    }
    let (cleaner, target) = (app.clone(), slot.to_owned());
    let cleaned = tauri::async_runtime::spawn_blocking(move || {
        web_profile::stop(CHANNEL, &target);
        web_profile::remove_profile(&cleaner, CHANNEL, &target, "Không xóa được phiên Trình duyệt Lumina của tài khoản này.")
    }).await.map_err(|_| "Không đóng được Trình duyệt Lumina.".to_owned());
    // Bỏ tài khoản trùng thì luôn quên slot đó dù dọn hồ sơ lỗi, để không còn slot "ma" trong danh sách.
    if !force { cleaned??; }
    if let Some(state) = SLOTS.get(slot) {
        state.login_pending.store(false, Ordering::SeqCst);
        *state.snapshot.lock().map_err(|_| "Không đặt lại được Messenger.")? = None;
    }
    unregister_slot(app, slot, true);
    let _ = tauri::Emitter::emit(app, "messenger-logout", json!({ "slot": slot, "account": account }));
    Ok(())
}

/// `id` is a web profile (Lumina browser). Otherwise `slot` (slot id or Facebook account id) names the personal account; none means the first one.
#[tauri::command]
pub async fn logout_messenger(app: AppHandle, id: Option<String>, slot: Option<String>) -> Result<(), String> {
    if let Some(id) = id {
        return crate::service_profiles::logout_messenger_profile(&app, &id).await;
    }
    let slot = resolve_personal(slot.as_deref()).ok_or("Hãy mở Messenger trước khi đăng xuất.")?;
    remove_personal_slot(&app, &slot, false).await
}
