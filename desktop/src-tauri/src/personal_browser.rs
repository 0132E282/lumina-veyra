//! Trang Messenger/Discord cá nhân chạy trong cửa sổ chính: nửa phải khi đăng nhập, nằm ngoài khung nhìn khi chạy ngầm.
//! CLI nối thẳng vào đây qua socket chỉ người dùng này mở được.
//! Mỗi tài khoản một kho dữ liệu web riêng. Không đọc cookie hay token.
mod engine;

use engine::*;
use serde_json::{json, Value};
use std::{
    cell::RefCell,
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    os::unix::{
        fs::PermissionsExt,
        net::{UnixListener, UnixStream},
    },
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, OnceLock,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use wry::{
    dpi::{LogicalPosition, LogicalSize},
    NewWindowResponse, PermissionResponse, Rect, WebView, WebViewBuilder, WebViewBuilderExtDarwin,
};

const DESKTOP: f64 = 1200.0;
/// Nút đóng trên trang đang hiện; trang chạy ngầm không thấy nút này.
const CLOSE_BAR: &str = r#"(() => { if (window.top !== window) return;
const add = () => { if (!document.body || document.getElementById('lumina-close')) return;
const b = document.createElement('button'); b.id = 'lumina-close'; b.type = 'button'; b.textContent = 'Đóng';
b.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483647;padding:8px 16px;border:0;border-radius:999px;background:#1f2937;color:#fff;font:600 13px -apple-system,sans-serif;cursor:pointer';
b.onclick = () => window.ipc.postMessage('lumina-close'); document.body.appendChild(b); };
addEventListener('DOMContentLoaded', add); setInterval(add, 2000); })();"#;

/// Sàn mua sắm: báo tiêu đề trang cho nhật ký.
const TITLE_REPORT: &str = "addEventListener('load', () => window.ipc.postMessage(JSON.stringify(['lumina-navigation-title', location.href, document.title])));";

#[derive(Clone, Copy, PartialEq)]
enum Aux {
    Facebook,
    Groups,
    Post,
    Diagnostic,
}

struct Extra {
    kind: Aux,
    view: WebView,
    nonce: String,
    started: Instant,
}

struct Session {
    content: WebView,
    extras: Vec<Extra>,
    profile: Profile,
    config: Config,
    out: UnixStream,
    visible: bool,
    last_load: Instant,
}

enum Msg {
    Open(u64, Profile, Config, UnixStream),
    Event(u64, UserEvent),
    Close(u64),
    Erase(Profile, UnixStream),
    Tick,
}

thread_local! {
    static SESSIONS: RefCell<HashMap<u64, Session>> = RefCell::new(HashMap::new());
}
static QUEUE: OnceLock<mpsc::Sender<Msg>> = OnceLock::new();
static NEXT: AtomicU64 = AtomicU64::new(1);

fn post(message: Msg) {
    if let Some(queue) = QUEUE.get() {
        let _ = queue.send(message);
    }
}

/// Mở socket và luồng điều phối; mọi thao tác trên webview đều đi qua luồng chính theo thứ tự nhận.
pub fn start(app: AppHandle) {
    let Some(path) = engine::socket_path() else { return };
    let _ = std::fs::remove_file(&path);
    let _ = path.parent().map(std::fs::create_dir_all);
    let Ok(listener) = UnixListener::bind(&path) else { return };
    let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    let (sender, receiver) = mpsc::channel();
    if QUEUE.set(sender).is_err() {
        return;
    }
    keep_awake();
    std::thread::spawn(move || {
        for message in receiver {
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || handle_message(&handle, message));
        }
    });
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_secs(1));
        post(Msg::Tick);
    });
    std::thread::spawn(move || {
        for stream in listener.incoming().map_while(Result::ok) {
            std::thread::spawn(move || serve(stream));
        }
    });
}

fn reply(out: &mut UnixStream, line: &str) {
    let _ = writeln!(out, "{line}");
}

fn refuse(mut out: UnixStream, reason: &str) {
    reply(&mut out, &json!({ "type": "error", "reason": reason }).to_string());
    reply(&mut out, "exit:1");
}

