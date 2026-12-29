//! Optional HTTP API for the personal Messenger accounts (`?account=` is a Facebook account id or slot id; none means the first account), bound to 127.0.0.1 and guarded by a random bearer token.
//! It is off until the user turns it on; the token lives only in memory and changes every time the API is started.
use axum::{
    body::Body,
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        DefaultBodyLimit, Path, Query, Request, State,
    },
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

const DEFAULT_PORT: u16 = 47891;
/// Largest file the API accepts (decoded) and the JSON body that carries it as base64.
const MAX_FILE_BYTES: usize = 5 * 1024 * 1024;
const MAX_UPLOAD_BODY: usize = 7_500_000;
static SYNC: Mutex<BTreeMap<String, (bool, usize, usize)>> = Mutex::new(BTreeMap::new()); // by slot: running, done, total
const MAX_SOCKETS: usize = 8;
static SOCKETS: AtomicUsize = AtomicUsize::new(0);
/// Origins of the app's own webview (macOS/Linux, Windows, dev server); no other web page may call the API.
const ALLOWED_ORIGINS: [&str; 4] = [
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
    "http://127.0.0.1:5173",
];

struct Running {
    task: tokio::task::JoinHandle<()>,
    port: u16,
    token: String,
}
static RUNNING: Mutex<Option<Running>> = Mutex::new(None);

#[derive(Clone)]
struct Api {
    token: Arc<String>,
    port: u16,
    open_lock: Arc<tokio::sync::Mutex<()>>,
}

type Reply = (StatusCode, Json<Value>);
fn fail(status: StatusCode, message: &str) -> Reply {
    (status, Json(json!({ "error": message })))
}

fn same_secret(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |acc, (x, y)| acc | (x ^ y))
            == 0
}

fn host_ok(headers: &HeaderMap, port: u16) -> bool {
    let host = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    host == format!("127.0.0.1:{port}") || host == format!("localhost:{port}")
}

fn allowed_origin(headers: &HeaderMap) -> Option<String> {
    headers
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .filter(|o| {
            ALLOWED_ORIGINS.contains(o) || (cfg!(debug_assertions) && *o == "http://127.0.0.1:5174")
        })
        .map(str::to_owned)
}

/// Rejects pages from other origins, foreign Host headers (DNS rebinding) and anything without the bearer token.
fn check_request(headers: &HeaderMap, token: &str, port: u16) -> Result<(), StatusCode> {
    if headers.contains_key(header::ORIGIN) && allowed_origin(headers).is_none() {
        return Err(StatusCode::FORBIDDEN);
    }
    if !host_ok(headers, port) {
        return Err(StatusCode::FORBIDDEN);
    }
    let given = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or("");
    if given.is_empty() || !same_secret(given, token) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    Ok(())
}

fn with_cors(mut res: Response, origin: &str) -> Response {
    let h = res.headers_mut();
    if let Ok(v) = HeaderValue::from_str(origin) {
        h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, v);
    }
    h.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("authorization, content-type"),
    );
    h.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST, OPTIONS"),
    );
    h.insert(
        header::ACCESS_CONTROL_MAX_AGE,
        HeaderValue::from_static("600"),
    );
    h.insert(header::VARY, HeaderValue::from_static("Origin"));
    res
}

/// CORS for the app's own origins only. Preflights carry no token, so they are answered here and expose nothing.
async fn cors(State(api): State<Api>, req: Request<Body>, next: Next) -> Response {
    let origin = allowed_origin(req.headers());
    if req.method() == Method::OPTIONS {
        return match (origin, host_ok(req.headers(), api.port)) {
            (Some(o), true) => with_cors(StatusCode::NO_CONTENT.into_response(), &o),
            _ => StatusCode::FORBIDDEN.into_response(),
        };
    }
    let res = next.run(req).await;
    match origin {
        Some(o) => with_cors(res, &o),
        None => res,
    }
}

fn guard(api: &Api, headers: &HeaderMap) -> Result<(), Reply> {
    check_request(headers, &api.token, api.port).map_err(|s| {
        fail(
            s,
            if s == StatusCode::UNAUTHORIZED {
                "Thiếu hoặc sai token."
            } else {
                "Yêu cầu không được phép."
            },
        )
    })
}

