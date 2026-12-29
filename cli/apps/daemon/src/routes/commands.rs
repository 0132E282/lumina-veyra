use lumina_application::cleanup;
use lumina_application::comments;
use lumina_application::google;
use lumina_application::identity;
use lumina_application::linkedin;
use lumina_application::local;
use lumina_application::mail;
use lumina_application::media;
use lumina_application::publishing;
use lumina_application::remotion;
use lumina_application::social;
use lumina_application::telegram;
use lumina_application::zalo;
use lumina_auth::secrets;
use lumina_mcp as app_mcp;
use lumina_protocol::response_error;
use lumina_protocol::response_from;
use lumina_protocol::Request;
use lumina_protocol::Response;
use lumina_protocol::SCHEMA_VERSION;
use lumina_providers as ai;
use lumina_skills as prompts;
use lumina_tools::resources;
use lumina_tools::system;
use lumina_workspace as project;
use std::{future::Future, pin::Pin};

enum Selector {
    Name(&'static str),
    Group(&'static [&'static str]),
    Prefix(&'static str),
    Service(fn(&str) -> bool),
}

impl Selector {
    fn accepts(&self, command: &str) -> bool {
        match self {
            Self::Name(name) => *name == command,
            Self::Group(commands) => commands.contains(&command),
            Self::Service(supports) => supports(command),
            Self::Prefix(prefix) => command.starts_with(prefix),
        }
    }
}

type Handler = fn(Request) -> Pin<Box<dyn Future<Output = Response> + Send>>;

pub async fn route(request: Request) -> Response {
    let handler = ROUTES
        .iter()
        .find_map(|(selector, handler)| selector.accepts(&request.command).then_some(handler));
    if let Some(handle) = handler {
        return handle(request).await;
    }
    response_error(
        request.request_id,
        "CAPABILITY_UNAVAILABLE",
        "Command chưa được CLI runtime hỗ trợ.",
    )
}

/// The providers crate cannot see the Google accounts, so the chosen one is checked here.
async fn start_chat(request: Request) -> Response {
    let email = request.input["googleAccount"].as_str();
    if let Some(Err(message)) = email.map(google::require_connected) {
        return response_error(request.request_id, "INVALID_INPUT", message);
    }
    ai::requests::handle_ai_cli_start(request).await
}

// Service modules expose async commands that borrow the command name. Adapt
// them to the registry's owned request and shared IPC response in one allocation.
macro_rules! service_command {
    ($handler:path) => {
        |request: Request| {
            Box::pin(async move {
                let result = $handler(&request.command, request.input).await;
                response_from(request.request_id, result)
            })
        }
    };
}

use Selector::{Group, Name, Prefix};
const ROUTES: &[(Selector, Handler)] = &[
    (Name("app_ping"), |request| {
        Box::pin(system::handle_app_ping(request))
    }),
    (Name("resources_snapshot"), |request| {
        Box::pin(resources::handle_resources_snapshot(request))
    }),
    (Name("resources_stop"), |request| {
        Box::pin(resources::handle_resources_stop(request))
    }),
    (Name("system_app_storage"), |request| {
        Box::pin(system::handle_system_app_storage(request))
    }),
    (Name("system_overview"), |request| {
        Box::pin(system::handle_system_overview(request))
    }),
    (Name("project_store_list"), |request| {
        Box::pin(project::handle_project_store_list(request))
    }),
    (Name("project_store_save"), |request| {
        Box::pin(project::handle_project_store_save(request))
    }),
    (Name("project_store_remove"), |request| {
        Box::pin(project::handle_project_store_remove(request))
    }),
    (Name("app_state_get"), |request| {
        Box::pin(project::handle_app_state_get(request))
    }),
    (Name("app_state_put"), |request| {
        Box::pin(project::handle_app_state_put(request))
    }),
    (Name("storage_location_get"), |request| {
        Box::pin(project::handle_storage_location_get(request))
    }),
    (Name("storage_location_set"), |request| {
        Box::pin(project::handle_storage_location_set(request))
    }),
    (Name("storage_location_suggestions"), |request| {
        Box::pin(project::handle_storage_location_suggestions(request))
    }),
    (Name("media_gen_configured"), |request| {
        Box::pin(media::handle_media_gen_configured(request))
    }),
    (Name("media_gen_providers"), |request| {
        Box::pin(media::handle_media_gen_providers(request))
    }),
    (Name("media_gen_start"), |request| {
        Box::pin(media::handle_media_gen_start(request))
    }),
    (Name("media_gen_poll"), |request| {
        Box::pin(media::handle_media_gen_poll(request))
    }),
    (Name("remotion_gen_providers"), |request| {
        Box::pin(remotion::handle_remotion_gen_providers(request))
    }),
    (Name("remotion_gen_start"), |request| {
        Box::pin(remotion::handle_remotion_gen_start(request))
    }),
    (Name("remotion_gen_poll"), |request| {
        Box::pin(remotion::handle_remotion_gen_poll(request))
    }),
    (Group(local::COMMANDS), service_command!(local::command)),
    (
        Selector::Service(publishing::supports),
        service_command!(publishing::command),
    ),
    (
        Selector::Service(social::supports),
        service_command!(social::command),
    ),
    (Name("shop_mcp_logout"), |request| {
        Box::pin(app_mcp::handle_shop_mcp_logout(request))
    }),
    (Name("shop_mcp_open"), |request| {
        Box::pin(app_mcp::handle_shop_mcp_open(request))
    }),
    (Name("shop_products_search"), |request| {
        Box::pin(app_mcp::handle_shop_products_search(request))
    }),
    (
        Selector::Service(comments::supports),
        service_command!(comments::command),
    ),
    (
        Selector::Service(linkedin::supports),
        service_command!(linkedin::command),
    ),
    (Name("zalo_call"), |request| {
        Box::pin(zalo::requests::handle_zalo_call(request))
    }),
    (Name("ai_cli_detect"), |request| {
        Box::pin(ai::requests::handle_ai_cli_detect(request))
    }),
    (Name("ai_anthropic_models"), |request| {
        Box::pin(ai::requests::handle_ai_anthropic_models(request))
    }),
    (Name("ai_openai_models"), |request| {
        Box::pin(ai::requests::handle_ai_openai_models(request))
    }),
    (Name("ai_mcp_list"), |request| {
        Box::pin(ai::requests::handle_ai_mcp_list(request))
    }),
    (Name("ai_mcp_set"), |request| {
        Box::pin(ai::requests::handle_ai_mcp_set(request))
    }),
    (Name("ai_prompt_build"), |request| {
        Box::pin(prompts::handle_ai_prompt_build(request))
    }),
    (Name("ai_cli_start"), |request| {
        Box::pin(start_chat(request))
    }),
    (Name("ai_cli_poll"), |request| {
        Box::pin(ai::requests::handle_ai_cli_poll(request))
    }),
    (Name("ai_cli_cancel"), |request| {
        Box::pin(ai::requests::handle_ai_cli_cancel(request))
    }),
    (Name("ai_cli_login"), |request| {
        Box::pin(ai::requests::handle_ai_cli_login(request))
    }),
    (Name("ai_cli_account"), |request| {
        Box::pin(ai::requests::handle_ai_cli_account(request))
    }),
    (Name("secret_status"), |request| {
        Box::pin(secrets::handle_secret_status(request))
    }),
    (Name("secret_set"), |request| {
        Box::pin(secrets::handle_secret_set(request))
    }),
    (Name("secret_manage"), |request| {
        Box::pin(secrets::handle_secret_manage(request))
    }),
    (Name("secret_clear"), |request| {
        Box::pin(secrets::handle_secret_clear(request))
    }),
    (Prefix("google_"), service_command!(google::dispatch)),
    (Prefix("identity_"), service_command!(identity::dispatch)),
    (Prefix("mail_"), service_command!(mail::dispatch)),
    (Prefix("telegram_"), service_command!(telegram::dispatch)),
    (Prefix("cleanup_"), service_command!(cleanup::dispatch)),
];

pub fn command_names() -> &'static [&'static str] {
    &[
        "app_ping",
        "resources_snapshot",
        "resources_stop",
        "system_overview",
        "system_app_storage",
        "project_store_list",
        "project_store_save",
        "project_store_remove",
        "app_state_get",
        "app_state_put",
        "storage_location_get",
        "storage_location_set",
        "storage_location_suggestions",
        "media_gen_configured",
        "media_gen_providers",
        "media_gen_start",
        "media_gen_poll",
        "remotion_gen_providers",
        "remotion_gen_start",
        "remotion_gen_poll",
        "zalo_call",
        "google_accounts",
        "google_connect",
        "google_disconnect",
        "google_enable",
        "google_events",
        "identity_status",
        "identity_sign_in",
        "identity_cancel",
        "identity_sign_out",
        "social_restore",
        "social_notify_settings",
        "events_publish",
        "facebook_publish_page",
        "messenger_connect",
        "messenger_accounts",
        "messenger_forget",
        "messenger_conversations",
        "messenger_messages",
        "messenger_send",
        "messenger_react",
        "messenger_unsend",
        "messenger_download_file",
        "open_messenger_personal",
        "messenger_open_facebook",
        "messenger_personal_post_login",
        "messenger_personal_post_ack",
        "messenger_diagnose_personal",
        "messenger_publish_personal",
        "messenger_sync_facebook_groups",
        "messenger_facebook_groups_status",
        "messenger_enter_pin",
        "messenger_personal_accounts",
        "messenger_web_profile_open",
        "shop_browser_open",
        "shop_browser_step",
        "shop_mcp_open",
        "shop_mcp_logout",
        "shop_products_search",
        "logout_messenger",
        "messenger_api_start",
        "messenger_api_stop",
        "messenger_api_status",
        "open_discord_personal",
        "discord_personal_accounts",
        "discord_personal_conversations",
        "discord_personal_guilds",
        "discord_personal_open_guild",
        "discord_personal_messages",
        "discord_personal_send",
        "discord_personal_send_file",
        "discord_personal_pins",
        "discord_personal_edit",
        "discord_personal_delete",
        "discord_personal_react",
        "logout_discord_personal",
        "linkedin_connect",
        "linkedin_accounts",
        "linkedin_forget",
        "linkedin_conversations",
        "linkedin_messages",
        "linkedin_send",
        "facebook_comments_posts",
        "facebook_comments_list",
        "facebook_comments_replies",
        "facebook_comment_reply",
        "facebook_comment_hide",
        "facebook_comment_delete",
        "facebook_comment_like",
        "facebook_comment_mark",
        "mail_connect",
        "mail_connect_google",
        "mail_google_env_configured",
        "mail_google_cancel",
        "mail_open_link",
        "mail_sender_avatar",
        "mail_accounts",
        "mail_google_signature",
        "mail_list",
        "mail_fetch",
        "mail_fetch_many",
        "mail_send",
        "mail_compose",
        "mail_remove",
        "telegram_open",
        "telegram_auth_input",
        "telegram_request",
        "telegram_close",
        "telegram_accounts",
        "telegram_forget",
        "cleanup_scan",
        "cleanup_run",
        "video_export_available",
        "video_export_start",
        "video_export_poll",
        "reveal_export",
        "sticker_png",
        "chat_search",
        "app_icon",
        "ai_cli_detect",
        "ai_anthropic_models",
        "ai_openai_models",
        "ai_cli_start",
        "ai_cli_poll",
        "ai_cli_cancel",
        "ai_cli_login",
        "ai_cli_account",
        "ai_mcp_list",
        "ai_mcp_set",
        "ai_prompt_build",
        "secret_status",
        "secret_set",
        "secret_manage",
        "secret_clear",
    ]
}

