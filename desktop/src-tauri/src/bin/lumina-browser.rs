//! Lumina's own small browser for personal web accounts (Messenger, Discord): one window, a toolbar (back, forward, reload, read-only address)
//! and the page. No tabs, bookmarks or history; only the hosts named in the config can be opened.
//! argv: `<profile dir>` runs the browser, `--erase <profile dir>` deletes the account's web data store (macOS) and exits.
//! A profile dir is `<...>/personal-browser/<channel>/<slot>` with slot "default" or 32 lowercase hex digits; every slot has its own cookies and storage.
//! stdin: first line is the JSON config { url, hosts, script, mode }; later lines are JSON commands { command: "focus" | "close" | "eval", script }.
//! stdout, one JSON line each: "ready", { type: "error", reason }, { type: "data", ... } or sanitized shop navigation metadata.
//! No cookie, token or network request is read: the page script only reports what the page shows on screen, through `window.__luminaBridge`.
//! The process ends when the window is closed, on a `close` command or when stdin ends.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::Write,
    path::{Path, PathBuf},
    process::ExitCode,
    time::{Duration, Instant},
};
use tao::{
    dpi::LogicalSize as WindowSize,
    event::{Event, StartCause, WindowEvent},
    event_loop::{ControlFlow, EventLoop, EventLoopBuilder, EventLoopProxy},
    window::{Window, WindowBuilder},
};
use url::Url;
use wry::{
    dpi::{LogicalPosition, LogicalSize},
    NewWindowResponse, PermissionResponse, Rect, WebView, WebViewBuilder,
};

const KINDS: [&str; 6] = ["threads", "snapshot", "reaction", "empty", "file", "shop"];
const MAX_DATA_CHARS: usize = 3_000_000;
const MAX_MESSAGE_BYTES: usize = 12_000_000;
const TOOLBAR_HEIGHT: f64 = 40.0;
const TICK: Duration = Duration::from_secs(1);
const RETRY: Duration = Duration::from_secs(20);
const STORE_SEED: &str = "lumina-browser";
const GROUP_READER: &str = include_str!("../browser-scripts/facebook-groups.js");
const GROUP_NETWORK: &str = include_str!("../browser-scripts/facebook-groups-network.js");
const PERSONAL_POST: &str = include_str!("../browser-scripts/facebook-post.js");
const PERSONAL_DIAGNOSTIC: &str = include_str!("../browser-scripts/facebook-diagnostic.js");

/// The page's bridge: reports go to the process through the webview's IPC, tagged with the nonce only this process and the page script know.
const BRIDGE_SHIM: &str = r#"(() => {
  const post = window.ipc.postMessage.bind(window.ipc);
  const bridge = (kind, nonce, data) => { if (window.top === window) post(JSON.stringify([kind, nonce, data])); return Promise.resolve(); };
  Object.defineProperty(window, '__luminaBridge', { value: bridge, writable: false, configurable: false });
})();"#;