/// The slot of the requested account. Thread ids are only meaningful inside one account, so every route resolves it first.
fn account_slot(query: &HashMap<String, String>) -> Result<String, Reply> {
    crate::messenger::resolve_personal(query.get("account").map(String::as_str)).ok_or_else(|| {
        fail(
            StatusCode::NOT_FOUND,
            "Không tìm thấy tài khoản Messenger cá nhân này.",
        )
    })
}

fn known_thread(slot: &str, id: &str) -> bool {
    crate::messenger::personal_snapshot(slot)["threads"]
        .as_array()
        .is_some_and(|l| l.iter().any(|t| t["id"] == id))
}

async fn accounts(State(api): State<Api>, headers: HeaderMap) -> Result<Json<Value>, Reply> {
    guard(&api, &headers)?;
    let list: Vec<Value> = crate::messenger::personal_accounts()
        .into_iter()
        .map(|mut a| {
            if let Some(o) = a.as_object_mut() {
                o.remove("avatar");
            }
            a
        })
        .collect();
    Ok(Json(json!({ "accounts": list })))
}

async fn threads(
    State(api): State<Api>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Result<Json<Value>, Reply> {
    guard(&api, &headers)?;
    let slot = account_slot(&query)?;
    let snap = crate::messenger::personal_snapshot(&slot);
    let list = snap["threads"].as_array().cloned().unwrap_or_default();
    if list.is_empty() {
        return Err(fail(
            StatusCode::SERVICE_UNAVAILABLE,
            "Chưa có dữ liệu: hãy mở Messenger cá nhân và đăng nhập.",
        ));
    }
    let avatars = query.get("avatars").is_some_and(|v| v == "1");
    let threads: Vec<Value> = list.iter().map(|t| {
        let mut item = json!({ "id": t["id"], "name": t["name"], "profile": t["profile"], "preview": t["preview"], "ageSeconds": t["ageSeconds"], "hasTime": t["hasTime"], "unread": t["unread"], "replied": t["replied"], "firstRequest": t["firstRequest"] == true, "group": t["group"] == true, "members": t["members"], "selfUpdate": t["selfUpdate"], "hasAvatar": t["avatar"] != "" });
        if avatars { item["avatar"] = t["avatar"].clone(); }
        item
    }).collect();
    let mut account = json!({ "id": snap["accountId"], "name": snap["name"], "slot": slot, "hasAvatar": snap["avatar"] != "" });
    if avatars {
        account["avatar"] = snap["avatar"].clone();
    }
    Ok(Json(json!({ "account": account, "threads": threads })))
}

fn selected_messages<'a>(chat: &'a Value, id: &str) -> &'a [Value] {
    if chat["id"] != id {
        return &[];
    }
    chat["messages"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
}

