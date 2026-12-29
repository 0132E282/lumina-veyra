//! Immutable CLI settings loaded from bundled TOML on first use.
use serde::Deserialize;
use std::sync::OnceLock;

struct AppSettings {
    prompts: PromptLimits,
    publishing: PublishingLimits,
    urls: Endpoints,
    gmail: MailServers,
    routes: Routes,
}

fn settings() -> &'static AppSettings {
    static SETTINGS: OnceLock<AppSettings> = OnceLock::new();
    SETTINGS.get_or_init(|| {
        let servers: Servers = toml::from_str(include_str!("../../../configs/services.toml"))
            .expect("invalid CLI services");
        AppSettings {
            prompts: toml::from_str(include_str!("../../../configs/ai-prompts.toml"))
                .expect("invalid CLI prompt limits"),
            publishing: toml::from_str(include_str!("../../../configs/publishing.toml"))
                .expect("invalid CLI publishing limits"),
            routes: toml::from_str(include_str!("../../../configs/routes.toml"))
                .expect("invalid CLI routes"),
            urls: Endpoints::new(&servers),
            gmail: mail_servers(servers.gmail),
        }
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Servers {
    anthropic: Server,
    discord: Server,
    facebook: Server,
    facebook_graph: Server,
    facebook_graph_video: Server,
    gmail: Gmail,
    google: Server,
    gemini: Server,
    google_accounts: Server,
    #[serde(rename = "googleOAuth")]
    google_oauth: Server,
    grab_food: Server,
    gravatar: Server,
    lazada: Server,
    linked_in: Server,
    linked_in_voyager: Server,
    open_ai: Server,
    shopee_food: Server,
    shopee: Server,
    tiki: Server,
    tiktok: Server,
    telegram: Server,
    tiktok_shop: Server,
    zalo_stickers: Server,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Server {
    base_url: String,
}

#[derive(Deserialize)]
struct Gmail {
    #[serde(flatten)]
    server: Server,
    imap: MailProtocol,
    smtp: MailProtocol,
}

#[derive(Deserialize)]
struct MailProtocol {
    host: String,
    port: u16,
}

fn mail_servers(gmail: Gmail) -> MailServers {
    MailServers {
        imap_host: gmail.imap.host,
        imap_port: gmail.imap.port,
        smtp_host: gmail.smtp.host,
        smtp_port: gmail.smtp.port,
    }
}

fn service_base(raw: &str) -> Result<reqwest::Url, &'static str> {
    let url = reqwest::Url::parse(raw).map_err(|_| "invalid service base URL")?;
    if url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || raw.ends_with('/')
        || raw.contains('\\')
    {
        return Err("expected an HTTPS service base without credentials, query or trailing slash");
    }
    Ok(url)
}

fn endpoint_url(raw: &str, base: &reqwest::Url, path: &str) -> Result<String, &'static str> {
    if (!path.is_empty() && !path.starts_with('/')) || path.starts_with("//") || path.contains('\\')
    {
        return Err("invalid service path");
    }
    let result = format!("{raw}{path}");
    let url = reqwest::Url::parse(&result).map_err(|_| "invalid service endpoint")?;
    let prefix = base.path().trim_end_matches('/');
    let suffix = url
        .path()
        .strip_prefix(prefix)
        .ok_or("endpoint outside service path")?;
    if url.origin() != base.origin() || (!suffix.is_empty() && !suffix.starts_with('/')) {
        return Err("endpoint outside service base");
    }
    Ok(result)
}

impl Server {
    fn endpoint(&self, path: &str) -> String {
        let base = service_base(&self.base_url).expect("invalid CLI service base");
        endpoint_url(&self.base_url, &base, path).expect("invalid CLI service path")
    }
}

pub fn urls() -> &'static Endpoints {
    &settings().urls
}
pub fn routes() -> &'static Routes {
    &settings().routes
}

// Each operation chooses its service at compile time. Resolve all base/path
// combinations once when the CLI configuration is first read.
macro_rules! endpoints {
    ($($field:ident => $server:ident $(.$nested:ident)? : $path:literal),+ $(,)?) => {
        pub struct Endpoints { $(pub $field: String),+ }
        impl Endpoints {
            fn new(servers: &Servers) -> Self {
                Self { $($field: servers.$server$(.$nested)?.endpoint($path)),+ }
            }
        }
    };
}

