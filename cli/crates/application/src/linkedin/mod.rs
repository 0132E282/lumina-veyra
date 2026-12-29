//! LinkedIn messaging through the member-session ("Voyager") web API.
//!
//! UNOFFICIAL AND UNVERIFIED: LinkedIn offers no public API to read or send personal messages (the
//! Messaging API is restricted to approved partners). This module talks to the same private endpoints
//! LinkedIn's own web app uses, authenticated with the user's own browser cookies (li_at, JSESSIONID).
//! The user knowingly accepted that risk: it may violate LinkedIn's terms, the account may be challenged
//! or restricted, and LinkedIn can change these endpoints/response shapes at any time without notice.
//! Everything that may need fixing when LinkedIn changes lives in the "Voyager surface" section below
//! (paths, query shapes, payload builder) and in the `parse_*` functions, which are deliberately
//! defensive (missing fields are skipped or defaulted, never panic).
//! Cookies stay in the OS vault; only ids, names and plain text reach the webview (never attachment URLs).
mod vault;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

const MAX_RESPONSE: usize = 2 * 1024 * 1024;
const MAX_ACCOUNTS: usize = 5;
const MAX_TEXT_CHARS: usize = 3000;
const MAX_CONVERSATIONS: usize = 40;
const MAX_MESSAGES: usize = 50;
const NET_ERROR: &str = "Không kết nối được LinkedIn. Hãy kiểm tra mạng.";
const SEND_NET_ERROR: &str =
    "Chưa xác định tin đã gửi hay chưa. Hãy kiểm tra cuộc trò chuyện trước khi gửi lại.";
const EXPIRED: &str = "Phiên LinkedIn đã hết hạn. Hãy kết nối lại bằng cách đăng nhập LinkedIn.";
const CHALLENGE: &str = "LinkedIn yêu cầu xác minh bảo mật. Hãy mở LinkedIn trên trình duyệt, hoàn tất xác minh rồi thử lại.";
const RATE_LIMITED: &str = "LinkedIn đang giới hạn tần suất yêu cầu (429). Hãy thử lại sau.";
static REGISTRY_LOCK: Mutex<()> = Mutex::new(());

// ---------- Voyager surface: ALL unofficial endpoint paths / param shapes live here ----------

const HOST: &str = "www.linkedin.com";
const USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const ACCEPT: &str = "application/vnd.linkedin.normalized+json+2.1";
const URN_CONVERSATION: &str = "urn:li:fs_conversation:";
const URN_EVENT: &str = "urn:li:fs_event:";
const MESSAGE_EVENT_SUFFIX: &str = "MessageEvent";
const MESSAGE_CREATE_KEY: &str = "com.linkedin.voyager.messaging.create.MessageCreate";

fn path_me() -> String {
    "/voyager/api/me".to_owned()
}
fn path_conversations() -> (String, Vec<(&'static str, String)>) {
    (
        "/voyager/api/messaging/conversations".to_owned(),
        vec![
            ("keyVersion", "LEGACY_INBOX".to_owned()),
            ("count", MAX_CONVERSATIONS.to_string()),
        ],
    )
}
fn path_events(conversation_id: &str) -> (String, Vec<(&'static str, String)>) {
    (
        format!("/voyager/api/messaging/conversations/{conversation_id}/events"),
        vec![("count", MAX_MESSAGES.to_string())],
    )
}
fn path_send(conversation_id: &str) -> (String, Vec<(&'static str, String)>) {
    (
        format!("/voyager/api/messaging/conversations/{conversation_id}/events"),
        vec![("action", "create".to_owned())],
    )
}
fn send_payload(text: &str, origin_token: &str) -> Value {
    json!({
        "eventCreate": {"originToken": origin_token, "value": {MESSAGE_CREATE_KEY: {"attributedBody": {"text": text, "attributes": []}, "attachments": []}}},
        "dedupeByClientGeneratedToken": false,
    })
}

// ---------- pure helpers ----------

/// Conversation ids look like `2-ZmI3...==` (urn suffix); only URL-safe charset is allowed in the path.
fn valid_conversation_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'=')
}

fn clean(value: &str, max: usize, keep_newlines: bool) -> String {
    value
        .chars()
        .filter(|c| !c.is_control() || (keep_newlines && (*c == '\n' || *c == '\t')))
        .take(max)
        .collect()
}

/// Builds a Voyager URL; host, scheme and port are fixed so nothing user-supplied can send cookies elsewhere.
fn voyager_url(path: &str, query: &[(&str, String)]) -> Result<reqwest::Url, String> {
    let bad = || "Địa chỉ LinkedIn không hợp lệ.".to_owned();
    let route = path.strip_prefix("/voyager/api/").ok_or_else(bad)?;
    let mut url = reqwest::Url::parse(&format!(
        "{}{route}",
        lumina_config::urls().linked_in_voyager_api.as_str()
    ))
    .map_err(|_| bad())?;
    if url.scheme() != "https"
        || url.host_str() != Some(HOST)
        || url.port().is_some()
        || !url.username().is_empty()
        || !url.path().starts_with("/voyager/api/")
    {
        return Err(bad());
    }
    if !query.is_empty() {
        let mut pairs = url.query_pairs_mut();
        for (k, v) in query {
            pairs.append_pair(k, v);
        }
    }
    Ok(url)
}

fn looks_like_challenge(text: &str) -> bool {
    let t = text.to_ascii_lowercase();
    t.contains("checkpoint") || t.contains("challenge")
}

/// Maps a failed response to a short Vietnamese message; never echoes upstream text or cookies.
/// `location` is the redirect target (a redirect to login/authwall means the session expired).
fn map_http_error(status: u16, location: Option<&str>, body: &[u8]) -> String {
    let head = String::from_utf8_lossy(&body[..body.len().min(4096)]);
    let challenge = location.is_some_and(looks_like_challenge)
        || (status >= 400 && looks_like_challenge(&head));
    match status {
        429 => RATE_LIMITED.into(),
        999 => CHALLENGE.into(),
        _ if challenge => CHALLENGE.into(),
        300..=399 | 401 | 403 => EXPIRED.into(),
        _ => "LinkedIn từ chối yêu cầu hoặc xảy ra lỗi. Hãy thử lại sau.".into(),
    }
}

/// Last segment of an urn such as `urn:li:fs_miniProfile:ACoAAB` or `urn:li:fs_event:(2-a,2-b)`.
fn urn_tail(urn: &str) -> &str {
    urn.trim_end_matches(')')
        .rsplit([':', ','])
        .next()
        .unwrap_or_default()
}

struct Index<'a> {
    by_urn: HashMap<&'a str, &'a Value>,
}