/// Một kết nối: dòng đầu là tham số, dòng sau là cấu hình rồi tới lệnh.
fn serve(stream: UnixStream) {
    let Ok(out) = stream.try_clone() else { return };
    let mut lines = BufReader::new(stream).lines().map_while(Result::ok);
    let arguments: Vec<String> = lines.next().and_then(|line| serde_json::from_str(&line).ok()).unwrap_or_default();
    let Some((erasing, argument)) = profile_argument(&arguments) else { return refuse(out, "config") };
    let Some(profile) = read_profile(argument) else { return refuse(out, "config") };
    if !stores_supported() {
        return refuse(out, "profile");
    }
    if erasing {
        return post(Msg::Erase(profile, out));
    }
    let Some(config) = lines.next().and_then(|line| read_config(&line)) else { return refuse(out, "config") };
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    post(Msg::Open(id, profile, config, out));
    for line in lines {
        let command = serde_json::from_str::<Value>(&line).ok();
        if let Some(event) = command.as_ref().and_then(browser_command) {
            post(Msg::Event(id, event));
        }
    }
    post(Msg::Close(id));
}

fn handle_message(app: &AppHandle, message: Msg) {
    match message {
        Msg::Open(id, profile, config, out) => open(app, id, profile, config, out),
        Msg::Event(id, event) => command(app, id, event),
        Msg::Close(id) => close(app, id),
        Msg::Erase(profile, out) => erase_store(profile, out),
        Msg::Tick => tick(app),
    }
}

/// Cỡ cửa sổ chính theo điểm logic.
fn window_size(app: &AppHandle) -> Option<(f64, f64)> {
    let window = app.get_webview_window("main")?;
    let size = window.inner_size().ok()?.to_logical::<f64>(window.scale_factor().ok()?);
    Some((size.width, size.height))
}

/// Hiện: nửa phải cửa sổ. Ẩn: đặt ngoài khung nhìn với cỡ máy tính để trang vẫn dựng đủ danh sách.
fn place(view: &WebView, (width, height): (f64, f64), shown: bool, hidden_height: f64) {
    let (x, size) = if shown {
        (width / 2.0, LogicalSize::new(width / 2.0, height))
    } else {
        (width + 50.0, LogicalSize::new(1280.0, hidden_height))
    };
    let _ = view.set_bounds(Rect { position: LogicalPosition::new(x, 0.0).into(), size: size.into() });
    let _ = view.zoom(if shown { (width / 2.0 / DESKTOP).clamp(0.6, 1.0) } else { 1.0 });
}

/// Giao diện app thu về nửa trái khi có trang đang hiện. Chỉ làm khi trạng thái đổi, để lệnh chạy ngầm không giành bàn phím.
fn sync_layout(app: &AppHandle) {
    static SHOWING: AtomicBool = AtomicBool::new(false);
    let shown = SESSIONS.with_borrow(|all| all.values().any(|s| s.visible || !s.extras.is_empty()));
    if SHOWING.swap(shown, Ordering::Relaxed) == shown {
        return;
    }
    if shown {
        crate::side_browser::hide();
    } else {
        SESSIONS.with_borrow(|all| all.values().next().map(|s| s.content.focus_parent()));
    }
    let open = shown || crate::side_browser::is_shown();
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval(format!("document.documentElement.classList.toggle('side-open', {open})"));
    }
}

pub fn resize(width: f64, height: f64) {
    SESSIONS.with_borrow(|all| {
        for session in all.values() {
            place(&session.content, (width, height), session.visible, session.config.height);
            for extra in &session.extras {
                place(&extra.view, (width, height), true, height);
            }
        }
    });
}

fn builder(profile: &Profile) -> WebViewBuilder<'static> {
    WebViewBuilder::new()
        .with_data_store_identifier(profile.store_id)
        .with_background_throttling(wry::BackgroundThrottlingPolicy::Disabled)
        .with_permission_handler(|_| PermissionResponse::Deny)
}

fn build_content(app: &AppHandle, id: u64, profile: &Profile, config: &Config) -> Option<WebView> {
    let window = app.get_webview_window("main")?;
    let nonce = nonce()?;
    let script = format!("{BRIDGE_SHIM}\n{}", config.script.replace("__NONCE__", &nonce));
    let shop = profile.label.starts_with("shop-");
    let (hosts, popup_hosts, report_hosts) = (config.hosts.clone(), config.hosts.clone(), config.hosts.clone());
    builder(profile)
        .with_url(&config.url)
        .with_initialization_script_for_main_only(script, true)
        .with_initialization_script_for_main_only(CLOSE_BAR, true)
        .with_initialization_script_for_main_only(if shop { TITLE_REPORT } else { "" }, true)
        .with_navigation_handler(move |url| url == "about:blank" || host_allowed(&url, &hosts))
        .with_new_window_req_handler(move |url, _| {
            if host_allowed(&url, &popup_hosts) {
                post(Msg::Event(id, UserEvent::Navigation(NavigationEvent::Load(url))));
            }
            NewWindowResponse::Deny
        })
        .with_ipc_handler(move |request| {
            if request.body() == "lumina-close" {
                return post(Msg::Close(id));
            }
            let source = request.uri().to_string();
            if let Some((url, title)) = parse_navigation_title(request.body()) {
                if host_allowed(&url, &report_hosts) {
                    post(Msg::Event(id, UserEvent::Page(PageEvent::NavigationDetails { url, title })));
                }
                return;
            }
            if let Some(event) = forward_report(request.body(), &source, &nonce, &report_hosts) {
                post(Msg::Event(id, event));
            }
        })
        .build_as_child(&window)
        .ok()
}