const TOOLBAR_HTML: &str = r##"<!doctype html><meta charset="utf-8"><style>
html, body { margin: 0; height: 100%; }
body { display: flex; align-items: center; gap: 6px; padding: 0 8px; box-sizing: border-box; border-bottom: 1px solid #d1d5db; background: #f3f4f6; color: #111827; font: 13px -apple-system, system-ui, "Segoe UI", sans-serif; user-select: none; }
button { width: 28px; height: 28px; padding: 0; display: grid; place-items: center; border: 0; border-radius: 6px; background: transparent; color: inherit; cursor: pointer; }
button svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
button:hover { background: #e5e7eb; }
#profile { white-space: nowrap; color: #4b5563; padding: 0 4px; }
#address { flex: 1; min-width: 0; height: 26px; border: 1px solid #d1d5db; border-radius: 6px; padding: 0 8px; background: #fff; color: inherit; font: inherit; }
@media (prefers-color-scheme: dark) {
  body { background: #1f2937; border-color: #374151; color: #f3f4f6; }
  button:hover { background: #374151; }
  #profile { color: #9ca3af; }
  #address { background: #111827; border-color: #374151; }
}
</style>
<button type="button" aria-label="Lùi" title="Lùi" onclick="window.ipc.postMessage('back')"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
<button type="button" aria-label="Tiến" title="Tiến" onclick="window.ipc.postMessage('forward')"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>
<button type="button" aria-label="Tải lại" title="Tải lại" onclick="window.ipc.postMessage('reload')"><svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/></svg></button>
<input id="address" type="text" readonly aria-label="Địa chỉ">
<span id="profile"></span>
<script>
window.luminaState = (url, profile) => {
  document.getElementById('address').value = url;
  document.getElementById('address').title = url;
  document.getElementById('profile').textContent = profile;
};
</script>"##;

enum UserEvent {
    Window(WindowEventAction),
    Navigation(NavigationEvent),
    Page(PageEvent),
    Facebook(FacebookEvent),
}
enum FacebookEvent {
    OpenFacebook(String),
    Group(GroupEvent),
    Post(PostEvent),
    Diagnostic(DiagnosticEvent),
}
enum WindowEventAction {
    Focus,
    Hide,
    Quit,
}
enum NavigationEvent {
    Back,
    Forward,
    Reload,
    ToolbarReady,
    Load(String),
}
enum PageEvent {
    PageLoaded,
    NavigationDetails { url: String, title: String },
    Eval(String),
    Report { kind: String, data: String },
}
enum GroupEvent {
    SyncFacebookGroups,
    GroupReaderReady(String),
    GroupReport {
        nonce: String,
        kind: String,
        data: String,
    },
}
enum PostEvent {
    PublishFacebook {
        owner: String,
        text: String,
        nonce: String,
        expires: u64,
        page_name: Option<String>,
    },
    PostReport {
        nonce: String,
        state: String,
        reason: Option<String>,
    },
}
enum DiagnosticEvent {
    DiagnoseFacebook { owner: String, nonce: String },
    DiagnosticReport { nonce: String, data: Value },
}

struct Config {
    url: String,
    hosts: Vec<String>,
    script: String,
    headless: bool,
    /// Page height while hidden.
    height: f64,
}

struct Profile {
    /// Only the systems without web data stores keep the web data in this folder.
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    dir: PathBuf,
    label: String,
    store_id: [u8; 16],
}

fn emit(line: &str) {
    let mut output = std::io::stdout().lock();
    let _ = writeln!(output, "{line}");
    let _ = output.flush();
}

fn fail(reason: &str) -> ExitCode {
    emit(&json!({ "type": "error", "reason": reason }).to_string());
    ExitCode::FAILURE
}

fn host_allowed(url: &str, hosts: &[String]) -> bool {
    let Ok(parsed) = Url::parse(url) else {
        return false;
    };
    if !matches!(parsed.scheme(), "http" | "https") {
        return false;
    }
    parsed.host_str().is_some_and(|host| {
        hosts.iter().any(|allowed| {
            host == allowed
                || host
                    .strip_suffix(allowed.as_str())
                    .is_some_and(|rest| rest.ends_with('.'))
        })
    })
}

fn facebook_destination(destination: &str) -> Option<String> {
    match destination {
        "profile" => Some(lumina_desktop_config::FACEBOOK_HOME.into()),
        "compose" => Some(lumina_desktop_config::FACEBOOK_CREATE_POST.into()),
        "groups" => Some(lumina_desktop_config::FACEBOOK_GROUPS.into()),
        _ => {
            let id = destination.strip_prefix("group:")?;
            if id.is_empty()
                || id == "."
                || id == ".."
                || id.len() > 128
                || !id
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
            {
                return None;
            }
            Some(format!("{}{id}/", lumina_desktop_config::FACEBOOK_GROUPS))
        }
    }
}

fn valid_slot(slot: &str) -> bool {
    slot == "default"
        || (slot.len() == 32
            && slot
                .bytes()
                .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f')))
}

fn valid_channel(channel: &str) -> bool {
    !channel.is_empty()
        && channel.len() <= 32
        && channel
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

/// The profile argument must be exactly `<...>/personal-browser/<channel>/<slot>`; anything else is refused.
fn read_profile(argument: &str) -> Option<Profile> {
    let dir = PathBuf::from(argument);
    let name_of = |path: &Path| {
        path.file_name()
            .and_then(|name| name.to_str())
            .map(str::to_owned)
    };
    let slot = name_of(&dir)?;
    let channel_dir = dir.parent()?;
    let channel = name_of(channel_dir)?;
    if !valid_slot(&slot)
        || !valid_channel(&channel)
        || name_of(channel_dir.parent()?)? != "personal-browser"
    {
        return None;
    }
    let digest = Sha256::digest(format!("{STORE_SEED}:{channel}:{slot}"));
    let mut store_id = [0; 16];
    store_id.copy_from_slice(&digest[..16]);
    Some(Profile {
        label: format!("{channel} · {slot}"),
        dir,
        store_id,
    })
}

fn config_script(value: &Value) -> Option<String> {
    match value {
        Value::Null => Some(String::new()),
        Value::String(script) => Some(script.clone()),
        _ => None,
    }
}

fn read_config(line: &str) -> Option<Config> {
    let value: Value = serde_json::from_str(line).ok()?;
    let hosts: Vec<String> = value["hosts"]
        .as_array()?
        .iter()
        .map(|host| host.as_str().map(str::to_owned))
        .collect::<Option<_>>()?;
    let url = value["url"].as_str()?.to_owned();
    let headless = match value["mode"].as_str()? {
        "headless" => true,
        "headed" => false,
        _ => return None,
    };
    let script = config_script(&value["script"])?;
    if hosts.is_empty() || !host_allowed(&url, &hosts) {
        return None;
    }
    let height = value["height"]
        .as_f64()
        .unwrap_or(900.0)
        .clamp(480.0, 8000.0);
    Some(Config {
        url,
        hosts,
        script,
        headless,
        height,
    })
}

/// Separate web data stores need macOS 14 (other systems always support them); without them accounts would share cookies, so it is refused.
#[cfg(target_os = "macos")]
fn stores_supported() -> bool {
    std::process::Command::new("/usr/bin/sw_vers")
        .arg("-productVersion")
        .output()
        .ok()
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .and_then(|text| text.split('.').next()?.parse::<u32>().ok())
        .is_some_and(|major| major >= 14)
}

fn nonce() -> Option<String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).ok()?;
    Some(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// Reads stdin on its own thread; every command becomes an event of the window's loop, and the end of stdin quits.
/// A window without a menu bar has no Edit menu on macOS, so Cmd+C, Cmd+V, Cmd+X, Cmd+A and Cmd+Z reach the page only through these items.
#[cfg(target_os = "macos")]
fn install_edit_menu() {
    use muda::{Menu, PredefinedMenuItem, Submenu};
    let menu = Menu::new();
    let app = Submenu::new("Lumina", true);
    let edit = Submenu::new("Edit", true);
    let _ = app.append_items(&[
        &PredefinedMenuItem::hide(None),
        &PredefinedMenuItem::hide_others(None),
    ]);
    let _ = edit.append_items(&[
        &PredefinedMenuItem::undo(None),
        &PredefinedMenuItem::redo(None),
        &PredefinedMenuItem::separator(),
        &PredefinedMenuItem::cut(None),
        &PredefinedMenuItem::copy(None),
        &PredefinedMenuItem::paste(None),
        &PredefinedMenuItem::select_all(None),
    ]);
    let _ = menu.append_items(&[&app, &edit]);
    menu.init_for_nsapp();
    // The menu has to outlive the event loop.
    std::mem::forget(menu);
}

/// A hidden window must not be put into App Nap by macOS (timers slow down and the page stops updating).
#[cfg(target_os = "macos")]
fn keep_awake() {
    use objc2_foundation::{NSActivityOptions, NSProcessInfo, NSString};
    let activity = NSProcessInfo::processInfo().beginActivityWithOptions_reason(
        NSActivityOptions::UserInitiated,
        &NSString::from_str("Đọc tin chạy nền"),
    );
    std::mem::forget(activity);
}

fn facebook_identity(command: &Value) -> Option<(&str, &str)> {
    let owner = command["owner"].as_str()?;
    let nonce = command["nonce"].as_str()?;
    let valid_owner =
        !owner.is_empty() && owner.len() <= 30 && owner.bytes().all(|b| b.is_ascii_digit());
    let valid_nonce = nonce.len() == 32 && nonce.bytes().all(|b| b.is_ascii_hexdigit());
    (valid_owner && valid_nonce).then_some((owner, nonce))
}

fn publish_command(command: &Value) -> Option<UserEvent> {
    let (owner, nonce) = facebook_identity(command)?;
    let text = command["text"].as_str()?;
    if text.trim().is_empty() || text.encode_utf16().count() > lumina_desktop_config::publishing_limits().facebook_post_utf16 {
        return None;
    }
    let expires = command["expires"].as_u64()?;
    let page_name = command["pageName"].as_str();
    if page_name.is_some_and(|name| name.trim().is_empty() || name.chars().count() > 100) {
        return None;
    }
    Some(UserEvent::Facebook(FacebookEvent::Post(
        PostEvent::PublishFacebook {
            owner: owner.into(),
            text: text.into(),
            nonce: nonce.into(),
            expires,
            page_name: page_name.map(str::to_owned),
        },
    )))
}

fn facebook_command(name: &str, command: &Value) -> Option<UserEvent> {
    match name {
        "open_facebook" => Some(UserEvent::Facebook(FacebookEvent::OpenFacebook(
            facebook_destination(command["destination"].as_str()?)?,
        ))),
        "sync_facebook_groups" => Some(UserEvent::Facebook(FacebookEvent::Group(
            GroupEvent::SyncFacebookGroups,
        ))),
        "publish_facebook" => publish_command(command),
        "diagnose_facebook" => {
            let (owner, nonce) = facebook_identity(command)?;
            Some(UserEvent::Facebook(FacebookEvent::Diagnostic(
                DiagnosticEvent::DiagnoseFacebook {
                    owner: owner.into(),
                    nonce: nonce.into(),
                },
            )))
        }
        _ => None,
    }
}

fn browser_command(command: &Value) -> Option<UserEvent> {
    match command["command"].as_str()? {
        "close" => Some(UserEvent::Window(WindowEventAction::Quit)),
        "focus" => Some(UserEvent::Window(WindowEventAction::Focus)),
        "hide" => Some(UserEvent::Window(WindowEventAction::Hide)),
        "eval" => Some(UserEvent::Page(PageEvent::Eval(
            command["script"].as_str()?.to_owned(),
        ))),
        name => facebook_command(name, command),
    }
}

fn read_commands(proxy: EventLoopProxy<UserEvent>) {
    std::thread::spawn(move || {
        for line in std::io::stdin().lines().map_while(Result::ok) {
            let Ok(command) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            let Some(event) = browser_command(&command) else {
                continue;
            };
            if proxy.send_event(event).is_err() {
                return;
            }
        }
        let _ = proxy.send_event(UserEvent::Window(WindowEventAction::Quit));
    });
}

/// A page report: checked against the nonce, the report kinds, the size limit and the allowed hosts, then written to stdout.
fn forward_report(
    body: &str,
    source: &str,
    nonce: &str,
    hosts: &[String],
    proxy: &EventLoopProxy<UserEvent>,
) {
    if body.len() > MAX_MESSAGE_BYTES || !host_allowed(source, hosts) {
        return;
    }
    let Ok(Value::Array(parts)) = serde_json::from_str::<Value>(body) else {
        return;
    };
    let Ok([Value::String(kind), Value::String(given), Value::String(data)]) =
        <[Value; 3]>::try_from(parts)
    else {
        return;
    };
    if given != nonce
        || !KINDS.contains(&kind.as_str())
        || (data.len() > MAX_DATA_CHARS && data.chars().count() > MAX_DATA_CHARS)
    {
        return;
    }
    let _ = proxy.send_event(UserEvent::Page(PageEvent::Report { kind, data }));
}

fn forward_group_report(body: &str, source: &str, nonce: &str, proxy: &EventLoopProxy<UserEvent>) {
    if body.len() > 128_000 || !host_allowed(source, &["facebook.com".into()]) {
        return;
    }
    let Ok(Value::Array(parts)) = serde_json::from_str::<Value>(body) else {
        return;
    };
    let [Value::String(kind), Value::String(given), Value::String(data)] = parts.as_slice() else {
        return;
    };
    if given != nonce
        || !matches!(
            kind.as_str(),
            "group-sync-progress" | "group-sync-result" | "group-sync-error"
        )
    {
        return;
    }
    let _ = proxy.send_event(UserEvent::Facebook(FacebookEvent::Group(
        GroupEvent::GroupReport {
            nonce: nonce.to_owned(),
            kind: kind.clone(),
            data: data.clone(),
        },
    )));
}

fn parse_post_report(body: &str, source: &str, nonce: &str) -> Option<(String, Option<String>)> {
    let url = Url::parse(source).ok()?;
    if url.scheme() != "https" || url.host_str() != Some("www.facebook.com") || body.len() > 1000 {
        return None;
    }
    let Value::Array(parts) = serde_json::from_str::<Value>(body).ok()? else {
        return None;
    };
    let [Value::String(kind), Value::String(given), Value::String(data)] = parts.as_slice() else {
        return None;
    };
    if kind != "personal-post-result" || given != nonce {
        return None;
    }
    let value = serde_json::from_str::<Value>(data).ok()?;
    let state = value["state"]
        .as_str()
        .filter(|state| matches!(*state, "failed" | "unknown" | "published"))?;
    let reason = value["reason"]
        .as_str()
        .filter(|reason| {
            matches!(
                *reason,
                "page"
                    | "identity"
                    | "editor"
                    | "author"
                    | "author_mismatch"
                    | "editor_not_empty"
                    | "insert"
                    | "content"
                    | "button"
                    | "other"
                    | "clicked"
                    | "reloaded"
                    | "press_error"
                    | "confirmed"
            )
        })
        .map(str::to_owned);
    Some((state.to_owned(), reason))
}

fn forward_post_report(body: &str, source: &str, nonce: &str, proxy: &EventLoopProxy<UserEvent>) {
    if let Some((state, reason)) = parse_post_report(body, source, nonce) {
        let _ = proxy.send_event(UserEvent::Facebook(FacebookEvent::Post(
            PostEvent::PostReport {
                nonce: nonce.into(),
                state,
                reason,
            },
        )));
    }
}

fn parse_diagnostic_report(body: &str, source: &str, nonce: &str) -> Option<Value> {
    let url = Url::parse(source).ok()?;
    if url.scheme() != "https" || url.host_str() != Some("www.facebook.com") || body.len() > 2000 {
        return None;
    }
    let Value::Array(parts) = serde_json::from_str::<Value>(body).ok()? else {
        return None;
    };
    let [Value::String(kind), Value::String(given), Value::String(data)] = parts.as_slice() else {
        return None;
    };
    if kind != "personal-composer-diagnostic" || given != nonce {
        return None;
    }
    let value = serde_json::from_str::<Value>(data).ok()?;
    let options: Vec<&str> = value["options"]
        .as_array()?
        .iter()
        .filter_map(Value::as_str)
        .filter(|code| {
            matches!(
                *code,
                "audience" | "ai" | "groups" | "monetization" | "story" | "boost" | "schedule"
            )
        })
        .collect();
    Some(
        json!({ "page": value["page"].as_bool()?, "identity": value["identity"].as_bool()?, "editor": value["editor"].as_bool()?, "author": value["author"].as_bool()?, "options": options }),
    )
}

/// macOS and Windows put the webviews straight into the window; Linux (GTK) needs a container for them.
#[cfg(any(target_os = "windows", target_os = "macos"))]
type Surface = ();
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
type Surface = gtk::Fixed;

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn attach(
    builder: WebViewBuilder<'_>,
    window: &Window,
    _surface: &Surface,
) -> wry::Result<WebView> {
    builder.build_as_child(window)
}
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn attach(
    builder: WebViewBuilder<'_>,
    _window: &Window,
    surface: &Surface,
) -> wry::Result<WebView> {
    use wry::WebViewBuilderExtUnix;
    builder.build_gtk(surface)
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn surface_of(_window: &Window) -> Surface {}
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn surface_of(window: &Window) -> Surface {
    use gtk::prelude::*;
    use tao::platform::unix::WindowExtUnix;
    let fixed = gtk::Fixed::new();
    if let Some(vbox) = window.default_vbox() {
        vbox.pack_start(&fixed, true, true, 0);
    }
    fixed.show_all();
    fixed
}

fn layout(window: &Window, toolbar: &WebView, content: &WebView) {
    let size = window.inner_size().to_logical::<f64>(window.scale_factor());
    let _ = toolbar.set_bounds(Rect {
        position: LogicalPosition::new(0.0, 0.0).into(),
        size: LogicalSize::new(size.width, TOOLBAR_HEIGHT).into(),
    });
    let _ = content.set_bounds(Rect {
        position: LogicalPosition::new(0.0, TOOLBAR_HEIGHT).into(),
        size: LogicalSize::new(size.width, (size.height - TOOLBAR_HEIGHT).max(0.0)).into(),
    });
}

fn show_state(toolbar: &WebView, url: &str, label: &str) {
    if let (Ok(url), Ok(label)) = (serde_json::to_string(url), serde_json::to_string(label)) {
        let _ = toolbar.evaluate_script(&format!(
            "window.luminaState&&window.luminaState({url},{label})"
        ));
    }
}

fn diagnostic_url(value: &str) -> String {
    let Ok(mut url) = Url::parse(value) else {
        return String::new();
    };
    if !matches!(url.scheme(), "http" | "https") {
        return String::new();
    }
    let tracking_id = url
        .query_pairs()
        .find(|(key, _)| key == "tracking_id")
        .map(|(_, value)| value.into_owned())
        .filter(|value| {
            value.len() <= 128
                && value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        });
    let _ = url.set_username("");
    let _ = url.set_password(None);
    url.set_query(None);
    url.set_fragment(None);
    if let Some(tracking_id) = tracking_id {
        url.query_pairs_mut()
            .append_pair("tracking_id", &tracking_id);
    }
    url.to_string()
}

fn emit_navigation(url: &str, title: &str) {
    let url = diagnostic_url(url);
    if url.is_empty() {
        return;
    }
    let title: String = title
        .chars()
        .filter(|character| !character.is_control())
        .take(120)
        .collect();
    emit(&json!({ "type": "navigation", "url": url, "title": title }).to_string());
}

fn request_navigation_details(content: &WebView) {
    let _ = content.evaluate_script("window.ipc.postMessage(JSON.stringify(['lumina-navigation-title', location.href, document.title]))");
}

/// Tin hỏi tiêu đề trang (chỉ cho nhật ký sàn). Nhìn đầu chuỗi trước để báo cáo lớn không bị đọc JSON hai lần.
fn parse_navigation_title(body: &str) -> Option<(String, String)> {
    if body.len() > 16_000 || !body.starts_with(r#"["lumina-navigation-title","#) {
        return None;
    }
    let (_, url, title) = serde_json::from_str::<(String, String, String)>(body).ok()?;
    Some((url, title))
}

fn run(profile: Profile, config: Config) -> Result<(), &'static str> {
    let nonce = nonce().ok_or("system")?;
    #[cfg_attr(not(target_os = "macos"), allow(unused_mut))]
    let mut event_loop: EventLoop<UserEvent> = EventLoopBuilder::with_user_event().build();
    // A background browser has no window to show, so it has no Dock icon either.
    #[cfg(target_os = "macos")]
    if config.headless {
        use tao::platform::macos::{ActivationPolicy, EventLoopExtMacOS};
        event_loop.set_activation_policy(ActivationPolicy::Accessory);
        keep_awake();
    }
    #[cfg(target_os = "macos")]
    if !config.headless {
        install_edit_menu();
    }
    let proxy = event_loop.create_proxy();
    // A hidden window has no screen size, so it gets a desktop-sized page; otherwise the chat list layout collapses.
    let window = WindowBuilder::new()
        .with_title(format!("Lumina · {}", profile.label))
        .with_visible(!config.headless)
        .with_inner_size(WindowSize::new(
            1280.0,
            if config.headless {
                config.height
            } else {
                900.0
            },
        ))
        .with_min_inner_size(WindowSize::new(640.0, 480.0))
        .build(&event_loop)
        .map_err(|_| "browser")?;
    let surface = surface_of(&window);

    let toolbar_proxy = proxy.clone();
    let page_proxy = proxy.clone();
    let toolbar_builder = WebViewBuilder::new()
        .with_html(TOOLBAR_HTML)
        .with_ipc_handler(move |request| {
            let event = match request.body().as_str() {
                "back" => UserEvent::Navigation(NavigationEvent::Back),
                "forward" => UserEvent::Navigation(NavigationEvent::Forward),
                "reload" => UserEvent::Navigation(NavigationEvent::Reload),
                _ => return,
            };
            let _ = toolbar_proxy.send_event(event);
        })
        .with_on_page_load_handler(move |event, _| {
            if matches!(event, wry::PageLoadEvent::Finished) {
                let _ = page_proxy.send_event(UserEvent::Navigation(NavigationEvent::ToolbarReady));
            }
        });
    let toolbar = attach(toolbar_builder, &window, &surface).map_err(|_| "browser")?;

    #[cfg(target_os = "macos")]
    let builder = {
        use wry::WebViewBuilderExtDarwin;
        WebViewBuilder::new().with_data_store_identifier(profile.store_id)
    };
    #[cfg(not(target_os = "macos"))]
    let mut context = wry::WebContext::new(Some(profile.dir.clone()));
    #[cfg(not(target_os = "macos"))]
    let builder = WebViewBuilder::new_with_web_context(&mut context);

    let (navigation_hosts, window_hosts, report_hosts) = (
        config.hosts.clone(),
        config.hosts.clone(),
        config.hosts.clone(),
    );
    let (window_proxy, report_proxy, report_nonce) = (proxy.clone(), proxy.clone(), nonce.clone());
    let navigation_proxy = proxy.clone();
    let title_hosts = config.hosts.clone();
    let page_proxy = proxy.clone();
    let script = format!(
        "{BRIDGE_SHIM}\n{}",
        config.script.replace("__NONCE__", &nonce)
    );
    // Cửa sổ chạy nền không hiện trên màn hình: không cho WebKit tạm dừng trang, nếu không Facebook ngừng nhận tin mới theo thời gian thực.
    let builder = builder.with_background_throttling(wry::BackgroundThrottlingPolicy::Disabled);
    let content_builder = builder
        .with_url(&config.url)
        .with_initialization_script_for_main_only(script, true)
        // Only the allowed sites may be shown; anything else (links, redirects, pop-ups) is blocked.
        .with_navigation_handler(move |url| {
            url == "about:blank" || host_allowed(&url, &navigation_hosts)
        })
        .with_on_page_load_handler(move |event, _| {
            if matches!(event, wry::PageLoadEvent::Finished) {
                let _ = page_proxy.send_event(UserEvent::Page(PageEvent::PageLoaded));
            }
        })
        .with_new_window_req_handler(move |url, _| {
            if host_allowed(&url, &window_hosts) {
                let _ = window_proxy.send_event(UserEvent::Navigation(NavigationEvent::Load(url)));
            }
            NewWindowResponse::Deny
        })
        .with_permission_handler(|_| PermissionResponse::Deny)
        .with_ipc_handler(move |request| {
            if let Some((url, title)) = parse_navigation_title(request.body()) {
                if host_allowed(&url, &title_hosts) {
                    let _ = navigation_proxy
                        .send_event(UserEvent::Page(PageEvent::NavigationDetails { url, title }));
                }
                return;
            }
            forward_report(
                request.body(),
                &request.uri().to_string(),
                &report_nonce,
                &report_hosts,
                &report_proxy,
            )
        });
    let content = attach(content_builder, &window, &surface).map_err(|_| "browser")?;
    layout(&window, &toolbar, &content);

    read_commands(proxy.clone());
    emit("ready");
    let logs_navigation = profile.label.starts_with("shop-");
    let mut session = BrowserSession {
        browser: Some((toolbar, content)),
        facebook_window: None,
        group_reader: None,
        post_window: None,
        diagnostic_window: None,
        window,
        profile,
        config,
        proxy,
        #[cfg(not(target_os = "macos"))]
        context,
        shown: String::new(),
        diagnostic_url_seen: String::new(),
        last_load: Instant::now(),
        logs_navigation,
    };
    event_loop.run(move |event, target, control_flow| {
        *control_flow = ControlFlow::WaitUntil(Instant::now() + TICK);
        if session.browser.is_none() {
            return;
        }
        match event {
            Event::NewEvents(cause) => session.tick(cause),
            Event::WindowEvent {
                window_id, event, ..
            } => session.window_event(window_id, event, control_flow),
            Event::UserEvent(command) => session.command(command, target, control_flow),
            _ => {}
        }
    })
}

type BrowserTarget = tao::event_loop::EventLoopWindowTarget<UserEvent>;
type FacebookWindow = (Window, Surface, WebView);
type TimedWindow = (Window, Surface, WebView, String, Instant);
type GroupWindow = (Window, Surface, WebView, Instant, String);

struct BrowserSession {
    browser: Option<(WebView, WebView)>,
    facebook_window: Option<FacebookWindow>,
    group_reader: Option<GroupWindow>,
    post_window: Option<TimedWindow>,
    diagnostic_window: Option<TimedWindow>,
    window: Window,
    profile: Profile,
    config: Config,
    proxy: EventLoopProxy<UserEvent>,
    #[cfg(not(target_os = "macos"))]
    context: wry::WebContext,
    shown: String,
    diagnostic_url_seen: String,
    last_load: Instant,
    logs_navigation: bool,
}
impl BrowserSession {
    fn command(
        &mut self,
        event: UserEvent,
        target: &BrowserTarget,
        control_flow: &mut ControlFlow,
    ) {
        match event {
            UserEvent::Window(action) => self.window_action(action, target, control_flow),
            UserEvent::Page(event) => self.page_event(event),
            UserEvent::Navigation(event) => self.navigate(event),
            UserEvent::Facebook(event) => self.facebook(event, target),
        }
    }
    fn facebook(&mut self, event: FacebookEvent, target: &BrowserTarget) {
        match event {
            FacebookEvent::OpenFacebook(url) => self.open_facebook(url, target),
            FacebookEvent::Group(event) => self.group_event(event, target),
            FacebookEvent::Post(event) => self.post_event(event, target),
            FacebookEvent::Diagnostic(event) => self.diagnostic_event(event, target),
        }
    }
    fn window_event(
        &mut self,
        id: tao::window::WindowId,
        event: WindowEvent<'_>,
        control_flow: &mut ControlFlow,
    ) {
        match event {
            WindowEvent::Resized(_) => self.resize_window(id),
            WindowEvent::CloseRequested if id == self.window.id() => {
                drop(self.group_reader.take());
                drop(self.facebook_window.take());
                drop(self.browser.take());
                *control_flow = ControlFlow::Exit;
            }
            WindowEvent::CloseRequested => self.close_auxiliary(id),
            _ => {}
        }
    }
    fn resize_window(&self, id: tao::window::WindowId) {
        if id != self.window.id() {
            self.resize_auxiliary(id);
            return;
        }
        if let Some((toolbar, content)) = &self.browser {
            layout(&self.window, toolbar, content);
        }
    }
    fn tick(&mut self, cause: StartCause) {
        self.expire_windows();
        if matches!(cause, StartCause::ResumeTimeReached { .. }) {
            self.refresh_navigation();
        }
    }
    fn expire_windows(&mut self) {
        if self
            .diagnostic_window
            .as_ref()
            .is_some_and(|(_, _, _, _, start)| start.elapsed() > Duration::from_secs(30))
        {
            drop(self.diagnostic_window.take());
        }
        if self
            .post_window
            .as_ref()
            .is_some_and(|(_, _, _, _, start)| start.elapsed() > Duration::from_secs(60))
        {
            if let Some((_, _, _, nonce, _)) = self.post_window.take() {
                emit(&json!({ "type": "data", "kind": "personal-post-result", "data": json!({ "nonce": nonce, "state": "unknown" }).to_string() }).to_string());
            }
        }
        if self
            .group_reader
            .as_ref()
            .is_some_and(|(_, _, _, start, _)| start.elapsed() > Duration::from_secs(70))
        {
            drop(self.group_reader.take());
            emit(&json!({ "type": "data", "kind": "group-sync-error", "data": r#"{"message":"Không đọc được trang Nhóm Facebook; hãy kiểm tra phiên và thử lại."}"# }).to_string());
        }
    }
    fn refresh_navigation(&mut self) {
        let Some((toolbar, content)) = self.browser.as_ref() else {
            return;
        };
        let current = content.url().unwrap_or_default();
        if current != self.shown {
            show_state(toolbar, &current, &self.profile.label);
            self.shown = current.clone();
        }
        if self.logs_navigation && current != self.diagnostic_url_seen {
            request_navigation_details(content);
            self.diagnostic_url_seen = current;
        }
        // No network at start-up: keep the browser and try again until the real site loads.
        if !host_allowed(&self.shown, &self.config.hosts) && self.last_load.elapsed() >= RETRY {
            self.last_load = Instant::now();
            let _ = content.load_url(&self.config.url);
        }
    }
    fn resize_auxiliary(&self, window_id: tao::window::WindowId) {
        if let Some((other, _, view)) = self
            .facebook_window
            .as_ref()
            .filter(|(other, _, _)| other.id() == window_id)
        {
            let size = other.inner_size().to_logical::<f64>(other.scale_factor());
            let _ = view.set_bounds(Rect {
                position: LogicalPosition::new(0.0, 0.0).into(),
                size: LogicalSize::new(size.width, size.height).into(),
            });
        }
        if let Some((other, _, view, _, _)) = self
            .group_reader
            .as_ref()
            .filter(|(other, _, _, _, _)| other.id() == window_id)
        {
            let size = other.inner_size().to_logical::<f64>(other.scale_factor());
            let _ = view.set_bounds(Rect {
                position: LogicalPosition::new(0.0, 0.0).into(),
                size: LogicalSize::new(size.width, size.height).into(),
            });
        }
    }
    fn close_auxiliary(&mut self, window_id: tao::window::WindowId) {
        if self
            .facebook_window
            .as_ref()
            .is_some_and(|(other, _, _)| other.id() == window_id)
        {
            drop(self.facebook_window.take());
        }
        if self
            .diagnostic_window
            .as_ref()
            .is_some_and(|(other, _, _, _, _)| other.id() == window_id)
        {
            drop(self.diagnostic_window.take());
        }
        if self
            .post_window
            .as_ref()
            .is_some_and(|(other, _, _, _, _)| other.id() == window_id)
        {
            if let Some((_, _, _, nonce, _)) = self.post_window.take() {
                emit(&json!({ "type": "data", "kind": "personal-post-result", "data": json!({ "nonce": nonce, "state": "unknown" }).to_string() }).to_string());
            }
        }
        if self
            .group_reader
            .as_ref()
            .is_some_and(|(other, _, _, _, _)| other.id() == window_id)
        {
            drop(self.group_reader.take());
            emit(&json!({ "type": "data", "kind": "group-sync-error", "data": r#"{"message":"Đã đóng cửa sổ đồng bộ nhóm."}"# }).to_string());
        }
    }
    fn open_facebook(&mut self, url: String, _target: &BrowserTarget) {
        if let Some((other, _, view)) = self.facebook_window.as_ref() {
            let _ = view.load_url(&url);
            other.set_visible(true);
            other.set_minimized(false);
            other.set_focus();
        } else if let Ok(other) = WindowBuilder::new()
            .with_title(format!("Facebook · {}", self.profile.label))
            .with_inner_size(WindowSize::new(1120.0, 800.0))
            .with_min_inner_size(WindowSize::new(640.0, 480.0))
            .build(_target)
        {
            let surface = surface_of(&other);
            #[cfg(target_os = "macos")]
            let builder = {
                use wry::WebViewBuilderExtDarwin;
                WebViewBuilder::new().with_data_store_identifier(self.profile.store_id)
            };
            #[cfg(not(target_os = "macos"))]
            let builder = WebViewBuilder::new_with_web_context(&mut self.context);
            let hosts = self.config.hosts.clone();
            let builder = builder
                .with_url(&url)
                .with_navigation_handler(move |url| {
                    url == "about:blank" || host_allowed(&url, &hosts)
                })
                .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
                .with_permission_handler(|_| PermissionResponse::Deny);
            if let Ok(view) = attach(builder, &other, &surface) {
                let size = other.inner_size().to_logical::<f64>(other.scale_factor());
                let _ = view.set_bounds(Rect {
                    position: LogicalPosition::new(0.0, 0.0).into(),
                    size: LogicalSize::new(size.width, size.height).into(),
                });
                other.set_focus();
                self.facebook_window = Some((other, surface, view));
            } else {
                emit(
                    &json!({ "type": "data", "kind": "facebook-window-error", "data": "" })
                        .to_string(),
                );
            }
        } else {
            emit(
                &json!({ "type": "data", "kind": "facebook-window-error", "data": "" }).to_string(),
            );
        }
    }
    fn sync_groups(&mut self, _target: &BrowserTarget) {
        if self.group_reader.is_some() {
            return;
        }
        let Some(group_nonce) = crate::nonce() else {
            emit(&json!({ "type": "data", "kind": "group-sync-error", "data": "{}" }).to_string());
            return;
        };
        // Facebook does not load further groups when the page is hidden.
        if let Ok(other) = WindowBuilder::new()
            .with_title("Đồng bộ Nhóm Facebook")
            .with_visible(true)
            .with_inner_size(WindowSize::new(1120.0, 800.0))
            .build(_target)
        {
            let surface = surface_of(&other);
            #[cfg(target_os = "macos")]
            let builder = {
                use wry::WebViewBuilderExtDarwin;
                WebViewBuilder::new().with_data_store_identifier(self.profile.store_id)
            };
            #[cfg(not(target_os = "macos"))]
            let builder = WebViewBuilder::new_with_web_context(&mut self.context);
            let proxy = self.proxy.clone();
            let script = format!(
                "{}\n{}",
                GROUP_NETWORK,
                GROUP_READER.replace("__GROUP_NONCE__", &group_nonce).replace(
                    "__FACEBOOK_JOINED_GROUPS_URL__",
                    &json!(lumina_desktop_config::FACEBOOK_JOINED_GROUPS).to_string(),
                )
            );
            let reader_nonce = group_nonce.clone();
            let ready_nonce = group_nonce.clone();
            let ready_proxy = self.proxy.clone();
            let builder = builder
                .with_url(lumina_desktop_config::FACEBOOK_JOINED_GROUPS)
                .with_background_throttling(wry::BackgroundThrottlingPolicy::Disabled)
                .with_initialization_script_for_main_only(script, true)
                .with_on_page_load_handler(move |event, _| {
                    if matches!(event, wry::PageLoadEvent::Finished) {
                        let _ = ready_proxy.send_event(UserEvent::Facebook(FacebookEvent::Group(
                            GroupEvent::GroupReaderReady(ready_nonce.clone()),
                        )));
                    }
                })
                .with_navigation_handler(|url| {
                    url == "about:blank" || host_allowed(&url, &["facebook.com".into()])
                })
                .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
                .with_permission_handler(|_| PermissionResponse::Deny)
                .with_ipc_handler(move |request| {
                    forward_group_report(
                        request.body(),
                        &request.uri().to_string(),
                        &group_nonce,
                        &proxy,
                    )
                });
            if let Ok(view) = attach(builder, &other, &surface) {
                let size = other.inner_size().to_logical::<f64>(other.scale_factor());
                let _ = view.set_bounds(Rect {
                    position: LogicalPosition::new(0.0, 0.0).into(),
                    size: LogicalSize::new(size.width, size.height).into(),
                });
                other.set_focus();
                self.group_reader = Some((other, surface, view, Instant::now(), reader_nonce));
            } else {
                emit(&json!({ "type": "data", "kind": "group-sync-error", "data": r#"{"message":"Không tạo được cửa sổ đọc nhóm."}"# }).to_string());
            }
        } else {
            emit(&json!({ "type": "data", "kind": "group-sync-error", "data": r#"{"message":"Không tạo được cửa sổ đọc nhóm."}"# }).to_string());
        }
    }
    fn publish_facebook(
        &mut self,
        owner: String,
        text: String,
        nonce: String,
        expires: u64,
        page_name: Option<String>,
        _target: &BrowserTarget,
    ) {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_millis() as u64)
            .unwrap_or(u64::MAX);
        if self.post_window.is_some() || expires <= now || expires.saturating_sub(now) > 55_000 {
            return;
        }
        let Ok(other) = WindowBuilder::new()
            .with_title("Đăng bài Facebook · Lumina")
            .with_visible(true)
            .with_inner_size(WindowSize::new(1120.0, 800.0))
            .build(_target)
        else {
            return;
        };
        let surface = surface_of(&other);
        #[cfg(target_os = "macos")]
        let builder = {
            use wry::WebViewBuilderExtDarwin;
            WebViewBuilder::new().with_data_store_identifier(self.profile.store_id)
        };
        #[cfg(not(target_os = "macos"))]
        let builder = WebViewBuilder::new_with_web_context(&mut self.context);
        let config = json!({ "owner": owner, "text": text, "nonce": nonce, "origin": "https://www.facebook.com", "expires": expires, "pageName": page_name });
        let script = format!(
            "{}\n{}",
            BRIDGE_SHIM,
            PERSONAL_POST.replace("__POST_CONFIG__", &config.to_string())
        );
        let post_nonce = nonce.clone();
        let report_proxy = self.proxy.clone();
        let builder = builder
            .with_url(lumina_desktop_config::FACEBOOK_CREATE_POST)
            .with_initialization_script_for_main_only(script, true)
            .with_navigation_handler(|url| {
                url == "about:blank" || host_allowed(&url, &["facebook.com".into()])
            })
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .with_permission_handler(|_| PermissionResponse::Deny)
            .with_ipc_handler(move |request| {
                forward_post_report(
                    request.body(),
                    &request.uri().to_string(),
                    &post_nonce,
                    &report_proxy,
                )
            });
        if let Ok(view) = attach(builder, &other, &surface) {
            let size = other.inner_size().to_logical::<f64>(other.scale_factor());
            let _ = view.set_bounds(Rect {
                position: LogicalPosition::new(0.0, 0.0).into(),
                size: LogicalSize::new(size.width, size.height).into(),
            });
            self.post_window = Some((other, surface, view, nonce, Instant::now()));
        }
    }
    fn diagnose_facebook(&mut self, owner: String, nonce: String, _target: &BrowserTarget) {
        if self.diagnostic_window.is_some() || self.post_window.is_some() {
            return;
        }
        let Ok(other) = WindowBuilder::new()
            .with_title("Kiểm tra Facebook · Lumina")
            .with_visible(true)
            .with_inner_size(WindowSize::new(1120.0, 800.0))
            .build(_target)
        else {
            return;
        };
        let surface = surface_of(&other);
        #[cfg(target_os = "macos")]
        let builder = {
            use wry::WebViewBuilderExtDarwin;
            WebViewBuilder::new().with_data_store_identifier(self.profile.store_id)
        };
        #[cfg(not(target_os = "macos"))]
        let builder = WebViewBuilder::new_with_web_context(&mut self.context);
        let config =
            json!({ "owner": owner, "nonce": nonce, "origin": "https://www.facebook.com" });
        let script = format!(
            "{}\n{}",
            BRIDGE_SHIM,
            PERSONAL_DIAGNOSTIC.replace("__DIAGNOSTIC_CONFIG__", &config.to_string())
        );
        let diag_nonce = nonce.clone();
        let report_proxy = self.proxy.clone();
        let builder = builder
            .with_url(lumina_desktop_config::FACEBOOK_CREATE_POST)
            .with_initialization_script_for_main_only(script, true)
            .with_navigation_handler(|url| {
                url == "about:blank" || host_allowed(&url, &["facebook.com".into()])
            })
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .with_permission_handler(|_| PermissionResponse::Deny)
            .with_ipc_handler(move |request| {
                if let Some(data) =
                    parse_diagnostic_report(request.body(), &request.uri().to_string(), &diag_nonce)
                {
                    let _ = report_proxy.send_event(UserEvent::Facebook(
                        FacebookEvent::Diagnostic(DiagnosticEvent::DiagnosticReport {
                            nonce: diag_nonce.clone(),
                            data,
                        }),
                    ));
                }
            });
        if let Ok(view) = attach(builder, &other, &surface) {
            let size = other.inner_size().to_logical::<f64>(other.scale_factor());
            let _ = view.set_bounds(Rect {
                position: LogicalPosition::new(0.0, 0.0).into(),
                size: LogicalSize::new(size.width, size.height).into(),
            });
            self.diagnostic_window = Some((other, surface, view, nonce, Instant::now()));
        }
    }
    fn window_action(
        &mut self,
        event: WindowEventAction,
        _target: &BrowserTarget,
        control_flow: &mut ControlFlow,
    ) {
        match event {
            WindowEventAction::Focus => {
                self.window.set_visible(true);
                self.window.set_minimized(false);
                self.window.set_focus();
            }
            WindowEventAction::Hide => {
                self.window.set_visible(false);
                self.window
                    .set_inner_size(WindowSize::new(1280.0, self.config.height));
                #[cfg(target_os = "macos")]
                {
                    use tao::platform::macos::{ActivationPolicy, EventLoopWindowTargetExtMacOS};
                    _target.set_activation_policy_at_runtime(ActivationPolicy::Accessory);
                    keep_awake();
                }
            }
            WindowEventAction::Quit => {
                drop(self.browser.take());
                *control_flow = ControlFlow::Exit;
            }
        }
    }
    fn page_event(&mut self, event: PageEvent) {
        match event {
            PageEvent::PageLoaded => {
                let Some((_, content)) = self.browser.as_ref() else {
                    return;
                };
                if self.logs_navigation {
                    request_navigation_details(content)
                }
            }
            PageEvent::NavigationDetails { url, title } => {
                emit_navigation(&url, &title);
            }
            PageEvent::Eval(script) => self.evaluate_allowed(&script),
            PageEvent::Report { kind, data } => {
                emit(&json!({ "type": "data", "kind": kind, "data": data }).to_string())
            }
        }
    }
    fn evaluate_allowed(&self, script: &str) {
        let Some((_, content)) = self.browser.as_ref() else {
            return;
        };
        if content
            .url()
            .is_ok_and(|current| host_allowed(&current, &self.config.hosts))
        {
            let _ = content.evaluate_script(script);
        }
    }
    fn navigate(&mut self, event: NavigationEvent) {
        let Some((toolbar, content)) = self.browser.as_ref() else {
            return;
        };
        match event {
            NavigationEvent::Back => {
                let _ = content.evaluate_script("history.back()");
            }
            NavigationEvent::Forward => {
                let _ = content.evaluate_script("history.forward()");
            }
            NavigationEvent::Reload => {
                let _ = content.reload();
            }
            NavigationEvent::ToolbarReady => {
                self.shown.clear();
                show_state(
                    toolbar,
                    &content.url().unwrap_or_default(),
                    &self.profile.label,
                );
            }
            NavigationEvent::Load(url) => {
                let _ = content.load_url(&url);
            }
        }
    }
    fn group_event(&mut self, event: GroupEvent, target: &BrowserTarget) {
        match event {
            GroupEvent::SyncFacebookGroups => {
                self.sync_groups(target);
            }
            GroupEvent::GroupReaderReady(nonce) => {
                if let Some((other, _, _, _, _)) = self
                    .group_reader
                    .as_ref()
                    .filter(|(_, _, _, _, current)| current == &nonce)
                {
                    other.set_visible(true);
                    other.set_focus();
                }
            }
            GroupEvent::GroupReport { nonce, kind, data } => self.group_report(&nonce, kind, data),
        }
    }
    fn group_report(&mut self, nonce: &str, kind: String, data: String) {
        if self
            .group_reader
            .as_ref()
            .is_some_and(|(_, _, _, _, current)| current == nonce)
        {
            if kind != "group-sync-progress" {
                drop(self.group_reader.take());
            }
            emit(&json!({ "type": "data", "kind": kind, "data": data }).to_string());
        }
    }
    fn post_event(&mut self, event: PostEvent, target: &BrowserTarget) {
        match event {
            PostEvent::PublishFacebook {
                owner,
                text,
                nonce,
                expires,
                page_name,
            } => {
                self.publish_facebook(owner, text, nonce, expires, page_name, target);
            }
            PostEvent::PostReport {
                nonce,
                state,
                reason,
            } => {
                if self
                    .post_window
                    .as_ref()
                    .is_some_and(|(_, _, _, current, _)| current == &nonce)
                {
                    drop(self.post_window.take());
                    emit(&json!({ "type": "data", "kind": "personal-post-result", "data": json!({ "nonce": nonce, "state": state, "reason": reason }).to_string() }).to_string());
                }
            }
        }
    }
    fn diagnostic_event(&mut self, event: DiagnosticEvent, target: &BrowserTarget) {
        match event {
            DiagnosticEvent::DiagnoseFacebook { owner, nonce } => {
                self.diagnose_facebook(owner, nonce, target);
            }
            DiagnosticEvent::DiagnosticReport { nonce, data } => {
                if self
                    .diagnostic_window
                    .as_ref()
                    .is_some_and(|(_, _, _, current, _)| current == &nonce)
                {
                    drop(self.diagnostic_window.take());
                    emit(&json!({ "type": "data", "kind": "personal-composer-diagnostic", "data": data.to_string() }).to_string());
                }
            }
        }
    }
}

#[cfg(test)]
mod navigation_tests {
    use super::{diagnostic_url, parse_navigation_title};

    #[test]
    fn navigation_title_is_read_only_from_its_own_message() {
        let body = r#"["lumina-navigation-title","https://shopee.vn/","Shopee"]"#;
        assert_eq!(
            parse_navigation_title(body),
            Some(("https://shopee.vn/".into(), "Shopee".into()))
        );
        assert!(parse_navigation_title(r#"["shop","nonce","{}"]"#).is_none());
        assert!(parse_navigation_title(r#"["lumina-navigation-title","only-url"]"#).is_none());
    }

    #[test]
    fn diagnostics_keep_only_tracking_id_from_query() {
        assert_eq!(
            diagnostic_url("https://shopee.vn/verify/traffic/error?home_url=https%3A%2F%2Fshopee.vn&tracking_id=957d8396750-0de4#ignored"),
            "https://shopee.vn/verify/traffic/error?tracking_id=957d8396750-0de4"
        );
    }

    #[test]
    fn diagnostics_reject_non_web_urls_and_remove_user_info() {
        assert!(diagnostic_url("file:///tmp/private").is_empty());
        assert_eq!(
            diagnostic_url("https://user:secret@shopee.vn/cart?x=private"),
            "https://shopee.vn/cart"
        );
    }
}

/// Deletes the account's web data store: the system keeps it outside the profile folder on macOS 14+. Elsewhere the data is inside the profile folder, which the app deletes.
#[cfg(target_os = "macos")]
fn erase(profile: &Profile) -> ExitCode {
    use wry::WebViewExtDarwin;
    enum Step {
        Stores(Vec<[u8; 16]>),
        Done(bool),
    }
    if !stores_supported() {
        return ExitCode::SUCCESS;
    }
    let event_loop: EventLoop<Step> = EventLoopBuilder::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let listing = proxy.clone();
    if WebView::fetch_data_store_identifiers(move |stores| {
        let _ = listing.send_event(Step::Stores(stores));
    })
    .is_err()
    {
        return ExitCode::FAILURE;
    }
    let store_id = profile.store_id;
    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::WaitUntil(Instant::now() + Duration::from_secs(20));
        match event {
            Event::UserEvent(Step::Stores(stores)) => {
                if stores.contains(&store_id) {
                    let finished = proxy.clone();
                    WebView::remove_data_store(&store_id, move |result| {
                        let _ = finished.send_event(Step::Done(result.is_ok()));
                    });
                } else {
                    std::process::exit(0);
                }
            }
            Event::UserEvent(Step::Done(removed)) => std::process::exit(i32::from(!removed)),
            Event::NewEvents(StartCause::ResumeTimeReached { .. }) => std::process::exit(1),
            _ => {}
        }
    })
}

#[cfg(not(target_os = "macos"))]
fn erase(_profile: &Profile) -> ExitCode {
    ExitCode::SUCCESS
}

fn profile_argument(arguments: &[String]) -> Option<(bool, &str)> {
    match arguments {
        [flag, dir] if flag == "--erase" => Some((true, dir)),
        [dir] => Some((false, dir)),
        _ => None,
    }
}

fn initial_config() -> Option<Config> {
    let mut first = String::new();
    std::io::stdin().read_line(&mut first).ok()?;
    read_config(&first)
}

fn main() -> ExitCode {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let Some((erasing, argument)) = profile_argument(&arguments) else {
        return fail("config");
    };
    let Some(profile) = read_profile(argument) else {
        return fail("config");
    };
    if erasing {
        return erase(&profile);
    }
    #[cfg(target_os = "macos")]
    if !stores_supported() {
        return fail("profile");
    }
    let Some(config) = initial_config() else {
        return fail("config");
    };
    match run(profile, config) {
        Ok(()) => ExitCode::SUCCESS,
        Err(reason) => fail(reason),
    }
}

#[cfg(test)]
mod facebook_window_tests {
    use super::*;

    #[test]
    fn diagnostic_reports_are_origin_scoped_and_strip_unknown_fields() {
        let data = json!({"page":true,"identity":true,"editor":true,"author":true,"options":["audience","private input"],"private":"secret"});
        let body = json!(["personal-composer-diagnostic", "nonce", data.to_string()]).to_string();
        let result =
            parse_diagnostic_report(&body, "https://www.facebook.com/post/create", "nonce")
                .unwrap();
        assert_eq!(result["options"], json!(["audience"]));
        assert!(result.get("private").is_none());
        assert!(parse_diagnostic_report(&body, "https://other.example/", "nonce").is_none());
        assert!(
            parse_diagnostic_report(&body, "https://www.facebook.com/post/create", "wrong")
                .is_none()
        );
    }
    #[test]
    fn post_reports_require_facebook_nonce_and_unambiguous_state() {
        let body = json!([
            "personal-post-result",
            "nonce-a",
            json!({"state":"unknown"}).to_string()
        ])
        .to_string();
        assert_eq!(
            parse_post_report(&body, "https://www.facebook.com/post/create", "nonce-a"),
            Some(("unknown".into(), None))
        );
        assert_eq!(
            parse_post_report(&body, "https://other.example/", "nonce-a"),
            None
        );
        assert_eq!(
            parse_post_report(&body, "http://www.facebook.com/post/create", "nonce-a"),
            None
        );
        assert_eq!(
            parse_post_report(&body, "https://www.facebook.com/post/create", "nonce-b"),
            None
        );
        let success = json!([
            "personal-post-result",
            "nonce-a",
            json!({"state":"success"}).to_string()
        ])
        .to_string();
        assert_eq!(
            parse_post_report(&success, "https://www.facebook.com/post/create", "nonce-a"),
            None
        );
        let failed = json!([
            "personal-post-result",
            "nonce-a",
            json!({"state":"failed", "reason":"author_mismatch"}).to_string()
        ])
        .to_string();
        assert_eq!(
            parse_post_report(&failed, "https://www.facebook.com/post/create", "nonce-a"),
            Some(("failed".into(), Some("author_mismatch".into())))
        );
        let published = json!([
            "personal-post-result",
            "nonce-a",
            json!({"state":"published", "reason":"confirmed"}).to_string()
        ])
        .to_string();
        assert_eq!(
            parse_post_report(&published, "https://www.facebook.com/", "nonce-a"),
            Some(("published".into(), Some("confirmed".into())))
        );
        let private = json!([
            "personal-post-result",
            "nonce-a",
            json!({"state":"failed", "reason":"private input"}).to_string()
        ])
        .to_string();
        assert_eq!(
            parse_post_report(&private, "https://www.facebook.com/post/create", "nonce-a"),
            Some(("failed".into(), None))
        );
    }
    #[test]
    fn fixed_destinations_and_account_stores_are_isolated() {
        assert_eq!(
            facebook_destination("profile"),
            Some("https://www.facebook.com/".into())
        );
        assert_eq!(
            facebook_destination("compose"),
            Some("https://www.facebook.com/post/create".into())
        );
        assert_eq!(
            facebook_destination("groups"),
            Some("https://www.facebook.com/groups/".into())
        );
        assert_eq!(facebook_destination("https://elsewhere.example"), None);
        assert_eq!(
            facebook_destination("group:123"),
            Some("https://www.facebook.com/groups/123/".into())
        );
        assert_eq!(facebook_destination("group:../other"), None);
        let a = read_profile("/tmp/personal-browser/messenger/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
            .unwrap();
        let b = read_profile("/tmp/personal-browser/messenger/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")
            .unwrap();
        assert_ne!(a.store_id, b.store_id);
        assert_eq!(
            a.store_id,
            read_profile("/tmp/personal-browser/messenger/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
                .unwrap()
                .store_id
        );
    }
}
