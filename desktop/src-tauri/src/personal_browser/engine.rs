//! Phần không dính tới cửa sổ: đọc cấu hình, hồ sơ, lệnh từ CLI và kiểm tra mọi báo cáo của trang.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use url::Url;

pub const KINDS: [&str; 6] = ["threads", "snapshot", "reaction", "empty", "file", "shop"];

pub const MAX_DATA_CHARS: usize = 3_000_000;

pub const MAX_MESSAGE_BYTES: usize = 12_000_000;

pub const STORE_SEED: &str = "lumina-browser";

pub const GROUP_READER: &str = include_str!("../browser-scripts/facebook-groups.js");

pub const GROUP_NETWORK: &str = include_str!("../browser-scripts/facebook-groups-network.js");

pub const PERSONAL_POST: &str = include_str!("../browser-scripts/facebook-post.js");

pub const PERSONAL_DIAGNOSTIC: &str = include_str!("../browser-scripts/facebook-diagnostic.js");

/// The page's bridge: reports go to the process through the webview's IPC, tagged with the nonce only this process and the page script know.
pub const BRIDGE_SHIM: &str = r#"(() => {
  const post = window.ipc.postMessage.bind(window.ipc);
  const bridge = (kind, nonce, data) => { if (window.top === window) post(JSON.stringify([kind, nonce, data])); return Promise.resolve(); };
  Object.defineProperty(window, '__luminaBridge', { value: bridge, writable: false, configurable: false });
})();"#;

pub enum UserEvent {
    Window(WindowEventAction),
    Navigation(NavigationEvent),
    Page(PageEvent),
    Facebook(FacebookEvent),
}

pub enum FacebookEvent {
    OpenFacebook(String),
    Group(GroupEvent),
    Post(PostEvent),
    Diagnostic(DiagnosticEvent),
}

pub enum WindowEventAction {
    Focus,
    Hide,
    Quit,
}

pub enum NavigationEvent {
    Load(String),
}

pub enum PageEvent {
    NavigationDetails { url: String, title: String },
    Eval(String),
    Report { kind: String, data: String },
}

pub enum GroupEvent {
    SyncFacebookGroups,
    GroupReport {
        nonce: String,
        kind: String,
        data: String,
    },
}