fn open(app: &AppHandle, id: u64, profile: Profile, config: Config, mut out: UnixStream) {
    let (Some(content), Some(size)) = (build_content(app, id, &profile, &config), window_size(app)) else {
        return refuse(out, "browser");
    };
    let visible = !config.headless;
    place(&content, size, visible, config.height);
    reply(&mut out, "ready");
    SESSIONS.with_borrow_mut(|all| {
        all.insert(id, Session { content, extras: Vec::new(), profile, config, out, visible, last_load: Instant::now() })
    });
    sync_layout(app);
}

fn close(app: &AppHandle, id: u64) {
    if let Some(mut session) = SESSIONS.with_borrow_mut(|all| all.remove(&id)) {
        reply(&mut session.out, "exit:0");
        let _ = session.out.shutdown(std::net::Shutdown::Both);
        sync_layout(app);
    }
}

fn send_data(out: &mut UnixStream, kind: &str, data: String) {
    reply(out, &json!({ "type": "data", "kind": kind, "data": data }).to_string());
}

/// Nhật ký địa chỉ trang của sàn mua sắm: bỏ tham số riêng tư, cắt tiêu đề.
fn send_navigation(out: &mut UnixStream, url: &str, title: &str) {
    let url = diagnostic_url(url);
    let title: String = title.chars().filter(|c| !c.is_control()).take(120).collect();
    if !url.is_empty() {
        reply(out, &json!({ "type": "navigation", "url": url, "title": title }).to_string());
    }
}

fn command(app: &AppHandle, id: u64, event: UserEvent) {
    if let UserEvent::Window(WindowEventAction::Quit) = event {
        return close(app, id);
    }
    let Some(size) = window_size(app) else { return };
    SESSIONS.with_borrow_mut(|all| {
        let Some(session) = all.get_mut(&id) else { return };
        match event {
            UserEvent::Window(action) => {
                session.visible = matches!(action, WindowEventAction::Focus);
                place(&session.content, size, session.visible, session.config.height);
            }
            UserEvent::Page(event) => page_event(session, event),
            UserEvent::Navigation(NavigationEvent::Load(url)) => {
                let _ = session.content.load_url(&url);
            }
            UserEvent::Facebook(event) => facebook(app, id, session, event, size),
        }
    });
    sync_layout(app);
}

fn page_event(session: &mut Session, event: PageEvent) {
    match event {
        PageEvent::Eval(script) => {
            if session.content.url().is_ok_and(|url| host_allowed(&url, &session.config.hosts)) {
                let _ = session.content.evaluate_script(&script);
            }
        }
        PageEvent::Report { kind, data } => send_data(&mut session.out, &kind, data),
        PageEvent::NavigationDetails { url, title } => send_navigation(&mut session.out, &url, &title),
    }
}

fn has(session: &Session, kind: Aux) -> bool {
    session.extras.iter().any(|extra| extra.kind == kind)
}

fn take(session: &mut Session, kind: Aux, nonce: &str) -> bool {
    let before = session.extras.len();
    session.extras.retain(|extra| !(extra.kind == kind && extra.nonce == nonce));
    session.extras.len() != before
}

/// Trang phụ (xem Facebook, đọc nhóm, đăng bài, kiểm tra) hiện đè ở nửa phải, chỉ mở được facebook.com.
fn add_extra(app: &AppHandle, session: &mut Session, kind: Aux, nonce: String, size: (f64, f64), view: WebViewBuilder<'_>) -> bool {
    let Some(window) = app.get_webview_window("main") else { return false };
    let view = view
        .with_navigation_handler(|url| url == "about:blank" || host_allowed(&url, &["facebook.com".into()]))
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .build_as_child(&window);
    let Ok(view) = view else { return false };
    place(&view, size, true, size.1);
    session.extras.retain(|extra| extra.kind != kind);
    session.extras.push(Extra { kind, view, nonce, started: Instant::now() });
    true
}