async fn messages(
    State(api): State<Api>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Result<Json<Value>, Reply> {
    guard(&api, &headers)?;
    if !crate::messenger::valid_thread_id(&id) {
        return Err(fail(StatusCode::BAD_REQUEST, "Mã hội thoại không hợp lệ."));
    }
    let slot = account_slot(&query)?;
    let snap = crate::messenger::personal_snapshot(&slot);
    let row = snap["threads"]
        .as_array()
        .and_then(|l| l.iter().find(|t| t["id"] == id.as_str()));
    let Some(row) = row else {
        return Err(fail(
            StatusCode::NOT_FOUND,
            "Không có hội thoại này trong danh sách.",
        ));
    };
    let selected = json!({ "id": id, "name": row["name"], "preview": row["preview"] });
    let snap_account = snap["accountId"].clone();
    let current = &snap["chat"];
    let pending = current["id"] != id.as_str();
    if pending && !query.get("passive").is_some_and(|v| v == "1") {
        let (lock, thread, slot) = (api.open_lock.clone(), id.clone(), slot.clone());
        tokio::spawn(async move {
            let _turn = lock.lock().await;
            let _ = crate::messenger::open_personal_thread(&slot, &thread);
        });
    }
    let thread = id.clone();
    let legacy = crate::messenger::legacy_slot(&slot);
    let messages = tokio::task::spawn_blocking(move || {
        let user = snap["accountId"].as_str().unwrap_or_default();
        crate::messenger::personal_history(
            user,
            &thread,
            selected_messages(&snap["chat"], &thread),
            legacy,
        )
    })
    .await
    .map_err(|_| {
        fail(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Không đọc được lịch sử hội thoại.",
        )
    })?;
    Ok(Json(
        json!({ "thread": selected, "account": { "id": snap_account, "slot": slot }, "messages": messages, "pending": pending }),
    ))
}

/// WebSocket feed for every channel: `threads` snapshots and `message` events (see feed.rs), plus `messages` for the open personal Messenger chat.
/// Browsers cannot set the Authorization header on a WebSocket, so this is for tools; the header is required.
async fn events(
    State(api): State<Api>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<Response, Reply> {
    guard(&api, &headers)?;
    if SOCKETS.fetch_add(1, Ordering::SeqCst) >= MAX_SOCKETS {
        SOCKETS.fetch_sub(1, Ordering::SeqCst);
        return Err(fail(StatusCode::TOO_MANY_REQUESTS, "Quá nhiều kết nối."));
    }
    Ok(ws.on_upgrade(|socket| async move {
        feed(socket).await;
        SOCKETS.fetch_sub(1, Ordering::SeqCst);
    }))
}

async fn send_snapshot(socket: &mut WebSocket) -> bool {
    for item in lumina_common::feed::current() {
        if socket.send(Message::Text(item.into())).await.is_err() {
            return false;
        }
    }
    true
}
async fn send_feed_event(
    socket: &mut WebSocket,
    event: Result<String, tokio::sync::broadcast::error::RecvError>,
) -> bool {
    match event {
        Ok(text) => socket.send(Message::Text(text.into())).await.is_ok(),
        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => send_snapshot(socket).await,
        Err(_) => false,
    }
}
async fn feed(mut socket: WebSocket) {
    let mut rx = lumina_common::feed::bus().subscribe();
    if !send_snapshot(&mut socket).await {
        return;
    }
    loop {
        tokio::select! {
            event = rx.recv() => { if !send_feed_event(&mut socket,event).await{return;} },
            incoming = socket.recv() => match incoming { None | Some(Err(_)) | Some(Ok(Message::Close(_))) => return, _ => {} },
        }
    }
}

/// Visits every listed conversation of one account once so its messages land in the local history. Opening a chat marks it read on Facebook.
async fn sync_thread(api: &Api, slot: &str, id: &str) {
    let _turn = api.open_lock.lock().await;
    if crate::messenger::open_personal_thread(slot, id).is_ok() {
        let started = tokio::time::Instant::now();
        while started.elapsed() < Duration::from_secs(6) {
            if crate::messenger::personal_snapshot(slot)["chat"]["id"] == id {
                break;
            }
            tokio::time::sleep(Duration::from_millis(150)).await;
        }
        tokio::time::sleep(Duration::from_millis(900)).await; // let the page report the messages it rendered
    }
}

fn update_sync_state(slot: &str, update: impl FnOnce(&mut (bool, usize, usize))) {
    if let Ok(mut states) = SYNC.lock() {
        if let Some(entry) = states.get_mut(slot) {
            update(entry);
        }
    }
}

async fn sync_start(
    State(api): State<Api>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Result<(StatusCode, Json<Value>), Reply> {
    guard(&api, &headers)?;
    let slot = account_slot(&query)?;
    let ids: Vec<String> = crate::messenger::personal_snapshot(&slot)["threads"]
        .as_array()
        .map(|l| {
            l.iter()
                .filter_map(|t| t["id"].as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    if ids.is_empty() {
        return Err(fail(
            StatusCode::SERVICE_UNAVAILABLE,
            "Chưa có dữ liệu: hãy mở Messenger cá nhân và đăng nhập.",
        ));
    }
    {
        let mut state = SYNC.lock().map_err(|_| {
            fail(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Không đọc được trạng thái đồng bộ.",
            )
        })?;
        if state.get(&slot).is_some_and(|s| s.0) {
            return Err(fail(StatusCode::CONFLICT, "Đang đồng bộ."));
        }
        state.insert(slot.clone(), (true, 0, ids.len()));
    }
    let worker = api.clone();
    let task_slot = slot.clone();
    lumina_common::host::spawn(async move {
        let slot = task_slot;
        for id in ids {
            sync_thread(&worker, &slot, &id).await;
            update_sync_state(&slot, |entry| entry.1 += 1);
        }
        update_sync_state(&slot, |entry| entry.0 = false);
    });
    Ok((
        StatusCode::ACCEPTED,
        Json(
            json!({ "accepted": true, "total": SYNC.lock().ok().and_then(|s| s.get(&slot).map(|e| e.2)).unwrap_or(0) }),
        ),
    ))
}

async fn sync_status(
    State(api): State<Api>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Result<Json<Value>, Reply> {
    guard(&api, &headers)?;
    let slot = account_slot(&query)?;
    let (running, done, total) = SYNC
        .lock()
        .ok()
        .and_then(|s| s.get(&slot).copied())
        .unwrap_or((false, 0, 0));
    Ok(Json(
        json!({ "running": running, "done": done, "total": total }),
    ))
}

#[derive(Deserialize)]
struct FileBody {
    name: String,
    data: String,
}

fn file_mime(name: &str) -> Option<&'static str> {
    const MIME_TYPES: &[(&str, &str)] = &[
        ("m4a", "audio/mp4"),
        ("gif", "image/gif"),
        ("png", "image/png"),
        ("jpg", "image/jpeg"),
        ("jpeg", "image/jpeg"),
        ("pdf", "application/pdf"),
        ("mp4", "video/mp4"),
        ("txt", "text/plain"),
    ];
    let key = name.rsplit('.').next()?.to_ascii_lowercase();
    MIME_TYPES
        .iter()
        .find_map(|&(candidate, value)| (candidate == key).then_some(value))
}

/// File names become part of a script literal and a file name in the page: keep them plain.
fn clean_file_name(name: &str) -> Option<String> {
    let base = name.rsplit(['/', '\\']).next()?.trim();
    if base.is_empty() || base.chars().count() > 120 || base.chars().any(|c| c.is_control()) {
        return None;
    }
    Some(base.to_owned())
}

async fn upload(
    State(api): State<Api>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
    Json(body): Json<FileBody>,
) -> Result<(StatusCode, Json<Value>), Reply> {
    use base64::Engine;
    guard(&api, &headers)?;
    if !crate::messenger::valid_thread_id(&id) {
        return Err(fail(StatusCode::BAD_REQUEST, "Mã hội thoại không hợp lệ."));
    }
    let slot = account_slot(&query)?;
    if !known_thread(&slot, &id) {
        return Err(fail(
            StatusCode::NOT_FOUND,
            "Không có hội thoại này trong danh sách.",
        ));
    }
    let name = clean_file_name(&body.name)
        .ok_or_else(|| fail(StatusCode::BAD_REQUEST, "Tên tệp không hợp lệ."))?;
    let mime = file_mime(&name).ok_or_else(|| {
        fail(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Chỉ gửi được tệp png, jpg, gif, pdf, txt, m4a, mp4.",
        )
    })?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(body.data.as_bytes())
        .map_err(|_| fail(StatusCode::BAD_REQUEST, "Dữ liệu tệp không hợp lệ."))?;
    if mime == "image/gif"
        && (bytes.len() > 1_048_576
            || bytes.len() < 13
            || !(bytes.starts_with(b"GIF89a") || bytes.starts_with(b"GIF87a")))
    {
        return Err(fail(
            StatusCode::BAD_REQUEST,
            "GIF không hợp lệ hoặc vượt quá 1 MB.",
        ));
    }
    if matches!(mime, "audio/mp4" | "video/mp4") && (bytes.len() < 12 || &bytes[4..8] != b"ftyp") {
        return Err(fail(StatusCode::BAD_REQUEST, "Tệp MP4 không hợp lệ."));
    }
    if bytes.is_empty() || bytes.len() > MAX_FILE_BYTES {
        return Err(fail(
            StatusCode::PAYLOAD_TOO_LARGE,
            "Tệp rỗng hoặc lớn hơn 5 MB.",
        ));
    }
    let _turn = api.open_lock.lock().await;
    crate::messenger::send_file_personal(&slot, &id, &name, mime, &body.data)
        .map_err(|e| fail(StatusCode::BAD_REQUEST, &e))?;
    Ok((StatusCode::ACCEPTED, Json(json!({ "accepted": true }))))
}

#[derive(Deserialize)]
struct SendBody {
    text: String,
    #[serde(default)]
    typing: bool,
    #[serde(default)]
    reply: Option<String>,
}

async fn send(
    State(api): State<Api>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
    Json(body): Json<SendBody>,
) -> Result<(StatusCode, Json<Value>), Reply> {
    guard(&api, &headers)?;
    if !crate::messenger::valid_thread_id(&id) {
        return Err(fail(StatusCode::BAD_REQUEST, "Mã hội thoại không hợp lệ."));
    }
    let slot = account_slot(&query)?;
    if !known_thread(&slot, &id) {
        return Err(fail(
            StatusCode::NOT_FOUND,
            "Không có hội thoại này trong danh sách.",
        ));
    }
    let _turn = api.open_lock.lock().await;
    crate::messenger::send_personal(&slot, &id, &body.text, body.typing, body.reply.as_deref())
        .await
        .map_err(|e| fail(StatusCode::BAD_REQUEST, &e))?;
    Ok((StatusCode::ACCEPTED, Json(json!({ "accepted": true }))))
}

fn status_json(port: u16, token: &str) -> Value {
    json!({ "running": true, "port": port, "token": token, "url": format!("http://127.0.0.1:{port}") })
}

pub async fn messenger_api_start() -> Result<Value, String> {
    {
        let guard = RUNNING
            .lock()
            .map_err(|_| "Không đọc được trạng thái API.".to_owned())?;
        if let Some(running) = guard.as_ref() {
            return Ok(status_json(running.port, &running.token));
        }
    }
    let listener = match tokio::net::TcpListener::bind(("127.0.0.1", DEFAULT_PORT)).await {
        Ok(l) => l,
        Err(_) => tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .map_err(|_| "Không mở được cổng cục bộ.".to_owned())?,
    };
    let port = listener
        .local_addr()
        .map_err(|_| "Không đọc được cổng cục bộ.".to_owned())?
        .port();
    let mut random = [0u8; 32];
    getrandom::fill(&mut random).map_err(|_| "Không tạo được token an toàn.".to_owned())?;
    let token: String = random.iter().map(|b| format!("{b:02x}")).collect();
    let api = Api {
        token: Arc::new(token.clone()),
        port,
        open_lock: Arc::new(tokio::sync::Mutex::new(())),
    };
    let router = Router::new()
        .route(
            lumina_config::routes().messenger_accounts.as_str(),
            get(accounts),
        )
        .route(
            lumina_config::routes().messenger_threads.as_str(),
            get(threads),
        )
        .route(
            lumina_config::routes().messenger_messages.as_str(),
            get(messages).post(send),
        )
        .route(
            lumina_config::routes().messenger_files.as_str(),
            axum::routing::post(upload).layer(DefaultBodyLimit::max(MAX_UPLOAD_BODY)),
        )
        .route(
            lumina_config::routes().messenger_sync.as_str(),
            get(sync_status).post(sync_start),
        )
        .route(
            lumina_config::routes().messenger_events.as_str(),
            get(events),
        )
        .layer(DefaultBodyLimit::max(16 * 1024))
        .layer(axum::middleware::from_fn_with_state(api.clone(), cors))
        .with_state(api);
    let task = tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    *RUNNING
        .lock()
        .map_err(|_| "Không lưu được trạng thái API.".to_owned())? = Some(Running {
        task,
        port,
        token: token.clone(),
    });
    Ok(status_json(port, &token))
}

pub fn messenger_api_stop() -> Result<(), String> {
    if let Some(running) = RUNNING
        .lock()
        .map_err(|_| "Không đọc được trạng thái API.".to_owned())?
        .take()
    {
        running.task.abort();
    }
    Ok(())
}

pub fn messenger_api_status() -> Value {
    RUNNING
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|r| status_json(r.port, &r.token)))
        .unwrap_or_else(|| json!({ "running": false }))
}

#[cfg(test)]
mod tests {
    #[test]
    fn includes_prior_sessions_only_for_the_selected_chat() {
        let chat = serde_json::json!({"id":"123","messages":[{"at":1000},{"at":2000}]});
        assert_eq!(super::selected_messages(&chat, "123").len(), 2);
        assert!(super::selected_messages(&chat, "456").is_empty());
        assert!(super::selected_messages(&serde_json::Value::Null, "123").is_empty());
    }
    use super::*;
    fn headers(host: &str, auth: Option<&str>, origin: bool) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(header::HOST, host.parse().unwrap());
        if let Some(a) = auth {
            h.insert(header::AUTHORIZATION, a.parse().unwrap());
        }
        if origin {
            h.insert(header::ORIGIN, "https://evil.example".parse().unwrap());
        }
        h
    }
    #[test]
    fn file_names_and_types_are_restricted() {
        assert_eq!(file_mime("a.gif"), Some("image/gif"));
        assert_eq!(file_mime("a.PNG"), Some("image/png"));
        assert_eq!(file_mime("voice.m4a"), Some("audio/mp4"));
        assert_eq!(file_mime("a.MP4"), Some("video/mp4"));
        assert_eq!(file_mime("a.exe"), None);
        assert_eq!(
            clean_file_name("../../x/báo cáo.pdf").as_deref(),
            Some("báo cáo.pdf")
        );
        assert!(clean_file_name("a\nb.pdf").is_none());
        assert!(clean_file_name("").is_none());
    }
    #[test]
    #[cfg(debug_assertions)]
    fn permits_configured_desktop_dev_origin() {
        let mut own = headers("127.0.0.1:5000", Some("Bearer secret"), false);
        own.insert(header::ORIGIN, "http://127.0.0.1:5174".parse().unwrap());
        assert_eq!(
            allowed_origin(&own).as_deref(),
            Some("http://127.0.0.1:5174")
        );
        assert_eq!(check_request(&own, "secret", 5000), Ok(()));
    }
    #[test]
    fn requires_token_local_host_and_no_origin() {
        assert_eq!(
            check_request(
                &headers("127.0.0.1:5000", Some("Bearer secret"), false),
                "secret",
                5000
            ),
            Ok(())
        );
        assert_eq!(
            check_request(
                &headers("localhost:5000", Some("Bearer secret"), false),
                "secret",
                5000
            ),
            Ok(())
        );
        assert_eq!(
            check_request(&headers("127.0.0.1:5000", None, false), "secret", 5000),
            Err(StatusCode::UNAUTHORIZED)
        );
        assert_eq!(
            check_request(
                &headers("127.0.0.1:5000", Some("Bearer wrong!"), false),
                "secret",
                5000
            ),
            Err(StatusCode::UNAUTHORIZED)
        );
        assert_eq!(
            check_request(&headers("127.0.0.1:5000", Some("Bearer "), false), "", 5000),
            Err(StatusCode::UNAUTHORIZED)
        );
        assert_eq!(
            check_request(
                &headers("evil.example:5000", Some("Bearer secret"), false),
                "secret",
                5000
            ),
            Err(StatusCode::FORBIDDEN)
        );
        assert_eq!(
            check_request(
                &headers("127.0.0.1:5000", Some("Bearer secret"), true),
                "secret",
                5000
            ),
            Err(StatusCode::FORBIDDEN)
        );
        let mut own = headers("127.0.0.1:5000", Some("Bearer secret"), false);
        own.insert(header::ORIGIN, "tauri://localhost".parse().unwrap());
        assert_eq!(check_request(&own, "secret", 5000), Ok(()));
        assert_eq!(allowed_origin(&own).as_deref(), Some("tauri://localhost"));
    }
}