impl<'a> Index<'a> {
    fn new(body: &'a Value) -> Self {
        let mut by_urn = HashMap::new();
        if let Some(list) = body.get("included").and_then(Value::as_array) {
            for item in list {
                if let Some(urn) = item.get("entityUrn").and_then(Value::as_str) {
                    by_urn.insert(urn, item);
                }
            }
        }
        Index { by_urn }
    }
    /// Resolves a normalized reference (urn string) or passes through an inline object.
    fn resolve(&self, v: &'a Value) -> Option<&'a Value> {
        match v {
            Value::String(s) => self.by_urn.get(s.as_str()).copied(),
            Value::Object(_) => Some(v),
            _ => None,
        }
    }
    /// Reads `*key` (reference) or `key` (inline) from an object.
    fn field(&self, obj: &'a Value, key: &str) -> Option<&'a Value> {
        obj.get(format!("*{key}"))
            .or_else(|| obj.get(key))
            .and_then(|v| self.resolve(v))
    }
    fn items_with_prefix(&self, body: &'a Value, prefix: &str) -> Vec<&'a Value> {
        let mut out: Vec<&Value> = body
            .get("included")
            .and_then(Value::as_array)
            .map(|l| {
                l.iter()
                    .filter(|i| {
                        i.get("entityUrn")
                            .and_then(Value::as_str)
                            .is_some_and(|u| u.starts_with(prefix))
                    })
                    .collect()
            })
            .unwrap_or_default();
        if out.is_empty() {
            // Non-normalized shape: elements inline under data.elements or elements.
            let inline = body
                .get("data")
                .and_then(|d| d.get("elements"))
                .or_else(|| body.get("elements"))
                .and_then(Value::as_array);
            out = inline
                .map(|l| l.iter().filter(|i| i.is_object()).collect())
                .unwrap_or_default();
        }
        out
    }
}

/// Profile of a messaging member (MessagingMember -> miniProfile), tolerant of a few nesting variants.
fn member_profile<'a>(idx: &Index<'a>, member: &'a Value) -> Option<&'a Value> {
    idx.field(member, "miniProfile")
        .or_else(|| {
            member
                .get("participantType")
                .and_then(|p| p.get("member"))
                .and_then(|m| idx.field(m, "miniProfile"))
        })
        .or_else(|| member.get("publicIdentifier").map(|_| member))
}

/// All ids a profile can be recognised by (urn tail and public identifier).
fn profile_ids(profile: &Value) -> Vec<String> {
    let mut ids = vec![];
    for key in ["entityUrn", "dashEntityUrn"] {
        if let Some(s) = profile.get(key).and_then(Value::as_str) {
            let t = urn_tail(s);
            if vault::valid_account_id(t) {
                ids.push(t.to_owned());
            }
        }
    }
    if let Some(s) = profile.get("publicIdentifier").and_then(Value::as_str) {
        if vault::valid_account_id(s) {
            ids.push(s.to_owned());
        }
    }
    ids
}

fn profile_name(profile: &Value) -> String {
    let part = |k: &str| {
        profile
            .get(k)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_owned()
    };
    clean(
        format!("{} {}", part("firstName"), part("lastName")).trim(),
        200,
        false,
    )
}

/// Parses `/me`; the account id is the member id (miniProfile urn tail), else the public identifier.
fn parse_me(body: &Value) -> Result<Value, String> {
    let idx = Index::new(body);
    let from_data = body.get("data").and_then(|d| idx.field(d, "miniProfile"));
    let from_included = body
        .get("included")
        .and_then(Value::as_array)
        .and_then(|l| {
            l.iter().find(|i| {
                i.get("$type")
                    .and_then(Value::as_str)
                    .is_some_and(|t| t.ends_with("MiniProfile"))
            })
        });
    let profile = from_data
        .or(from_included)
        .ok_or_else(|| "LinkedIn trả về dữ liệu không đúng định dạng.".to_owned())?;
    let id = profile_ids(profile)
        .into_iter()
        .next()
        .ok_or_else(|| "Không xác định được tài khoản LinkedIn.".to_owned())?;
    let name = profile_name(profile);
    Ok(json!({"id": id, "name": if name.is_empty() { id.clone() } else { name }}))
}

/// Message text from an event: MessageEvent.body, else attributedBody.text.
fn message_event(event: &Value) -> Option<&Value> {
    let content = event.get("eventContent")?.as_object()?;
    content
        .iter()
        .find(|(k, v)| k.ends_with(MESSAGE_EVENT_SUFFIX) && v.is_object())
        .map(|(_, v)| v)
}

fn event_text(event: &Value) -> String {
    let Some(me) = message_event(event) else {
        return String::new();
    };
    let raw = me
        .get("body")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            me.get("attributedBody")
                .and_then(|a| a.get("text"))
                .and_then(Value::as_str)
        })
        .unwrap_or_default();
    clean(raw, 20_000, true)
}

fn attachment_kind(media_type: Option<&str>, name: Option<&str>) -> &'static str {
    match media_type {
        Some(m) if m.starts_with("image/") => "image",
        Some(_) => "file",
        None if name.is_some() => "file",
        None => "other",
    }
}