fn facebook(app: &AppHandle, id: u64, session: &mut Session, event: FacebookEvent, size: (f64, f64)) {
    match event {
        FacebookEvent::OpenFacebook(url) => open_facebook(app, id, session, url, size),
        FacebookEvent::Group(event) => group_event(app, id, session, event, size),
        FacebookEvent::Post(event) => post_event(app, id, session, event, size),
        FacebookEvent::Diagnostic(event) => diagnostic_event(app, id, session, event, size),
    }
}

fn open_facebook(app: &AppHandle, id: u64, session: &mut Session, url: String, size: (f64, f64)) {
    let nonce = nonce().unwrap_or_default();
    let close = nonce.clone();
    let view = builder(&session.profile)
        .with_url(&url)
        .with_initialization_script_for_main_only(CLOSE_BAR, true)
        .with_ipc_handler(move |request| {
            if request.body() == "lumina-close" {
                post(Msg::Event(id, UserEvent::Facebook(FacebookEvent::Group(GroupEvent::GroupReport {
                    nonce: close.clone(),
                    kind: "close-facebook".into(),
                    data: String::new(),
                }))));
            }
        });
    if !add_extra(app, session, Aux::Facebook, nonce, size, view) {
        send_data(&mut session.out, "facebook-window-error", String::new());
    }
}

fn group_event(app: &AppHandle, id: u64, session: &mut Session, event: GroupEvent, size: (f64, f64)) {
    match event {
        GroupEvent::SyncFacebookGroups => sync_groups(app, id, session, size),
        GroupEvent::GroupReport { nonce, kind, data } => group_report(session, &nonce, kind, data),
    }
}

fn group_report(session: &mut Session, nonce: &str, kind: String, data: String) {
    if kind == "close-facebook" {
        take(session, Aux::Facebook, nonce);
        return;
    }
    if !session.extras.iter().any(|extra| extra.kind == Aux::Groups && extra.nonce == nonce) {
        return;
    }
    if kind != "group-sync-progress" {
        take(session, Aux::Groups, nonce);
    }
    send_data(&mut session.out, &kind, data);
}

fn sync_groups(app: &AppHandle, id: u64, session: &mut Session, size: (f64, f64)) {
    let Some(nonce) = nonce() else { return send_data(&mut session.out, "group-sync-error", "{}".into()) };
    if has(session, Aux::Groups) {
        return;
    }
    let joined = json!(lumina_desktop_config::FACEBOOK_JOINED_GROUPS).to_string();
    let reader = GROUP_READER.replace("__GROUP_NONCE__", &nonce).replace("__FACEBOOK_JOINED_GROUPS_URL__", &joined);
    let report = nonce.clone();
    let view = builder(&session.profile)
        .with_url(lumina_desktop_config::FACEBOOK_JOINED_GROUPS)
        .with_initialization_script_for_main_only(format!("{GROUP_NETWORK}\n{reader}"), true)
        .with_ipc_handler(move |request| {
            if let Some(event) = forward_group_report(request.body(), &request.uri().to_string(), &report) {
                post(Msg::Event(id, event));
            }
        });
    if !add_extra(app, session, Aux::Groups, nonce, size, view) {
        send_data(&mut session.out, "group-sync-error", r#"{"message":"Không mở được trang đọc nhóm."}"#.into());
    }
}

fn now_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(u64::MAX, |duration| duration.as_millis() as u64)
}

fn post_event(app: &AppHandle, id: u64, session: &mut Session, event: PostEvent, size: (f64, f64)) {
    match event {
        PostEvent::PublishFacebook { owner, text, nonce, expires, page_name } => {
            let now = now_millis();
            if has(session, Aux::Post) || expires <= now || expires.saturating_sub(now) > 55_000 {
                return;
            }
            let config = json!({ "owner": owner, "text": text, "nonce": nonce, "origin": "https://www.facebook.com", "expires": expires, "pageName": page_name });
            let script = PERSONAL_POST.replace("__POST_CONFIG__", &config.to_string());
            let report = nonce.clone();
            let view = builder(&session.profile)
                .with_url(lumina_desktop_config::FACEBOOK_CREATE_POST)
                .with_initialization_script_for_main_only(format!("{BRIDGE_SHIM}\n{script}"), true)
                .with_ipc_handler(move |request| {
                    if let Some(event) = forward_post_report(request.body(), &request.uri().to_string(), &report) {
                        post(Msg::Event(id, event));
                    }
                });
            add_extra(app, session, Aux::Post, nonce, size, view);
        }
        PostEvent::PostReport { nonce, state, reason } => {
            if take(session, Aux::Post, &nonce) {
                let data = json!({ "nonce": nonce, "state": state, "reason": reason }).to_string();
                send_data(&mut session.out, "personal-post-result", data);
            }
        }
    }
}