endpoints! {
    anthropic_messages => anthropic: "/v1/messages",
    anthropic_models => anthropic: "/v1/models",
    discord_inbox => discord: "/channels/@me",
    facebook_composer => facebook: "/post/create",
    facebook_groups => facebook: "/groups/",
    facebook_home => facebook: "/",
    facebook_messages => facebook: "/messages/",
    facebook_graph => facebook_graph: "",
    facebook_messenger_api => facebook_graph: "/v21.0",
    facebook_page_api => facebook_graph: "/v24.0",
    facebook_page_video_api => facebook_graph_video: "/v24.0",
    gmail_send_as => gmail.server: "/gmail/v1/users/me/settings/sendAs/",
    google_favicon => google: "/s2/favicons",
    google_interactions => gemini: "/v1beta/interactions",
    google_oauth_authorize => google_accounts: "/o/oauth2/v2/auth",
    google_oauth_token => google_oauth: "/token",
    google_oauth_revoke => google_oauth: "/revoke",
    grab_food_home => grab_food: "/vn/vi/",
    grab_food_search => grab_food: "/vn/vi/restaurants",
    gravatar_avatar => gravatar: "/avatar/",
    lazada_home => lazada: "/",
    lazada_search => lazada: "/catalog/",
    linked_in_api => linked_in: "",
    linked_in_voyager_api => linked_in_voyager: "/voyager/api/",
    open_ai_images => open_ai: "/v1/images/generations",
    open_ai_models => open_ai: "/v1/models",
    open_ai_responses => open_ai: "/v1/responses",
    open_ai_videos => open_ai: "/v1/videos",
    shopee_food_home => shopee_food: "/",
    shopee_food_search => shopee_food: "/ho-chi-minh/danh-sach-dia-diem-giao-tan-noi",
    shopee_home => shopee: "/",
    shopee_search => shopee: "/search",
    tiki_home => tiki: "/",
    tiki_search => tiki: "/search",
    telegram_bot_api => telegram: "/bot",
    tiktok_home => tiktok: "/",
    tiktok_search => tiktok: "/search",
    tiktok_shop_legacy => tiktok: "/shop",
    tiktok_shop_home => tiktok_shop: "/vn",
    tiktok_shop_search => tiktok_shop: "/vn/s",
    zalo_stickers => zalo_stickers: "",
}

#[derive(Deserialize)]
#[serde(try_from = "String")]
pub struct Route(String);

impl TryFrom<String> for Route {
    type Error = &'static str;
    fn try_from(value: String) -> Result<Self, Self::Error> {
        if !value.starts_with('/') || value.starts_with("//") || value.contains(['\\', '?', '#']) {
            return Err("invalid loopback API route");
        }
        Ok(Self(value))
    }
}

impl Route {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Routes {
    pub service_port: u16,
    pub dispatch: Route,
    pub events: Route,
    pub messenger_accounts: Route,
    pub messenger_events: Route,
    pub messenger_files: Route,
    pub messenger_messages: Route,
    pub messenger_sync: Route,
    pub messenger_threads: Route,
    pub project_blob: Route,
    pub video_export: Route,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PromptLimits {
    pub workspace_request_utf16: usize,
    pub agent_history_messages: usize,
    pub agent_history_message_utf16: usize,
    pub reply_example_utf16: usize,
    pub quoted_message_utf16: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PublishingLimits {
    pub facebook_post_utf16: usize,
    pub max_schedule_days: i64,
    pub local_lead_minutes: i64,
    pub page_lead_minutes: i64,
    pub page_max_photos: usize,
    #[serde(rename = "pagePhotoMiB")]
    pub page_photo_mib: usize,
    #[serde(rename = "pageVideoMiB")]
    pub page_video_mib: usize,
    pub page_photo_types: Vec<String>,
    pub linked_in_post_chars: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MailServers {
    pub imap_host: String,
    pub imap_port: u16,
    pub smtp_host: String,
    pub smtp_port: u16,
}

pub fn prompt_limits() -> &'static PromptLimits {
    &settings().prompts
}
pub fn publishing_limits() -> &'static PublishingLimits {
    &settings().publishing
}
pub fn gmail_servers() -> &'static MailServers {
    &settings().gmail
}

mod google;
mod local;
mod mcp;
pub use google::{google_full_access, google_mcp_servers, google_optional_services, GoogleService};
pub use local::{apply_env, database_path};
pub use mcp::{mcp_server, mcp_servers, McpServer};

/// Values the Node workers need. They receive them in `LUMINA_WORKER_CONFIG` because Node does not read TOML.
pub fn worker_config() -> String {
    serde_json::json!({
        "facebookHome": urls().facebook_home,
        "facebookComposer": urls().facebook_composer,
        "facebookPostUtf16": publishing_limits().facebook_post_utf16,
        "telegramBotApi": urls().telegram_bot_api,
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_configured_paths_without_changing_origin_or_base_prefix() {
        let raw = "https://host.example/v1";
        let base = service_base(raw).unwrap();
        for (path, expected) in [
            ("", raw),
            ("/", "https://host.example/v1/"),
            ("/items?q=a", "https://host.example/v1/items?q=a"),
        ] {
            assert_eq!(endpoint_url(raw, &base, path).unwrap(), expected);
        }
        for path in [
            "items",
            "//other.example/foo",
            "/%2e%2e/escape",
            "/../v11/items",
            "/\\evil",
        ] {
            assert!(endpoint_url(raw, &base, path).is_err());
        }
        for base in [
            "http://host.example",
            "https://user@host.example",
            "https://host.example/?q=1",
        ] {
            assert!(service_base(base).is_err());
        }
    }

    #[test]
    fn gmail_keeps_its_protocol_servers_and_ports() {
        let gmail = gmail_servers();
        assert_eq!(
            (gmail.imap_host.as_str(), gmail.imap_port),
            ("imap.gmail.com", 993)
        );
        assert_eq!(
            (gmail.smtp_host.as_str(), gmail.smtp_port),
            ("smtp.gmail.com", 465)
        );
    }

    #[test]
    fn threads_share_the_same_settings() {
        let on_worker = std::thread::spawn(settings).join().unwrap();
        assert!(std::ptr::eq(settings(), on_worker));
        assert!(std::ptr::eq(prompt_limits(), &on_worker.prompts));
        assert!(std::ptr::eq(publishing_limits(), &on_worker.publishing));
        assert!(std::ptr::eq(gmail_servers(), &on_worker.gmail));
    }
}