fn event_attachments(event: &Value) -> Vec<Value> {
    let Some(list) = message_event(event)
        .and_then(|m| m.get("attachments"))
        .and_then(Value::as_array)
    else {
        return vec![];
    };
    list.iter().take(20).map(|a| {
        let name = a.get("name").and_then(Value::as_str).map(|n| clean(n, 200, false)).filter(|n| !n.is_empty());
        json!({"kind": attachment_kind(a.get("mediaType").and_then(Value::as_str), name.as_deref()), "name": name})
    }).collect()
}

fn participant_names(others: &[&Value]) -> String {
    clean(
        &others
            .iter()
            .map(|p| profile_name(p))
            .filter(|n| !n.is_empty())
            .take(3)
            .collect::<Vec<_>>()
            .join(", "),
        200,
        false,
    )
}

fn conversation_participants(conv: &Value, idx: &Index<'_>, self_id: &str) -> (String, String) {
    let members = conv
        .get("*participants")
        .or_else(|| conv.get("participants"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let others: Vec<&Value> = members
        .iter()
        .filter_map(|m| member_profile(idx, idx.resolve(m)?))
        .filter(|p| !profile_ids(p).iter().any(|i| i == self_id))
        .collect();
    let participant_id = others
        .first()
        .and_then(|p| profile_ids(p).into_iter().next())
        .unwrap_or_default();
    (participant_id, participant_names(&others))
}

fn parse_conversations(body: &Value, self_id: &str) -> Vec<Value> {
    let idx = Index::new(body);
    let mut out: Vec<Value> = idx
        .items_with_prefix(body, URN_CONVERSATION)
        .into_iter()
        .filter_map(|conv| {
            let urn = conv
                .get("entityUrn")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let id = Some(urn.strip_prefix(URN_CONVERSATION).unwrap_or(urn))
                .filter(|i| valid_conversation_id(i))?;
            let (participant_id, participant_name) = conversation_participants(conv, &idx, self_id);
            let events = conv
                .get("*events")
                .or_else(|| conv.get("events"))
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let last = events
                .iter()
                .filter_map(|e| idx.resolve(e))
                .max_by_key(|e| e.get("createdAt").and_then(Value::as_i64).unwrap_or(0));
            let snippet = last
                .map(|e| clean(&event_text(e), 300, false))
                .unwrap_or_default();
            let unread = conv
                .get("unreadCount")
                .and_then(Value::as_u64)
                .is_some_and(|n| n > 0)
                || conv.get("read").and_then(Value::as_bool) == Some(false);
            Some(json!({
                "id": id,
                "participantId": participant_id,
                "participantName": participant_name,
                "snippet": snippet,
                "updatedTime": conv.get("lastActivityAt").and_then(Value::as_i64).unwrap_or(0),
                "unread": unread,
            }))
        })
        .collect();
    out.sort_by_key(|c| std::cmp::Reverse(c["updatedTime"].as_i64().unwrap_or(0)));
    out.truncate(MAX_CONVERSATIONS);
    out
}

fn message_id(urn: &str) -> Option<String> {
    let id = urn_tail(urn);
    if id.is_empty() || id.len() > 256 {
        return None;
    }
    let id = clean(id, 256, false);
    (!id.is_empty()).then_some(id)
}

fn parse_messages(body: &Value, self_id: &str) -> Vec<Value> {
    let idx = Index::new(body);
    let mut out: Vec<Value> = idx
        .items_with_prefix(body, URN_EVENT)
        .into_iter()
        .filter_map(|event| {
            message_event(event)?; // skip non-message events (joins, system notices)
            let urn = event
                .get("entityUrn")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let id = message_id(urn)?;
            let profile = idx
                .field(event, "from")
                .and_then(|m| member_profile(&idx, m));
            let ids = profile.map(profile_ids).unwrap_or_default();
            let attachments = event_attachments(event);
            let text = event_text(event);
            if text.is_empty() && attachments.is_empty() {
                return None;
            }
            Some(json!({
                "id": id,
                "fromId": ids.first().cloned().unwrap_or_default(),
                "fromName": profile.map(profile_name).unwrap_or_default(),
                "self": ids.iter().any(|i| i == self_id),
                "text": text,
                "createdTime": event.get("createdAt").and_then(Value::as_i64).unwrap_or(0),
                "attachments": attachments,
            }))
        })
        .collect();
    out.sort_by_key(|m| m["createdTime"].as_i64().unwrap_or(0));
    if out.len() > MAX_MESSAGES {
        out.drain(..out.len() - MAX_MESSAGES);
    } // keep the newest 50, still oldest-first
    out
}

/// Extracts the created event id from a send response; None when the shape is unknown.
fn parse_send_response(body: &Value) -> Option<String> {
    let value = body
        .get("value")
        .or_else(|| body.get("data"))
        .unwrap_or(body);
    let urn = value
        .get("eventUrn")
        .or_else(|| value.get("entityUrn"))
        .and_then(Value::as_str)?;
    let id = clean(urn_tail(urn), 256, false);
    (!id.is_empty()).then_some(id)
}

fn normalise_text(text: &str) -> Result<String, String> {
    let text = text.trim();
    if text.is_empty() {
        return Err("Nội dung tin nhắn đang trống.".into());
    }
    if text.chars().count() > MAX_TEXT_CHARS {
        return Err("Tin nhắn dài quá 3000 ký tự.".into());
    }
    Ok(text.to_owned())
}

fn registry_upsert(mut accounts: Vec<Value>, account: Value) -> Result<Vec<Value>, String> {
    let id = account["id"].as_str().unwrap_or_default().to_owned();
    match accounts
        .iter_mut()
        .find(|a| a["id"].as_str() == Some(id.as_str()))
    {
        Some(existing) => *existing = account,
        None => {
            if accounts.len() >= MAX_ACCOUNTS {
                return Err(
                    "Đã đạt tối đa 5 tài khoản LinkedIn. Hãy gỡ bớt tài khoản trước.".into(),
                );
            }
            accounts.push(account);
        }
    }
    Ok(accounts)
}

fn parse_registry(bytes: &[u8]) -> Vec<Value> {
    let Ok(Value::Array(items)) = serde_json::from_slice::<Value>(bytes) else {
        return vec![];
    };
    items.iter().filter_map(|a| {
        let id = a.get("id").and_then(Value::as_str).filter(|id| vault::valid_account_id(id))?;
        Some(json!({"id": id, "name": clean(a.get("name").and_then(Value::as_str).unwrap_or(id), 200, false)}))
    }).take(MAX_ACCOUNTS).collect()
}

// ---------- registry file ----------

fn data_root() -> Result<PathBuf, String> {
    // Same directory as Tauri's app_data_dir, so accounts saved by the desktop app stay visible.
    Ok(dirs::data_dir()
        .ok_or_else(|| "Không tìm được thư mục dữ liệu.".to_owned())?
        .join("app.luminaveyra.desktop"))
}

fn registry_path(root: &Path) -> Result<PathBuf, String> {
    Ok(crate::zalo::cache::prepare_authority_dir(root)?.join("linkedin-accounts.json"))
}

/// Serialises registry changes across threads and processes (the HTTP service and the one-shot browser sign-in).
fn lock_registry<T>(
    path: &Path,
    failure: &str,
    work: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let _guard = REGISTRY_LOCK.lock().map_err(|_| failure.to_owned())?;
    let file = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(path.with_extension("lock"))
        .map_err(|_| failure.to_owned())?;
    fs2::FileExt::lock_exclusive(&file).map_err(|_| failure.to_owned())?;
    work() // the file lock is released when `file` is dropped
}

fn read_registry(path: &Path) -> Result<Vec<Value>, String> {
    match std::fs::read(path) {
        Ok(bytes) if bytes.len() <= 256 * 1024 => Ok(parse_registry(&bytes)),
        Ok(_) => Err("Danh sách tài khoản đã lưu không hợp lệ.".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(_) => Err("Không đọc được danh sách tài khoản đã lưu.".into()),
    }
}

fn write_registry(path: &Path, accounts: &[Value]) -> Result<(), String> {
    let bytes = serde_json::to_vec(accounts)
        .map_err(|_| "Không lưu được danh sách tài khoản.".to_owned())?;
    let temp = path.with_extension("json.tmp");
    #[cfg(unix)]
    let written = {
        use std::{io::Write, os::unix::fs::OpenOptionsExt};
        std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&temp)
            .and_then(|mut f| f.write_all(&bytes))
    };
    #[cfg(not(unix))]
    let written = std::fs::write(&temp, &bytes);
    written
        .and_then(|_| std::fs::rename(&temp, path))
        .map_err(|_| "Không lưu được danh sách tài khoản.".to_owned())
}

// ---------- network (small, separable) ----------

async fn voyager_call(
    cookies: &(String, String),
    url: reqwest::Url,
    body: Option<&Value>,
    net_error: &str,
) -> Result<Value, String> {
    use reqwest::header::{
        HeaderValue, ACCEPT as H_ACCEPT, CONTENT_TYPE, COOKIE, USER_AGENT as H_UA,
    };
    let (li_at, jsessionid) = cookies;
    let mut cookie = HeaderValue::from_str(&format!("li_at={li_at}; JSESSIONID=\"{jsessionid}\""))
        .map_err(|_| "Cookie LinkedIn không hợp lệ.".to_owned())?;
    cookie.set_sensitive(true);
    let mut csrf = HeaderValue::from_str(jsessionid)
        .map_err(|_| "Cookie LinkedIn không hợp lệ.".to_owned())?;
    csrf.set_sensitive(true);
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(12))
        .https_only(true)
        .build()
        .map_err(|_| "Không tạo được kết nối mạng.".to_owned())?;
    let request = match body {
        Some(body) => client
            .post(url)
            .header(CONTENT_TYPE, "application/json; charset=UTF-8")
            .body(body.to_string()),
        None => client.get(url),
    };
    let response = request
        .header(COOKIE, cookie)
        .header("csrf-token", csrf)
        .header("x-restli-protocol-version", "2.0.0")
        .header(H_ACCEPT, ACCEPT)
        .header(H_UA, USER_AGENT)
        .header("x-li-lang", "vi_VN")
        .send()
        .await
        .map_err(|_| net_error.to_owned())?;
    read_voyager_response(response, net_error).await
}

async fn read_voyager_response(
    mut response: reqwest::Response,
    net_error: &str,
) -> Result<Value, String> {
    use reqwest::header::LOCATION;
    let status = response.status();
    let location = response
        .headers()
        .get(LOCATION)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    if response
        .content_length()
        .is_some_and(|n| n as usize > MAX_RESPONSE)
    {
        return Err("Phản hồi từ LinkedIn quá lớn.".into());
    }
    let mut bytes: Vec<u8> = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| net_error.to_owned())? {
        if bytes.len() + chunk.len() > MAX_RESPONSE {
            return Err("Phản hồi từ LinkedIn quá lớn.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    if !status.is_success() {
        return Err(map_http_error(status.as_u16(), location.as_deref(), &bytes));
    }
    if bytes.iter().all(u8::is_ascii_whitespace) {
        return Ok(Value::Null);
    }
    serde_json::from_slice(&bytes)
        .map_err(|_| "LinkedIn trả về dữ liệu không đúng định dạng.".to_owned())
}

fn session(account_id: &str) -> Result<(String, String), String> {
    if !vault::valid_account_id(account_id) {
        return Err("ID tài khoản LinkedIn không hợp lệ.".into());
    }
    vault::load(account_id)?.ok_or_else(|| "Chưa kết nối tài khoản LinkedIn này.".to_owned())
}

fn origin_token() -> Result<String, String> {
    let mut buf = [0u8; 16];
    getrandom::fill(&mut buf).map_err(|_| "Không tạo được mã tin nhắn.".to_owned())?;
    Ok(buf.iter().map(|b| format!("{b:02x}")).collect())
}

// ---------- commands ----------

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NoInput {}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ConnectInput {
    li_at: String,
    jsessionid: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AccountInput {
    account_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ConversationInput {
    account_id: String,
    conversation_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SendInput {
    account_id: String,
    conversation_id: String,
    text: String,
}

fn parse<T: serde::de::DeserializeOwned>(input: Value) -> Result<T, String> {
    serde_json::from_value(input).map_err(|_| "Yêu cầu LinkedIn không hợp lệ.".to_owned())
}

pub async fn command(name: &str, input: Value) -> Result<Value, String> {
    let handle = lumina_protocol::service_handler(ROUTES, name)
        .ok_or_else(|| "Yêu cầu LinkedIn không hợp lệ.".to_owned())?;
    handle(input).await
}

pub fn supports(name: &str) -> bool {
    lumina_protocol::service_handler(ROUTES, name).is_some()
}

const ROUTES: lumina_protocol::ServiceRoutes<Value> = &[
    ("linkedin_connect", |args| {
        Box::pin(handle_linkedin_connect(args))
    }),
    ("linkedin_accounts", |args| {
        Box::pin(handle_linkedin_accounts(args))
    }),
    ("linkedin_forget", |args| {
        Box::pin(handle_linkedin_forget(args))
    }),
    ("linkedin_conversations", |args| {
        Box::pin(handle_linkedin_conversations(args))
    }),
    ("linkedin_messages", |args| {
        Box::pin(handle_linkedin_messages(args))
    }),
    ("linkedin_send", |args| Box::pin(handle_linkedin_send(args))),
];

async fn handle_linkedin_connect(input: Value) -> Result<Value, String> {
    connect(parse(input)?).await
}

async fn handle_linkedin_accounts(input: Value) -> Result<Value, String> {
    parse::<NoInput>(input)?;
    accounts(&data_root()?)
}

async fn handle_linkedin_forget(input: Value) -> Result<Value, String> {
    let input: AccountInput = parse(input)?;
    forget(&data_root()?, &input.account_id).map(|()| Value::Null)
}

async fn handle_linkedin_conversations(input: Value) -> Result<Value, String> {
    conversations(parse::<AccountInput>(input)?.account_id).await
}

async fn handle_linkedin_messages(input: Value) -> Result<Value, String> {
    messages(parse(input)?).await
}

async fn handle_linkedin_send(input: Value) -> Result<Value, String> {
    send(parse(input)?).await
}

/// `lumina linkedin-connect`: the desktop's native sign-in window passes the cookies it read as one JSON line on stdin,
/// so they never reach the webview. Prints one JSON line, `{"data": account}` or `{"error": message}`.
pub fn connect_from_stdin() -> Result<(), String> {
    use std::io::{BufRead, Read};
    let mut line = String::new();
    std::io::BufReader::new(std::io::stdin().lock().take(8 * 1024))
        .read_line(&mut line)
        .map_err(|_| "Không đọc được phiên LinkedIn.".to_owned())?;
    let input = serde_json::from_str(&line).map_err(|_| "Cookie LinkedIn không hợp lệ.".to_owned());
    let result = input.and_then(|input| {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|_| "Không tạo được kết nối mạng.".to_owned())?;
        runtime.block_on(connect(input))
    });
    let output = match result {
        Ok(data) => json!({"data": data}),
        Err(error) => json!({"error": error}),
    };
    println!("{output}");
    Ok(())
}

async fn connect(input: ConnectInput) -> Result<Value, String> {
    let li_at = input.li_at.trim().to_owned();
    if !vault::valid_li_at(&li_at) {
        return Err("Cookie li_at không hợp lệ.".into());
    }
    let jsessionid = vault::normalise_jsessionid(&input.jsessionid)
        .ok_or_else(|| "Cookie JSESSIONID không hợp lệ (dạng ajax:số).".to_owned())?;
    let cookies = (li_at, jsessionid);
    let body = voyager_call(&cookies, voyager_url(&path_me(), &[])?, None, NET_ERROR).await?;
    let account = parse_me(&body)?;
    let id = account["id"].as_str().unwrap_or_default().to_owned();
    let path = registry_path(&data_root()?)?;
    lock_registry(
        &path,
        "Không lưu được danh sách tài khoản.",
        || {
            let existing = read_registry(&path)?;
            let known = existing
                .iter()
                .any(|a| a["id"].as_str() == Some(id.as_str()));
            let updated = registry_upsert(existing, account.clone())?;
            vault::save(&id, &cookies.0, &cookies.1)?;
            if let Err(e) = write_registry(&path, &updated) {
                if !known {
                    let _ = vault::remove(&id);
                }
                return Err(e);
            }
            Ok(())
        },
    )?;
    Ok(account)
}

fn accounts(root: &Path) -> Result<Value, String> {
    let path = registry_path(root)?;
    lock_registry(
        &path,
        "Không đọc được danh sách tài khoản.",
        || Ok(Value::Array(read_registry(&path)?)),
    )
}

fn forget(root: &Path, account_id: &str) -> Result<(), String> {
    if !vault::valid_account_id(account_id) {
        return Err("ID tài khoản LinkedIn không hợp lệ.".into());
    }
    let path = registry_path(root)?;
    lock_registry(&path, "Không xóa được tài khoản.", || {
        vault::remove(account_id)?;
        let remaining: Vec<Value> = read_registry(&path)?
            .into_iter()
            .filter(|a| a["id"].as_str() != Some(account_id))
            .collect();
        write_registry(&path, &remaining)
    })
}

async fn conversations(account_id: String) -> Result<Value, String> {
    let cookies = session(&account_id)?;
    let (path, query) = path_conversations();
    let body = voyager_call(&cookies, voyager_url(&path, &query)?, None, NET_ERROR).await?;
    Ok(Value::Array(parse_conversations(&body, &account_id)))
}

async fn messages(input: ConversationInput) -> Result<Value, String> {
    let ConversationInput {
        account_id,
        conversation_id,
    } = input;
    if !valid_conversation_id(&conversation_id) {
        return Err("Mã cuộc trò chuyện không hợp lệ.".into());
    }
    let cookies = session(&account_id)?;
    let (path, query) = path_events(&conversation_id);
    let body = voyager_call(&cookies, voyager_url(&path, &query)?, None, NET_ERROR).await?;
    Ok(Value::Array(parse_messages(&body, &account_id)))
}

async fn send(input: SendInput) -> Result<Value, String> {
    let SendInput {
        account_id,
        conversation_id,
        text,
    } = input;
    if !valid_conversation_id(&conversation_id) {
        return Err("Mã cuộc trò chuyện không hợp lệ.".into());
    }
    let text = normalise_text(&text)?;
    let cookies = session(&account_id)?;
    let token = origin_token()?;
    let (path, query) = path_send(&conversation_id);
    // No automatic retry: a failed request may already have reached LinkedIn.
    let body = voyager_call(
        &cookies,
        voyager_url(&path, &query)?,
        Some(&send_payload(&text, &token)),
        SEND_NET_ERROR,
    )
    .await?;
    // A 2xx means LinkedIn accepted the message; if the response shape is unknown, fall back to our own origin token as the id.
    Ok(json!({"messageId": parse_send_response(&body).unwrap_or(token)}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn me_sample() -> Value {
        serde_json::from_str(r#"{"data":{"$type":"com.linkedin.voyager.common.Me","plainId":1234,"*miniProfile":"urn:li:fs_miniProfile:ACoAAB1x_-9"},
          "included":[{"$type":"com.linkedin.voyager.identity.shared.MiniProfile","entityUrn":"urn:li:fs_miniProfile:ACoAAB1x_-9","publicIdentifier":"an-nguyen","firstName":"An","lastName":"Nguyễn"}]}"#).unwrap()
    }

    fn inbox_sample() -> Value {
        serde_json::from_str(r#"{"data":{"*elements":["urn:li:fs_conversation:2-AAA=="]},"included":[
          {"entityUrn":"urn:li:fs_miniProfile:ACoAAB1x_-9","publicIdentifier":"an-nguyen","firstName":"An","lastName":"Nguyễn"},
          {"entityUrn":"urn:li:fs_miniProfile:ACoAAOther","publicIdentifier":"binh-tran","firstName":"Bình","lastName":"Trần"},
          {"entityUrn":"urn:li:fs_messagingMember:(2-AAA==,ACoAAB1x_-9)","*miniProfile":"urn:li:fs_miniProfile:ACoAAB1x_-9"},
          {"entityUrn":"urn:li:fs_messagingMember:(2-AAA==,ACoAAOther)","*miniProfile":"urn:li:fs_miniProfile:ACoAAOther"},
          {"entityUrn":"urn:li:fs_event:(2-AAA==,2-E1)","createdAt":1714558830000,"eventContent":{"com.linkedin.voyager.messaging.event.MessageEvent":{"body":"Xin chào\u0007"}}},
          {"entityUrn":"urn:li:fs_conversation:2-AAA==","lastActivityAt":1714558830000,"read":false,"unreadCount":2,
           "*participants":["urn:li:fs_messagingMember:(2-AAA==,ACoAAB1x_-9)","urn:li:fs_messagingMember:(2-AAA==,ACoAAOther)"],"*events":["urn:li:fs_event:(2-AAA==,2-E1)"]},
          {"entityUrn":"urn:li:fs_conversation:2-BBB==","lastActivityAt":1714558990000,"read":true,"participants":[]},
          {"entityUrn":"urn:li:fs_conversation:bad/id","lastActivityAt":5}
        ]}"#).unwrap()
    }

    #[test]
    fn url_is_pinned_and_ids_validated() {
        let (p, q) = path_conversations();
        let url = voyager_url(&p, &q).unwrap();
        assert_eq!(url.as_str(), "https://www.linkedin.com/voyager/api/messaging/conversations?keyVersion=LEGACY_INBOX&count=40");
        assert_eq!(
            voyager_url(&path_me(), &[]).unwrap().host_str(),
            Some("www.linkedin.com")
        );
        let (p, q) = path_send("2-AB_c=-");
        assert_eq!(voyager_url(&p, &q).unwrap().as_str(), "https://www.linkedin.com/voyager/api/messaging/conversations/2-AB_c=-/events?action=create");
        assert!(voyager_url("/other", &[]).is_err());
        assert!(valid_conversation_id("2-ZmI3Yz=="));
        for bad in ["", "a/b", "a?x=1", "a#b", "a b", "..", "a%2f"] {
            assert!(!valid_conversation_id(bad), "{bad}");
        }
        assert!(!valid_conversation_id("a/../b"));
        assert!(!valid_conversation_id(&"a".repeat(129)));
    }

    #[test]
    fn errors_map_to_vietnamese() {
        assert!(map_http_error(401, None, b"").contains("hết hạn"));
        assert!(map_http_error(403, None, b"{}").contains("hết hạn"));
        assert!(
            map_http_error(302, Some("https://www.linkedin.com/uas/login"), b"")
                .contains("hết hạn")
        );
        assert!(map_http_error(
            302,
            Some("https://www.linkedin.com/checkpoint/challenge/abc"),
            b""
        )
        .contains("trình duyệt"));
        assert!(
            map_http_error(403, None, b"{\"message\":\"CHECKPOINT required\"}")
                .contains("trình duyệt")
        );
        assert!(map_http_error(999, None, b"").contains("trình duyệt"));
        assert!(map_http_error(429, None, b"").contains("429"));
        let other = map_http_error(500, None, b"li_at=SECRET");
        assert!(other.contains("từ chối") && !other.contains("SECRET"));
    }

    #[test]
    fn me_parsing() {
        assert_eq!(
            parse_me(&me_sample()).unwrap(),
            json!({"id": "ACoAAB1x_-9", "name": "An Nguyễn"})
        );
        let fallback: Value = serde_json::from_str(
            r#"{"included":[{"$type":"x.MiniProfile","publicIdentifier":"an"}]}"#,
        )
        .unwrap();
        assert_eq!(
            parse_me(&fallback).unwrap(),
            json!({"id": "an", "name": "an"})
        );
        assert!(parse_me(&json!({})).is_err());
        assert!(parse_me(&json!({"data": 5, "included": "x"})).is_err());
    }

    #[test]
    fn conversations_parse_sort_and_skip_bad() {
        let list = parse_conversations(&inbox_sample(), "ACoAAB1x_-9");
        assert_eq!(list.len(), 2);
        assert_eq!(list[0]["id"], "2-BBB=="); // newest first
        assert_eq!(list[0]["participantId"], "");
        assert_eq!(list[1]["id"], "2-AAA==");
        assert_eq!(list[1]["participantId"], "ACoAAOther");
        assert_eq!(list[1]["participantName"], "Bình Trần");
        assert_eq!(list[1]["snippet"], "Xin chào");
        assert_eq!(list[1]["unread"], true);
        assert_eq!(list[0]["unread"], false);
        assert!(parse_conversations(&json!({"included": 3}), "x").is_empty());
        assert!(parse_conversations(&json!(null), "x").is_empty());
    }

    #[test]
    fn messages_oldest_first_self_flag_and_no_urls() {
        let body: Value = serde_json::from_str(r#"{"included":[
          {"entityUrn":"urn:li:fs_miniProfile:ACoAAB1x_-9","firstName":"An","lastName":"N"},
          {"entityUrn":"urn:li:fs_miniProfile:ACoAAOther","firstName":"Bình","lastName":"T"},
          {"entityUrn":"urn:li:fs_messagingMember:(c,1)","*miniProfile":"urn:li:fs_miniProfile:ACoAAB1x_-9"},
          {"entityUrn":"urn:li:fs_messagingMember:(c,2)","*miniProfile":"urn:li:fs_miniProfile:ACoAAOther"},
          {"entityUrn":"urn:li:fs_event:(c,2-E2)","createdAt":2000,"*from":"urn:li:fs_messagingMember:(c,1)","eventContent":{"com.linkedin.voyager.messaging.event.MessageEvent":{"attributedBody":{"text":"Dạ vâng"}}}},
          {"entityUrn":"urn:li:fs_event:(c,2-E1)","createdAt":1000,"*from":"urn:li:fs_messagingMember:(c,2)","eventContent":{"com.linkedin.voyager.messaging.event.MessageEvent":{"body":"","attachments":[
            {"name":"a.png","mediaType":"image/png","reference":"https://media.licdn.com/x"},{"name":"b.pdf","mediaType":"application/pdf","reference":"https://media.licdn.com/y"},{}]}}},
          {"entityUrn":"urn:li:fs_event:(c,2-E3)","createdAt":3000,"eventContent":{"com.linkedin.voyager.messaging.event.ParticipantChangeEvent":{}}},
          {"entityUrn":"urn:li:fs_event:(c,2-E4)","*from":"urn:li:fs_messagingMember:(c,9)","eventContent":{"com.linkedin.voyager.messaging.event.MessageEvent":{"body":"orphan"}}}
        ]}"#).unwrap();
        let list = parse_messages(&body, "ACoAAB1x_-9");
        let ids: Vec<&str> = list.iter().map(|m| m["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["2-E4", "2-E1", "2-E2"]);
        assert_eq!(list[2]["self"], true);
        assert_eq!(list[2]["text"], "Dạ vâng");
        assert_eq!(list[1]["self"], false);
        assert_eq!(list[1]["fromName"], "Bình T");
        assert_eq!(
            list[1]["attachments"],
            json!([{"kind":"image","name":"a.png"},{"kind":"file","name":"b.pdf"},{"kind":"other","name":null}])
        );
        assert!(!serde_json::to_string(&list).unwrap().contains("https://"));
        assert!(parse_messages(&json!([]), "x").is_empty());
    }

    #[test]
    fn messages_are_capped_to_newest_50() {
        let included: Vec<Value> = (0..60).map(|i| json!({"entityUrn": format!("urn:li:fs_event:(c,e{i})"), "createdAt": i, "eventContent": {"x.MessageEvent": {"body": "t"}}})).collect();
        let list = parse_messages(&json!({"included": included}), "x");
        assert_eq!(list.len(), 50);
        assert_eq!(list[0]["createdTime"], 10);
        assert_eq!(list[49]["createdTime"], 59);
    }

    #[test]
    fn send_helpers() {
        assert_eq!(normalise_text("  hi  ").unwrap(), "hi");
        assert!(normalise_text("  ").is_err());
        assert!(normalise_text(&"a".repeat(3001)).is_err());
        assert!(normalise_text(&"a".repeat(3000)).is_ok());
        let p = send_payload("hi", "tok");
        assert_eq!(p["eventCreate"]["originToken"], "tok");
        assert_eq!(
            p["eventCreate"]["value"][MESSAGE_CREATE_KEY]["attributedBody"]["text"],
            "hi"
        );
        assert_eq!(
            parse_send_response(&json!({"value":{"eventUrn":"urn:li:fs_event:(2-A==,2-EV)"}}))
                .as_deref(),
            Some("2-EV")
        );
        assert!(parse_send_response(&Value::Null).is_none());
        assert!(parse_send_response(&json!({"value":{}})).is_none());
    }

    #[test]
    fn registry_is_capped_and_sanitised() {
        let mut list = vec![];
        for i in 0..5 {
            list = registry_upsert(list, json!({"id": format!("a{i}"), "name": "n"})).unwrap();
        }
        assert!(registry_upsert(list.clone(), json!({"id": "zz", "name": "n"})).is_err());
        assert_eq!(
            registry_upsert(list, json!({"id": "a3", "name": "new"})).unwrap()[3]["name"],
            "new"
        );
        let parsed = parse_registry(br#"[{"id":"A-1","name":"X","li_at":"secret"},{"id":"x/y"}]"#);
        assert_eq!(parsed, vec![json!({"id":"A-1","name":"X"})]);
    }

    #[test]
    fn registry_on_disk_keeps_the_desktop_location() {
        let root =
            std::env::temp_dir().join(format!("lumina-linkedin-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let path = registry_path(&root).unwrap();
        assert_eq!(
            path,
            root.join("zalo-private").join("linkedin-accounts.json")
        );
        std::fs::write(&path, br#"[{"id":"an","name":"An"}]"#).unwrap();
        assert_eq!(accounts(&root).unwrap(), json!([{"id":"an","name":"An"}]));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn commands_reject_bad_input_before_touching_secrets() {
        assert!(command("linkedin_accounts", json!({"x": 1})).await.is_err());
        assert!(command(
            "linkedin_messages",
            json!({"account_id": "a", "conversation_id": "b"})
        )
        .await
        .is_err());
        assert_eq!(
            command(
                "linkedin_connect",
                json!({"liAt": "short", "jsessionid": "ajax:1"})
            )
            .await
            .unwrap_err(),
            "Cookie li_at không hợp lệ."
        );
        assert_eq!(
            command(
                "linkedin_messages",
                json!({"accountId": "a", "conversationId": "../x"})
            )
            .await
            .unwrap_err(),
            "Mã cuộc trò chuyện không hợp lệ."
        );
        assert_eq!(
            command(
                "linkedin_send",
                json!({"accountId": "a", "conversationId": "2-A", "text": " "})
            )
            .await
            .unwrap_err(),
            "Nội dung tin nhắn đang trống."
        );
    }
}