fn diagnostic_event(app: &AppHandle, id: u64, session: &mut Session, event: DiagnosticEvent, size: (f64, f64)) {
    match event {
        DiagnosticEvent::DiagnoseFacebook { owner, nonce } => {
            if has(session, Aux::Diagnostic) || has(session, Aux::Post) {
                return;
            }
            let config = json!({ "owner": owner, "nonce": nonce, "origin": "https://www.facebook.com" });
            let script = PERSONAL_DIAGNOSTIC.replace("__DIAGNOSTIC_CONFIG__", &config.to_string());
            let report = nonce.clone();
            let view = builder(&session.profile)
                .with_url(lumina_desktop_config::FACEBOOK_CREATE_POST)
                .with_initialization_script_for_main_only(format!("{BRIDGE_SHIM}\n{script}"), true)
                .with_ipc_handler(move |request| {
                    let source = request.uri().to_string();
                    if let Some(data) = parse_diagnostic_report(request.body(), &source, &report) {
                        let done = DiagnosticEvent::DiagnosticReport { nonce: report.clone(), data };
                        post(Msg::Event(id, UserEvent::Facebook(FacebookEvent::Diagnostic(done))));
                    }
                });
            add_extra(app, session, Aux::Diagnostic, nonce, size, view);
        }
        DiagnosticEvent::DiagnosticReport { nonce, data } => {
            if take(session, Aux::Diagnostic, &nonce) {
                send_data(&mut session.out, "personal-composer-diagnostic", data.to_string());
            }
        }
    }
}

/// Trang phụ quá hạn thì đóng và báo kết quả; mất mạng lúc đầu thì tải lại.
fn expire(session: &mut Session) {
    let limit = |kind| match kind {
        Aux::Diagnostic => Some(30),
        Aux::Post => Some(60),
        Aux::Groups => Some(70),
        Aux::Facebook => None,
    };
    let (expired, alive): (Vec<Extra>, Vec<Extra>) = std::mem::take(&mut session.extras)
        .into_iter()
        .partition(|extra| limit(extra.kind).is_some_and(|secs| extra.started.elapsed() > Duration::from_secs(secs)));
    session.extras = alive;
    for extra in expired {
        match extra.kind {
            Aux::Post => send_data(&mut session.out, "personal-post-result", json!({ "nonce": extra.nonce, "state": "unknown" }).to_string()),
            Aux::Groups => send_data(&mut session.out, "group-sync-error", r#"{"message":"Không đọc được trang Nhóm Facebook; hãy kiểm tra phiên và thử lại."}"#.into()),
            Aux::Facebook | Aux::Diagnostic => {}
        }
    }
    let loaded = session.content.url().is_ok_and(|url| host_allowed(&url, &session.config.hosts));
    if !loaded && session.last_load.elapsed() >= Duration::from_secs(20) {
        session.last_load = Instant::now();
        let _ = session.content.load_url(&session.config.url);
    }
}

fn tick(app: &AppHandle) {
    let extras = |all: &HashMap<u64, Session>| all.values().map(|s| s.extras.len()).sum::<usize>();
    let changed = SESSIONS.with_borrow_mut(|all| {
        let before = extras(all);
        all.values_mut().for_each(expire);
        before != extras(all)
    });
    if changed {
        sync_layout(app);
    }
}

/// Xoá kho dữ liệu web của một tài khoản (đăng xuất hẳn).
fn erase_store(profile: Profile, mut out: UnixStream) {
    use wry::WebViewExtDarwin;
    let store = profile.store_id;
    let fallback = out.try_clone();
    let listed = WebView::fetch_data_store_identifiers(move |stores| {
        if !stores.contains(&store) {
            return reply(&mut out, "exit:0");
        }
        let Ok(mut done) = out.try_clone() else { return };
        WebView::remove_data_store(&store, move |result| {
            reply(&mut done, if result.is_ok() { "exit:0" } else { "exit:1" });
        });
    });
    if let (Err(_), Ok(mut out)) = (listed, fallback) {
        reply(&mut out, "exit:1");
    }
}
