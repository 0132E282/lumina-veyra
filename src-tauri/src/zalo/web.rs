//! Explicitly started loopback-only development host for the Zalo service.
use std::{collections::VecDeque, net::SocketAddr, path::PathBuf, sync::{Arc, Mutex}};
use axum::{body::{Body, Bytes}, extract::{DefaultBodyLimit, State}, http::{header, HeaderMap, Method, StatusCode, Uri}, response::Response, routing::{get, post}, Router};
use serde_json::{json, Value};
use crate::zalo::LocalZaloService;

struct Events { next: u64, items: VecDeque<(u64, Value)>, active: Option<String>, connected: bool, active_first: u64 }
fn record_event(queue: &mut Events, event: Value) {
    let kind = event.get("type").and_then(Value::as_str);
    let attempt = event.get("attemptId").and_then(Value::as_str).map(str::to_owned);
    if kind == Some("login") && matches!(event.get("kind").and_then(Value::as_str), Some("started" | "restoring")) { queue.active = attempt.clone(); queue.connected = false; queue.active_first = queue.next; }
    if attempt.is_some() && attempt == queue.active {
        if kind == Some("connected") { queue.connected = true; }
        if matches!(kind, Some("stopped" | "disconnected" | "error")) { queue.active = None; queue.connected = false; }
    }
    let id = queue.next; queue.next = queue.next.saturating_add(1); queue.items.push_back((id,event));
    while queue.items.len() > 500 { queue.items.pop_front(); }
}
fn reattach_partial(events: &Events) -> bool {
    events.active.is_some() && events.items.front().is_some_and(|(id,_)| *id > events.active_first)
}
struct WebState { service: LocalZaloService, events: Arc<Mutex<Events>>, token: String, authority: String, dist: PathBuf }