pub enum PostEvent {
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

pub enum DiagnosticEvent {
    DiagnoseFacebook { owner: String, nonce: String },
    DiagnosticReport { nonce: String, data: Value },
}

pub struct Config {
    pub url: String,
    pub hosts: Vec<String>,
    pub script: String,
    pub headless: bool,
    /// Page height while hidden.
    pub height: f64,
}

pub struct Profile {
    /// Only the systems without web data stores keep the web data in this folder.
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    pub dir: PathBuf,
    pub label: String,
    pub store_id: [u8; 16],
}

pub fn host_allowed(url: &str, hosts: &[String]) -> bool {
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

pub fn facebook_destination(destination: &str) -> Option<String> {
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

pub fn valid_slot(slot: &str) -> bool {
    slot == "default"
        || (slot.len() == 32
            && slot
                .bytes()
                .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f')))
}

pub fn valid_channel(channel: &str) -> bool {
    !channel.is_empty()
        && channel.len() <= 32
        && channel
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

/// The profile argument must be exactly `<...>/personal-browser/<channel>/<slot>`; anything else is refused.
pub fn read_profile(argument: &str) -> Option<Profile> {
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

pub fn config_script(value: &Value) -> Option<String> {
    match value {
        Value::Null => Some(String::new()),
        Value::String(script) => Some(script.clone()),
        _ => None,
    }
}

pub fn read_config(line: &str) -> Option<Config> {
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
pub fn stores_supported() -> bool {
    std::process::Command::new("/usr/bin/sw_vers")
        .arg("-productVersion")
        .output()
        .ok()
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .and_then(|text| text.split('.').next()?.parse::<u32>().ok())
        .is_some_and(|major| major >= 14)
}

pub fn nonce() -> Option<String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).ok()?;
    Some(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// A hidden window must not be put into App Nap by macOS (timers slow down and the page stops updating).
#[cfg(target_os = "macos")]
pub fn keep_awake() {
    use objc2_foundation::{NSActivityOptions, NSProcessInfo, NSString};
    let activity = NSProcessInfo::processInfo().beginActivityWithOptions_reason(
        NSActivityOptions::UserInitiated,
        &NSString::from_str("Đọc tin chạy nền"),
    );
    std::mem::forget(activity);
}

pub fn facebook_identity(command: &Value) -> Option<(&str, &str)> {
    let owner = command["owner"].as_str()?;
    let nonce = command["nonce"].as_str()?;
    let valid_owner =
        !owner.is_empty() && owner.len() <= 30 && owner.bytes().all(|b| b.is_ascii_digit());
    let valid_nonce = nonce.len() == 32 && nonce.bytes().all(|b| b.is_ascii_hexdigit());
    (valid_owner && valid_nonce).then_some((owner, nonce))
}

pub fn publish_command(command: &Value) -> Option<UserEvent> {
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

pub fn facebook_command(name: &str, command: &Value) -> Option<UserEvent> {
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

pub fn browser_command(command: &Value) -> Option<UserEvent> {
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

/// A page report: checked against the nonce, the report kinds, the size limit and the allowed hosts, then written to stdout.
pub fn forward_report(
    body: &str,
    source: &str,
    nonce: &str,
    hosts: &[String],
) -> Option<UserEvent> {
    if body.len() > MAX_MESSAGE_BYTES || !host_allowed(source, hosts) {
        return None;
    }
    let Ok(Value::Array(parts)) = serde_json::from_str::<Value>(body) else {
        return None;
    };
    let Ok([Value::String(kind), Value::String(given), Value::String(data)]) =
        <[Value; 3]>::try_from(parts)
    else {
        return None;
    };
    if given != nonce
        || !KINDS.contains(&kind.as_str())
        || (data.len() > MAX_DATA_CHARS && data.chars().count() > MAX_DATA_CHARS)
    {
        return None;
    }
    Some(UserEvent::Page(PageEvent::Report { kind, data }))
}

pub fn forward_group_report(body: &str, source: &str, nonce: &str) -> Option<UserEvent> {
    if body.len() > 128_000 || !host_allowed(source, &["facebook.com".into()]) {
        return None;
    }
    let Ok(Value::Array(parts)) = serde_json::from_str::<Value>(body) else {
        return None;
    };
    let [Value::String(kind), Value::String(given), Value::String(data)] = parts.as_slice() else {
        return None;
    };
    if given != nonce
        || !matches!(
            kind.as_str(),
            "group-sync-progress" | "group-sync-result" | "group-sync-error"
        )
    {
        return None;
    }
    Some(UserEvent::Facebook(FacebookEvent::Group(
        GroupEvent::GroupReport {
            nonce: nonce.to_owned(),
            kind: kind.clone(),
            data: data.clone(),
        },
    )))
}

pub fn parse_post_report(body: &str, source: &str, nonce: &str) -> Option<(String, Option<String>)> {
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

pub fn forward_post_report(body: &str, source: &str, nonce: &str) -> Option<UserEvent> {
    parse_post_report(body, source, nonce).map(|(state, reason)| {
        UserEvent::Facebook(FacebookEvent::Post(PostEvent::PostReport {
            nonce: nonce.into(),
            state,
            reason,
        }))
    })
}

pub fn parse_diagnostic_report(body: &str, source: &str, nonce: &str) -> Option<Value> {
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

pub fn diagnostic_url(value: &str) -> String {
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

/// Tin hỏi tiêu đề trang (chỉ cho nhật ký sàn). Nhìn đầu chuỗi trước để báo cáo lớn không bị đọc JSON hai lần.
pub fn parse_navigation_title(body: &str) -> Option<(String, String)> {
    if body.len() > 16_000 || !body.starts_with(r#"["lumina-navigation-title","#) {
        return None;
    }
    let (_, url, title) = serde_json::from_str::<(String, String, String)>(body).ok()?;
    Some((url, title))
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

pub fn profile_argument(arguments: &[String]) -> Option<(bool, &str)> {
    match arguments {
        [flag, dir] if flag == "--erase" => Some((true, dir)),
        [dir] => Some((false, dir)),
        _ => None,
    }
}

/// macOS: trang chạy trong cửa sổ của app; tiến trình này chỉ nối stdin/stdout của CLI với app qua socket của người dùng.
#[cfg(target_os = "macos")]
pub fn socket_path() -> Option<PathBuf> {
    let name = if cfg!(debug_assertions) { "browser-dev.sock" } else { "browser.sock" };
    Some(dirs::data_dir()?.join("app.luminaveyra.desktop").join(name))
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