pub async fn dispatch_async(request: Request) -> Response {
    let request_id = &request.request_id;
    if request_id.is_empty()
        || request_id.len() > 64
        || !request_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return response_error(
            "unknown".to_owned(),
            "INVALID_INPUT",
            "Mã yêu cầu không hợp lệ.",
        );
    }
    if request.schema_version != SCHEMA_VERSION {
        return response_error(
            request.request_id,
            "SCHEMA_INCOMPATIBLE",
            "Phiên bản contract không tương thích.",
        );
    }
    route(request).await
}

pub fn dispatch(request: Request) -> Response {
    ai::cli::runtime().block_on(dispatch_async(request))
}

#[cfg(test)]
mod tests {
    use super::dispatch;
    use lumina_protocol::Request;
    use lumina_protocol::SCHEMA_VERSION;
    use serde_json::json;

    #[test]
    fn app_ping_returns_machine_data() {
        let response = dispatch(Request {
            request_id: "request-1".into(),
            schema_version: SCHEMA_VERSION,
            command: "app_ping".into(),
            input: json!({}),
        });
        assert_eq!(response.error, None);
        assert_eq!(
            response.data.expect("data")["platform"],
            lumina_tools::system::platform()
        );
    }

    #[test]
    fn unknown_command_is_capability_error() {
        let response = dispatch(Request {
            request_id: "request-2".into(),
            schema_version: SCHEMA_VERSION,
            command: "inbox.list".into(),
            input: json!({}),
        });
        assert_eq!(
            response.error.expect("error").code,
            "CAPABILITY_UNAVAILABLE"
        );
    }
}