fn authorized(headers: &HeaderMap, authority: &str, expected_token: &str) -> bool {
    let host = headers.get(header::HOST).and_then(|v| v.to_str().ok());
    let origin = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok());
    let token = headers.get("x-lumina-session").and_then(|v| v.to_str().ok());
    host == Some(authority) && origin == Some(format!("http://{authority}").as_str()) && token == Some(expected_token)
}
fn safe_response(status: StatusCode, body: Body, content_type: &str) -> Response {
    let mut response = Response::new(body);
    *response.status_mut() = status;
    let h = response.headers_mut();
    h.insert(header::CONTENT_TYPE, content_type.parse().unwrap());
    h.insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    h.insert(header::X_CONTENT_TYPE_OPTIONS, "nosniff".parse().unwrap());
    h.insert(header::X_FRAME_OPTIONS, "DENY".parse().unwrap());
    h.insert(header::CONTENT_SECURITY_POLICY, "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'".parse().unwrap());
    response
}
async fn api(State(state): State<Arc<WebState>>, headers: HeaderMap, body: Bytes) -> Response {
    if !authorized(&headers, &state.authority, &state.token) || headers.get(header::CONTENT_TYPE).and_then(|h| h.to_str().ok()) != Some("application/json") { return safe_response(StatusCode::FORBIDDEN, Body::empty(), "text/plain"); }
    let Ok(value) = serde_json::from_slice::<Value>(&body) else { return safe_response(StatusCode::BAD_REQUEST, Body::empty(), "text/plain") };
    let Some(command) = value.get("command").and_then(Value::as_str) else { return safe_response(StatusCode::BAD_REQUEST, Body::empty(), "text/plain") };
    let args = value.get("args").cloned().unwrap_or(json!({}));
    let result = if command == "reattach" {
        match state.events.lock() { Ok(events) => {
            let entries: Vec<_> = events.items.iter().filter(|(_, event)| event.get("attemptId").and_then(Value::as_str) == events.active.as_deref()).map(|(_, event)| event.clone()).collect();
            Ok(json!({"attemptId":events.active,"connected":events.connected,"pendingSends":state.service.has_pending_sends(),"partial":reattach_partial(&events),"events":entries,"since":events.next.saturating_sub(1)}))
        }, Err(_) => Err("Không đọc được trạng thái Zalo.".to_owned()) }
    } else if command == "events" {
        let since = args.get("since").and_then(Value::as_u64).unwrap_or(0);
        match state.events.lock() { Ok(events) => {
            let lost = since != 0 && events.items.front().is_some_and(|(id, _)| *id > since.saturating_add(1));
            Ok(json!({"lost":lost,"events":events.items.iter().filter(|(id,_)| *id > since).map(|(id,event)|json!({"id":id,"event":event})).collect::<Vec<_>>() }))
        }, Err(_) => Err("Không đọc được sự kiện Zalo.".to_owned()) }
    } else {
        let stopped_attempt = if command == "zalo_stop" { state.events.lock().ok().and_then(|events| events.active.clone()) } else { None };
        let result = state.service.command(command, &args);
        if result.is_ok() && command == "zalo_stop" { if let Ok(mut events) = state.events.lock() { if events.active == stopped_attempt { events.active = None; events.connected = false; } } }
        result
    };
    let value = match result { Ok(value) => json!({"ok":true,"data":value}), Err(message) => json!({"ok":false,"error":message}) };
    safe_response(StatusCode::OK, Body::from(value.to_string()), "application/json")
}
async fn asset(State(state): State<Arc<WebState>>, method: Method, headers: HeaderMap, uri: Uri) -> Response {
    if method != Method::GET || headers.get(header::HOST).and_then(|v| v.to_str().ok()) != Some(state.authority.as_str()) { return safe_response(StatusCode::FORBIDDEN, Body::empty(), "text/plain"); }
    if let Some(origin) = headers.get(header::ORIGIN) { if origin.to_str().ok() != Some(format!("http://{}", state.authority).as_str()) { return safe_response(StatusCode::FORBIDDEN, Body::empty(), "text/plain"); } }
    let path = uri.path();
    let relative = if path == "/" { "index.html" } else if path.starts_with("/assets/") || path.starts_with("/brand-icons/") { &path[1..] } else { return safe_response(StatusCode::NOT_FOUND, Body::empty(), "text/plain") };
    if relative.split('/').any(|part| part.is_empty() || part == "." || part == ".." || !part.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.'))) { return safe_response(StatusCode::NOT_FOUND, Body::empty(), "text/plain"); }
    let mime = if relative.ends_with(".html") { "text/html; charset=utf-8" } else if relative.ends_with(".js") { "text/javascript; charset=utf-8" } else if relative.ends_with(".css") { "text/css; charset=utf-8" } else if relative.ends_with(".svg") { "image/svg+xml" } else if relative.ends_with(".png") { "image/png" } else { return safe_response(StatusCode::NOT_FOUND, Body::empty(), "text/plain") };
    match std::fs::read(state.dist.join(relative)) { Ok(bytes) => safe_response(StatusCode::OK, Body::from(bytes), mime), Err(_) => safe_response(StatusCode::NOT_FOUND, Body::empty(), "text/plain") }
}

pub async fn run() -> Result<(), String> {
    if !cfg!(debug_assertions) { return Err("Dịch vụ Zalo web chưa hỗ trợ bản phát hành.".into()); }
    let root = dirs::data_dir().ok_or("Không tìm được thư mục dữ liệu.")?.join("app.luminaveyra.desktop");
    let events = Arc::new(Mutex::new(Events { next: 1, items: VecDeque::new(), active: None, connected: false, active_first: 0 }));
    let output = Arc::clone(&events);
    let service = LocalZaloService::new(root, Arc::new(move |event| { if let Ok(mut queue) = output.lock() { record_event(&mut queue, event); } }))?;
    let mut random = [0u8; 32]; getrandom::fill(&mut random).map_err(|_| "Không tạo được phiên web an toàn.")?;
    let token: String = random.iter().map(|b| format!("{b:02x}")).collect();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.map_err(|_| "Không mở được dịch vụ cục bộ.")?;
    let addr: SocketAddr = listener.local_addr().map_err(|_| "Không xác định được địa chỉ dịch vụ.")?;
    let authority = addr.to_string();
    let state = Arc::new(WebState { service, events, token: token.clone(), authority: authority.clone(), dist: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../dist") });
    let app = Router::new().route("/api/zalo", post(api)).fallback(get(asset)).layer(DefaultBodyLimit::max(7_500_000)).with_state(state);
    eprintln!("Mở trên máy này: http://{authority}/#zalo-session={token}");
    axum::serve(listener, app).await.map_err(|_| "Dịch vụ Zalo cục bộ đã dừng.".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reattach_marks_truncated_live_attempt_partial() {
        let mut queue = Events { next: 1, items: VecDeque::new(), active: None, connected: false, active_first: 0 };
        record_event(&mut queue, json!({"type":"login","kind":"started","attemptId":"one"}));
        record_event(&mut queue, json!({"type":"connected","attemptId":"one"}));
        assert!(queue.connected && !reattach_partial(&queue));
        for _ in 0..500 { record_event(&mut queue, json!({"type":"message","attemptId":"one"})); }
        assert!(reattach_partial(&queue));
        record_event(&mut queue, json!({"type":"disconnected","attemptId":"one"}));
        assert!(queue.active.is_none() && !reattach_partial(&queue));
    }
    #[test]
    fn api_requires_exact_host_origin_and_session() {
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, "127.0.0.1:42301".parse().unwrap());
        headers.insert(header::ORIGIN, "http://127.0.0.1:42301".parse().unwrap());
        headers.insert("x-lumina-session", "test-session".parse().unwrap());
        assert!(authorized(&headers, "127.0.0.1:42301", "test-session"));
        for origin in ["http://localhost:42301", "http://evil.invalid", "null"] { headers.insert(header::ORIGIN, origin.parse().unwrap()); assert!(!authorized(&headers, "127.0.0.1:42301", "test-session")); }
        headers.insert(header::ORIGIN, "http://127.0.0.1:42301".parse().unwrap());
        assert!(!authorized(&headers, "127.0.0.1:42301", "other"));
        headers.insert(header::HOST, "localhost:42301".parse().unwrap());
        assert!(!authorized(&headers, "127.0.0.1:42301", "test-session"));
        headers.remove(header::ORIGIN);
        assert!(!authorized(&headers, "127.0.0.1:42301", "test-session"));
    }
}
