use axum::body::{Body, Bytes};
use axum::extract::DefaultBodyLimit;
use axum::extract::{Path as HttpPath, Query, State};
use axum::http::header::{
    ACCESS_CONTROL_ALLOW_HEADERS, ACCESS_CONTROL_ALLOW_METHODS, ACCESS_CONTROL_ALLOW_ORIGIN,
    AUTHORIZATION, ORIGIN, VARY,
};
use axum::http::{
    HeaderValue, Method, Request as HttpRequest, Response as HttpResponse, StatusCode,
};
use axum::middleware::{self, Next};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::Duration;

mod ai;
mod app_icons;
mod boundaries;
mod cleanup;
mod comments;
mod discord;
mod events;
mod feed;
mod host;
mod identity;
mod keyring;
mod mail;
mod linkedin;
mod local;
mod media;
mod messenger;
mod net;
mod notices;
mod project;
mod prompts;
mod publishing;
mod remotion;
mod resources;
mod secrets;
mod shop;
mod slot_registry;
mod social;
mod system;
mod telegram;
mod tui;
mod web_profile;
mod zalo;

const SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    request_id: String,
    schema_version: u32,
    command: String,
    input: Value,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Response {
    schema_version: u32,
    request_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<ErrorBody>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct ErrorBody {
    code: &'static str,
    message: String,
    retryable: bool,
    request_id: String,
}

fn platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "unknown"
    }
}

fn ping_data() -> Value {
    json!({ "appVersion": env!("CARGO_PKG_VERSION"), "platform": platform() })
}

fn command_names() -> &'static [&'static str] {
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
        "ai_cli_detect",        "ai_anthropic_models",
        "ai_openai_models",
        "ai_cli_start",
        "ai_cli_poll",
        "ai_cli_cancel",
        "ai_cli_login",
        "ai_prompt_build",
        "secret_status",
        "secret_set",
        "secret_manage",
        "secret_clear",
        "mcp_list",
        "mcp_save",
        "mcp_delete",
        "mcp_set_enabled",
        "mcp_test",
    ]
}

fn response_ok(request_id: String, data: Value) -> Response {
    Response {
        schema_version: SCHEMA_VERSION,
        request_id,
        data: Some(data),
        error: None,
    }
}

fn response_error(request_id: String, code: &'static str, message: impl Into<String>) -> Response {
    Response {
        schema_version: SCHEMA_VERSION,
        request_id: request_id.clone(),
        data: None,
        error: Some(ErrorBody {
            code,
            message: message.into(),
            retryable: false,
            request_id,
        }),
    }
}

fn response_from(request_id: String, result: Result<Value, String>) -> Response {
    match result {
        Ok(data) => response_ok(request_id, data),
        Err(message) => response_error(request_id, "INVALID_INPUT", message),
    }
}

fn response_serialized<T: Serialize>(request_id: String, data: T) -> Response {
    match serde_json::to_value(data) {
        Ok(data) => response_ok(request_id, data),
        Err(_) => response_error(request_id, "INTERNAL", "Không mã hóa được phản hồi CLI."),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChatStartInput {
    job_id: String,
    provider: String,
    model: String,
    #[serde(default)]
    effort: Option<String>,
    #[serde(default)]
    use_apps: Option<bool>,
    prompt: String,
    #[serde(default)]
    images: Option<Vec<String>>,
    web_search: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChatJobInput {
    job_id: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EmptyInput {}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProviderInput {
    provider: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SecretSetInput {
    name: String,
    value: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SecretManageInput {
    name: String,
    id: String,
    remove: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SecretClearInput {
    name: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct IdInput {
    id: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProcessInput {
    pid: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SystemOverviewInput {
    sort: Option<String>,
    query: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProjectSaveInput {
    id: String,
    json: String,
    keep: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NameInput {
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StatePutInput {
    name: String,
    json: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StorageSetInput {
    path: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MediaGenStartInput {
    request_id: String,
    kind: String,
    prompt: String,
    aspect_ratio: String,
    duration_seconds: Option<u32>,
    refs: Vec<media::RefImage>,
    provider: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MediaGenPollInput {
    request_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RemotionStartInput {
    request_id: String,
    provider: String,
    description: String,
    aspect_ratio: String,
    duration_seconds: u32,
    references: Option<Vec<remotion::ReferenceImage>>,
    style: Option<String>,
    font: Option<String>,
    narration: Option<String>,
    voice: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RemotionPollInput {
    request_id: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ZaloCallInput {
    command: String,
    args: Value,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct McpSaveInput {
    input: ai::mcp::AppInput,
}

static ZALO_SERVICE: OnceLock<Mutex<Option<zalo::LocalZaloService>>> = OnceLock::new();

fn allowed_zalo_args(command: &str, args: &Value) -> bool {
    let Some(object) = args.as_object() else {
        return false;
    };
    let fields: &[&str] = match command {
        "zalo_link_preview" => &["account", "thread", "group", "id"],
        "zalo_cached_load" => &["account", "thread", "limit"],
        "zalo_accounts" | "zalo_cleanup_sessions" | "zalo_restore_background" => &[],
        "zalo_start" => &["attemptId"],
        "zalo_restore" => &["attemptId", "account"],
        "zalo_forget_session" => &["account"],
        "zalo_stop" => &["account", "qrOnly"],
        "zalo_download_attachment" => &["threadId", "group", "messageId", "account", "maxBytes"],
        "zalo_verify_direct" | "zalo_group_history" => &["threadId", "account"],
        "zalo_phone_sync" => &["account"],
        "zalo_groups_sync" => &["account"],
        "zalo_read_only_configure" => &["accounts", "threads", "deniedThreads"],
        "zalo_typing" => &["account", "threadId", "group", "automated"],
        "zalo_react" => &[
            "account",
            "threadId",
            "group",
            "messageId",
            "emoji",
            "requestId",
        ],
        "zalo_undo" => &["account", "threadId", "group", "messageId", "requestId"],
        "zalo_send" => &[
            "threadId",
            "group",
            "text",
            "requestId",
            "quoteId",
            "account",
            "automated",
        ],
        "zalo_sticker_pack" => &["link"],
        "zalo_sticker_store" => &[],
        "zalo_sticker_suggest" => &["account", "keyword"],
        "zalo_send_sticker" => &["account", "threadId", "group", "stickerId", "requestId"],
        "zalo_send_file" => &[
            "threadId",
            "group",
            "filename",
            "data",
            "width",
            "height",
            "requestId",
            "account",
            "more",
        ],
        _ => return false,
    };
    object.keys().all(|key| fields.contains(&key.as_str()))
}

fn call_zalo(command: String, args: Value) -> Result<Value, String> {
    if !allowed_zalo_args(&command, &args) {
        return Err("Yêu cầu Zalo không hợp lệ.".to_owned());
    }
    let service_lock = ZALO_SERVICE.get_or_init(|| Mutex::new(None));
    // Lệnh trước có crash thì khóa này bị đánh dấu hỏng; dữ liệu bên trong vẫn dùng được sau khi kiểm tra.
    let mut service = service_lock
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(service) = service.as_mut() {
        service.recover();
    }
    if service.is_none() {
        let root = dirs::data_dir()
            .ok_or_else(|| "Không tìm được thư mục dữ liệu.".to_owned())?
            .join("app.luminaveyra.desktop");
        *service = Some(zalo::LocalZaloService::new(
            root,
            std::sync::Arc::new(|topic, event| events::publish(topic, event)),
        )?);
    }
    service
        .as_ref()
        .ok_or_else(|| "Không mở được dịch vụ Zalo.".to_owned())?
        .command(&command, &args)
}

async fn dispatch_async(request: Request) -> Response {
    let request_id = request.request_id;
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
            request_id,
            "SCHEMA_INCOMPATIBLE",
            "Phiên bản contract không tương thích.",
        );
    }
    match request.command.as_str() {
        "app_ping" if serde_json::from_value::<EmptyInput>(request.input.clone()).is_ok() => {
            response_ok(request_id, ping_data())
        }
        "app_ping" => response_error(request_id, "INVALID_INPUT", "Input app_ping không hợp lệ."),
        "resources_snapshot"
            if serde_json::from_value::<EmptyInput>(request.input.clone()).is_ok() =>
        {
            match resources::resources_snapshot().await {
                Ok(snapshot) => response_serialized(request_id, snapshot),
                Err(message) => response_error(request_id, "INTERNAL", message),
            }
        }
        "resources_snapshot" => response_error(
            request_id,
            "INVALID_INPUT",
            "Input resources_snapshot không hợp lệ.",
        ),
        "resources_stop" => {
            let input = match serde_json::from_value::<ProcessInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu dừng tiến trình không hợp lệ.",
                    )
                }
            };
            match resources::resources_stop(input.pid).await {
                Ok(()) => response_ok(request_id, json!({})),
                Err(message) => response_error(request_id, "CAPABILITY_UNAVAILABLE", message),
            }
        }
        "system_app_storage"
            if serde_json::from_value::<EmptyInput>(request.input.clone()).is_ok() =>
        {
            match system::app_storage().await {
                Ok(storage) => response_serialized(request_id, storage),
                Err(message) => response_error(request_id, "INTERNAL", message),
            }
        }
        "system_overview" => {
            let input = match serde_json::from_value::<SystemOverviewInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu thông tin hệ thống không hợp lệ.",
                    )
                }
            };
            match system::system_overview(input.sort, input.query).await {
                Ok(overview) => response_serialized(request_id, overview),
                Err(message) => response_error(request_id, "INTERNAL", message),
            }
        }
        "project_store_list"
            if serde_json::from_value::<EmptyInput>(request.input.clone()).is_ok() =>
        {
            match tokio::task::spawn_blocking(project::project_store_list).await {
                Ok(Ok(projects)) => response_serialized(request_id, projects),
                _ => response_error(request_id, "INTERNAL", "Không đọc được project đã lưu."),
            }
        }
        "project_store_list" => response_error(
            request_id,
            "INVALID_INPUT",
            "Input project_store_list không hợp lệ.",
        ),
        "project_store_save" => {
            let input = match serde_json::from_value::<ProjectSaveInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu lưu project không hợp lệ.",
                    )
                }
            };
            match tokio::task::spawn_blocking(move || {
                project::project_store_save(input.id, input.json, input.keep)
            })
            .await
            {
                Ok(Ok(())) => response_ok(request_id, json!({})),
                Ok(Err(message)) => response_error(request_id, "INVALID_INPUT", message),
                Err(_) => response_error(request_id, "INTERNAL", "Không ghi được project."),
            }
        }
        "project_store_remove" => {
            let input = match serde_json::from_value::<IdInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu xóa project không hợp lệ.",
                    )
                }
            };
            match tokio::task::spawn_blocking(move || project::project_store_remove(input.id)).await
            {
                Ok(Ok(())) => response_ok(request_id, json!({})),
                Ok(Err(message)) => response_error(request_id, "INVALID_INPUT", message),
                Err(_) => response_error(request_id, "INTERNAL", "Không xóa được project."),
            }
        }
        "app_state_get" => {
            let input = match serde_json::from_value::<NameInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu đọc trạng thái không hợp lệ.",
                    )
                }
            };
            match tokio::task::spawn_blocking(move || project::app_state_get(input.name)).await {
                Ok(Ok(state)) => response_serialized(request_id, state),
                Ok(Err(message)) => response_error(request_id, "INVALID_INPUT", message),
                Err(_) => response_error(request_id, "INTERNAL", "Không đọc được trạng thái."),
            }
        }
        "app_state_put" => {
            let input = match serde_json::from_value::<StatePutInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu lưu trạng thái không hợp lệ.",
                    )
                }
            };
            match tokio::task::spawn_blocking(move || {
                project::app_state_put(input.name, input.json)
            })
            .await
            {
                Ok(Ok(())) => response_ok(request_id, json!({})),
                Ok(Err(message)) => response_error(request_id, "INVALID_INPUT", message),
                Err(_) => response_error(request_id, "INTERNAL", "Không ghi được trạng thái."),
            }
        }
        "storage_location_get"
            if serde_json::from_value::<EmptyInput>(request.input.clone()).is_ok() =>
        {
            match tokio::task::spawn_blocking(project::storage_location_get).await {
                Ok(Ok(location)) => response_serialized(request_id, location),
                _ => response_error(request_id, "INTERNAL", "Không đọc được nơi lưu trữ."),
            }
        }
        "storage_location_get" => response_error(
            request_id,
            "INVALID_INPUT",
            "Input storage_location_get không hợp lệ.",
        ),
        "storage_location_set" => {
            let input = match serde_json::from_value::<StorageSetInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu đổi nơi lưu trữ không hợp lệ.",
                    )
                }
            };
            match tokio::task::spawn_blocking(move || project::storage_location_set(input.path))
                .await
            {
                Ok(Ok(location)) => response_serialized(request_id, location),
                Ok(Err(message)) => response_error(request_id, "INVALID_INPUT", message),
                Err(_) => response_error(request_id, "INTERNAL", "Không đổi được nơi lưu trữ."),
            }
        }
        "storage_location_suggestions"
            if serde_json::from_value::<EmptyInput>(request.input.clone()).is_ok() =>
        {
            response_serialized(request_id, project::storage_location_suggestions())
        }
        "storage_location_suggestions" => response_error(
            request_id,
            "INVALID_INPUT",
            "Input storage_location_suggestions không hợp lệ.",
        ),
        "media_gen_configured"
            if serde_json::from_value::<EmptyInput>(request.input.clone()).is_ok() =>
        {
            response_ok(request_id, json!(media::media_gen_configured()))
        }
        "media_gen_configured" => response_error(
            request_id,
            "INVALID_INPUT",
            "Input media_gen_configured không hợp lệ.",
        ),
        "media_gen_providers"
            if serde_json::from_value::<EmptyInput>(request.input.clone()).is_ok() =>
        {
            response_serialized(request_id, media::media_gen_providers())
        }
        "media_gen_providers" => response_error(
            request_id,
            "INVALID_INPUT",
            "Input media_gen_providers không hợp lệ.",
        ),
        "media_gen_start" => {
            let input = match serde_json::from_value::<MediaGenStartInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu tạo nội dung không hợp lệ.",
                    )
                }
            };
            match media::media_gen_start(
                input.request_id,
                input.kind,
                input.prompt,
                input.aspect_ratio,
                input.duration_seconds,
                input.refs,
                input.provider,
            ) {
                Ok(()) => response_ok(request_id, json!({})),
                Err(message) => response_error(request_id, "INVALID_INPUT", message),
            }
        }
        "media_gen_poll" => {
            let input = match serde_json::from_value::<MediaGenPollInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu kiểm tra tạo nội dung không hợp lệ.",
                    )
                }
            };
            match media::media_gen_poll(input.request_id) {
                Ok(poll) => response_serialized(request_id, poll),
                Err(message) => response_error(request_id, "INVALID_INPUT", message),
            }
        }
        "remotion_gen_providers"
            if serde_json::from_value::<EmptyInput>(request.input.clone()).is_ok() =>
        {
            response_serialized(request_id, remotion::remotion_gen_providers())
        }
        "remotion_gen_providers" => response_error(
            request_id,
            "INVALID_INPUT",
            "Input remotion_gen_providers không hợp lệ.",
        ),
        "remotion_gen_start" => {
            let input = match serde_json::from_value::<RemotionStartInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu tạo video Remotion không hợp lệ.",
                    )
                }
            };
            match remotion::remotion_gen_start(
                input.request_id,
                input.provider,
                input.description,
                input.aspect_ratio,
                input.duration_seconds,
                input.references,
                input.style,
                input.font,
                input.narration,
                input.voice,
            ) {
                Ok(()) => response_ok(request_id, json!({})),
                Err(message) => response_error(request_id, "INVALID_INPUT", message),
            }
        }
        "remotion_gen_poll" => {
            let input = match serde_json::from_value::<RemotionPollInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu kiểm tra video Remotion không hợp lệ.",
                    )
                }
            };
            match remotion::remotion_gen_poll(input.request_id) {
                Ok(poll) => response_serialized(request_id, poll),
                Err(message) => response_error(request_id, "INVALID_INPUT", message),
            }
        }
        command if local::COMMANDS.contains(&command) => {
            match local::command(command, request.input).await {
                Ok(data) => response_ok(request_id, data),
                Err(message) => response_error(request_id, "INVALID_INPUT", message),
            }
        }
        command if publishing::COMMANDS.contains(&command) => {
            match publishing::command(command, request.input).await {
                Ok(data) => response_ok(request_id, data),
                Err(message) => response_error(request_id, "INVALID_INPUT", message),
            }
        }
        command if social::COMMANDS.contains(&command) => {
            match social::command(command, request.input).await {
                Ok(data) => response_ok(request_id, data),
                Err(message) => response_error(request_id, "INVALID_INPUT", message),
            }
        }
        command if comments::COMMANDS.contains(&command) => {
            match comments::command(command, request.input).await {
                Ok(data) => response_ok(request_id, data),
                Err(message) => response_error(request_id, "INVALID_INPUT", message),
            }
        }
        command if linkedin::COMMANDS.contains(&command) => {
            match linkedin::command(command, request.input).await {
                Ok(data) => response_ok(request_id, data),
                Err(message) => response_error(request_id, "INVALID_INPUT", message),
            }
        }
        "zalo_call" => {
            let input = match serde_json::from_value::<ZaloCallInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu Zalo không hợp lệ.",
                    )
                }
            };
            match tokio::task::spawn_blocking(move || call_zalo(input.command, input.args)).await {
                Ok(Ok(data)) => response_ok(request_id, data),
                Ok(Err(message)) => response_error(request_id, "INVALID_INPUT", message),
                Err(_) => response_error(request_id, "INTERNAL", "Không xử lý được yêu cầu Zalo."),
            }
        }
        "ai_cli_detect" if serde_json::from_value::<EmptyInput>(request.input.clone()).is_ok() => {
            response_serialized(request_id, ai::cli::ai_cli_detect())
        }
        "ai_cli_detect" => response_error(
            request_id,
            "INVALID_INPUT",
            "Input ai_cli_detect không hợp lệ.",
        ),
        "ai_anthropic_models"
            if serde_json::from_value::<EmptyInput>(request.input.clone()).is_ok() =>
        {
            match ai::cli::ai_anthropic_models().await {
                Ok(models) => response_serialized(request_id, models),
                Err(message) => response_error(request_id, "INTERNAL", message),
            }
        }
        "ai_anthropic_models" => response_error(
            request_id,
            "INVALID_INPUT",
            "Input ai_anthropic_models không hợp lệ.",
        ),
        "ai_openai_models"
            if serde_json::from_value::<EmptyInput>(request.input.clone()).is_ok() =>
        {
            match ai::cli::ai_openai_models().await {
                Ok(models) => response_serialized(request_id, models),
                Err(message) => response_error(request_id, "INTERNAL", message),
            }
        }
        "ai_openai_models" => response_error(
            request_id,
            "INVALID_INPUT",
            "Input ai_openai_models không hợp lệ.",
        ),
        "ai_prompt_build" => {
            match serde_json::from_value::<prompts::PromptSpec>(request.input) {
                Ok(spec) => match prompts::build(spec) {
                    Ok(prompt) => response_ok(request_id, Value::String(prompt)),
                    Err(message) => response_error(request_id, "INVALID_INPUT", message),
                },
                Err(_) => response_error(
                    request_id,
                    "INVALID_INPUT",
                    "Input ai_prompt_build không hợp lệ.",
                ),
            }
        }
        "ai_cli_start" => {
            let input = match serde_json::from_value::<ChatStartInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu chat AI không hợp lệ.",
                    )
                }
            };
            match ai::cli::ai_cli_start_backend(
                input.job_id,
                input.provider,
                input.model,
                input.effort,
                input.prompt,
                input.use_apps,
                input.images,
                input.web_search,
            ) {
                Ok(()) => response_ok(request_id, json!({})),
                Err(message) => response_error(request_id, "INTERNAL", message),
            }
        }
        "ai_cli_poll" => {
            let input = match serde_json::from_value::<ChatJobInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu kiểm tra chat AI không hợp lệ.",
                    )
                }
            };
            match ai::cli::ai_cli_poll(input.job_id) {
                Ok(result) => match serde_json::to_value(result) {
                    Ok(data) => response_ok(request_id, data),
                    Err(_) => {
                        response_error(request_id, "INTERNAL", "Không đọc được trạng thái chat AI.")
                    }
                },
                Err(message) => response_error(request_id, "NOT_FOUND", message),
            }
        }
        "ai_cli_cancel" => {
            let input = match serde_json::from_value::<ChatJobInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu dừng chat AI không hợp lệ.",
                    )
                }
            };
            match ai::cli::ai_cli_cancel(input.job_id) {
                Ok(()) => response_ok(request_id, json!({})),
                Err(message) => response_error(request_id, "NOT_FOUND", message),
            }
        }
        "ai_cli_login" => {
            let input = match serde_json::from_value::<ProviderInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu đăng nhập AI không hợp lệ.",
                    )
                }
            };
            match ai::cli::ai_cli_login(input.provider) {
                Ok(()) => response_ok(request_id, json!({})),
                Err(message) => response_error(request_id, "INTERNAL", message),
            }
        }
        "secret_status" if serde_json::from_value::<EmptyInput>(request.input.clone()).is_ok() => {
            response_serialized(request_id, secrets::secret_status())
        }
        "secret_status" => response_error(
            request_id,
            "INVALID_INPUT",
            "Input secret_status không hợp lệ.",
        ),
        "secret_set" => {
            let input = match serde_json::from_value::<SecretSetInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu lưu key không hợp lệ.",
                    )
                }
            };
            match secrets::secret_set(input.name, input.value) {
                Ok(()) => response_ok(request_id, json!({})),
                Err(message) => response_error(request_id, "INVALID_INPUT", message),
            }
        }
        "secret_manage" => {
            let input = match serde_json::from_value::<SecretManageInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu quản lý key không hợp lệ.",
                    )
                }
            };
            match secrets::secret_manage(input.name, input.id, input.remove) {
                Ok(()) => response_ok(request_id, json!({})),
                Err(message) => response_error(request_id, "INVALID_INPUT", message),
            }
        }
        "secret_clear" => {
            let input = match serde_json::from_value::<SecretClearInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu xóa key không hợp lệ.",
                    )
                }
            };
            match secrets::secret_clear(input.name) {
                Ok(()) => response_ok(request_id, json!({})),
                Err(message) => response_error(request_id, "INVALID_INPUT", message),
            }
        }
        "mcp_list" if serde_json::from_value::<EmptyInput>(request.input.clone()).is_ok() => {
            response_serialized(request_id, ai::mcp::mcp_list())
        }
        "mcp_list" => response_error(request_id, "INVALID_INPUT", "Input mcp_list không hợp lệ."),
        "mcp_save" => {
            let input = match serde_json::from_value::<McpSaveInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu lưu MCP không hợp lệ.",
                    )
                }
            };
            match ai::mcp::mcp_save(input.input) {
                Ok(result) => response_serialized(request_id, result),
                Err(message) => response_error(request_id, "INVALID_INPUT", message),
            }
        }
        "mcp_delete" => {
            let input = match serde_json::from_value::<IdInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu xóa MCP không hợp lệ.",
                    )
                }
            };
            match ai::mcp::mcp_delete(input.id) {
                Ok(()) => response_ok(request_id, json!({})),
                Err(message) => response_error(request_id, "INVALID_INPUT", message),
            }
        }
        "mcp_set_enabled" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase", deny_unknown_fields)]
            struct SetEnabledInput {
                id: String,
                enabled: bool,
            }
            let input = match serde_json::from_value::<SetEnabledInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu cập nhật MCP không hợp lệ.",
                    )
                }
            };
            match ai::mcp::mcp_set_enabled(input.id, input.enabled) {
                Ok(result) => response_serialized(request_id, result),
                Err(message) => response_error(request_id, "INVALID_INPUT", message),
            }
        }
        "mcp_test" => {
            let input = match serde_json::from_value::<IdInput>(request.input) {
                Ok(input) => input,
                Err(_) => {
                    return response_error(
                        request_id,
                        "INVALID_INPUT",
                        "Yêu cầu kiểm tra MCP không hợp lệ.",
                    )
                }
            };
            match ai::mcp::mcp_test(input.id).await {
                Ok(result) => response_serialized(request_id, result),
                Err(message) => response_error(request_id, "INTERNAL", message),
            }
        }
        command if command.starts_with("identity_") => {
            response_from(request_id, identity::dispatch(command, request.input).await)
        }
        command if command.starts_with("mail_") => {
            response_from(request_id, mail::dispatch(command, request.input).await)
        }
        command if command.starts_with("telegram_") => {
            response_from(request_id, telegram::dispatch(command, request.input).await)
        }
        command if command.starts_with("cleanup_") => {
            response_from(request_id, cleanup::dispatch(command, request.input).await)
        }
        _ => response_error(
            request_id,
            "CAPABILITY_UNAVAILABLE",
            "Command chưa được CLI runtime hỗ trợ.",
        ),
    }
}

fn dispatch(request: Request) -> Response {
    ai::cli::runtime().block_on(dispatch_async(request))
}

fn run_server() -> io::Result<()> {
    let stdin = io::stdin();
    let mut stdout = io::BufWriter::new(io::stdout().lock());
    for line in stdin.lock().lines() {
        let response = match line {
            Ok(line) if line.trim().is_empty() => continue,
            Ok(line) => match serde_json::from_str::<Request>(&line) {
                Ok(request) => dispatch(request),
                Err(_) => response_error(
                    "unknown".to_owned(),
                    "INVALID_INPUT",
                    "Request JSON không hợp lệ.",
                ),
            },
            Err(error) => return Err(error),
        };
        serde_json::to_writer(&mut stdout, &response)?;
        stdout.write_all(b"\n")?;
        stdout.flush()?;
    }
    Ok(())
}

#[derive(Clone)]
struct HttpState {
    token: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EventsQuery {
    after: Option<u64>,
}

fn allowed_origin(origin: &str) -> bool {
    matches!(
        origin,
        "tauri://localhost"
            | "http://tauri.localhost"
            | "https://tauri.localhost"
            | "http://localhost:1420"
            | "http://127.0.0.1:1420"
    )
    // `tauri dev` phục vụ giao diện ở cổng 5174 (devUrl); bản phát hành không nhận origin này.
    || (cfg!(debug_assertions) && origin == "http://127.0.0.1:5174")
}

fn constant_time_equal(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    left.iter()
        .zip(right)
        .fold(0u8, |difference, (a, b)| difference | (a ^ b))
        == 0
}

async fn authorize_http(
    State(state): State<HttpState>,
    request: HttpRequest<Body>,
    next: Next,
) -> HttpResponse<Body> {
    let origin = request
        .headers()
        .get(ORIGIN)
        .and_then(|value| value.to_str().ok())
        .filter(|origin| allowed_origin(origin));
    let Some(origin) = origin else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let Ok(origin_header) = HeaderValue::from_str(origin) else {
        return StatusCode::FORBIDDEN.into_response();
    };

    let mut response = if request.method() == Method::OPTIONS {
        let requested_method = request
            .headers()
            .get("access-control-request-method")
            .and_then(|value| value.to_str().ok());
        let requested_headers = request
            .headers()
            .get("access-control-request-headers")
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .split(',')
            .map(|value| value.trim().to_ascii_lowercase())
            .all(|value| value == "authorization" || value == "content-type");
        if !matches!(requested_method, Some("POST" | "GET" | "PUT")) || !requested_headers {
            StatusCode::FORBIDDEN.into_response()
        } else {
            StatusCode::NO_CONTENT.into_response()
        }
    } else {
        let expected = format!("Bearer {}", state.token);
        let provided = request
            .headers()
            .get(AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default();
        if !constant_time_equal(provided.as_bytes(), expected.as_bytes()) {
            StatusCode::UNAUTHORIZED.into_response()
        } else {
            next.run(request).await
        }
    };

    response
        .headers_mut()
        .insert(ACCESS_CONTROL_ALLOW_ORIGIN, origin_header);
    response
        .headers_mut()
        .insert(VARY, HeaderValue::from_static("Origin"));
    response.headers_mut().insert(
        ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("POST, GET, PUT, OPTIONS"),
    );
    response.headers_mut().insert(
        ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Authorization, Content-Type"),
    );
    response
}

async fn http_dispatch(Json(request): Json<Request>) -> Json<Response> {
    Json(dispatch_async(request).await)
}

async fn http_events(Query(query): Query<EventsQuery>) -> Json<Value> {
    let (events, latest, lost) = events::wait_for_events(query.after.unwrap_or(0)).await;
    Json(json!({ "events": events, "latest": latest, "lost": lost }))
}

/// Video export carries its clips in the request, far above the normal dispatch limit.
async fn http_video_export(Json(request): Json<Request>) -> axum::response::Response {
    if request.command != "video_export_start" {
        return StatusCode::BAD_REQUEST.into_response();
    }
    Json(dispatch_async(request).await).into_response()
}

async fn http_blob_put(
    HttpPath((id, name)): HttpPath<(String, String)>,
    body: Bytes,
) -> impl IntoResponse {
    match tokio::task::spawn_blocking(move || project::project_store_blob_put(&id, &name, &body))
        .await
    {
        Ok(Ok(())) => StatusCode::NO_CONTENT.into_response(),
        Ok(Err(_)) => StatusCode::BAD_REQUEST.into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

async fn http_blob_get(HttpPath((id, name)): HttpPath<(String, String)>) -> impl IntoResponse {
    match tokio::task::spawn_blocking(move || project::project_store_blob_get(&id, &name)).await {
        Ok(Ok(bytes)) => (
            StatusCode::OK,
            [("content-type", "application/octet-stream")],
            Body::from(bytes),
        )
            .into_response(),
        Ok(Err(_)) => StatusCode::NOT_FOUND.into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

async fn serve_http() -> Result<(), String> {
    let mut random = [0u8; 32];
    getrandom::fill(&mut random).map_err(|_| "Không tạo được mã phiên dịch vụ an toàn.")?;
    let token = random
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let state = HttpState {
        token: token.clone(),
    };
    let app = Router::new()
        .route(
            "/v1/dispatch",
            post(http_dispatch)
                .options(|| async { StatusCode::NO_CONTENT })
                .layer(DefaultBodyLimit::max(project::MAX_JSON_BYTES)),
        )
        .route(
            "/v1/video-export",
            post(http_video_export)
                .options(|| async { StatusCode::NO_CONTENT })
                .layer(DefaultBodyLimit::max(local::MAX_EXPORT_BODY_BYTES)),
        )
        .route(
            "/v1/events",
            get(http_events).options(|| async { StatusCode::NO_CONTENT }),
        )
        .route(
            "/v1/projects/{id}/blobs/{name}",
            get(http_blob_get)
                .put(http_blob_put)
                .options(|| async { StatusCode::NO_CONTENT })
                .layer(DefaultBodyLimit::max(project::MAX_BLOB_BYTES)),
        )
        .route_layer(middleware::from_fn_with_state(state, authorize_http))
        .with_state(HttpState {
            token: token.clone(),
        });
    publishing::start_scheduler();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| "Không mở được dịch vụ Lumina cục bộ.")?;
    let port = listener
        .local_addr()
        .map_err(|_| "Không xác định được cổng dịch vụ Lumina.")?
        .port();

    let ready = json!({
        "kind": "lumina-service-ready",
        "schemaVersion": SCHEMA_VERSION,
        "port": port,
        "token": token,
    });
    let mut stdout = io::BufWriter::new(io::stdout().lock());
    serde_json::to_writer(&mut stdout, &ready).map_err(|_| "Không gửi được tín hiệu sẵn sàng.")?;
    stdout
        .write_all(b"\n")
        .and_then(|()| stdout.flush())
        .map_err(|_| "Không gửi được tín hiệu sẵn sàng.")?;
    drop(stdout);

    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .map_err(|_| "Dịch vụ Lumina cục bộ đã dừng.".to_owned())
}

/// App không đọc stderr của tiến trình nền, nên ghi chỗ crash ra tệp để còn tìm nguyên nhân.
fn log_panics() {
    let Some(path) = dirs::data_dir().map(|dir| dir.join("app.luminaveyra.desktop/lumina-panic.log"))
    else {
        return;
    };
    std::panic::set_hook(Box::new(move |info| {
        use std::io::Write;
        let seconds = std::time::UNIX_EPOCH.elapsed().map_or(0, |time| time.as_secs());
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
        {
            let _ = writeln!(file, "{seconds} {info}");
        }
        eprintln!("{info}");
    }));
}

fn run_http_server() -> io::Result<()> {
    log_panics();
    tui::load_google_env();
    ai::cli::runtime()
        .block_on(serve_http())
        .map_err(io::Error::other)
}

fn print_ping(json_output: bool) {
    if json_output {
        println!("{}", ping_data());
    } else {
        println!("Lumina {} ({})", env!("CARGO_PKG_VERSION"), platform());
    }
}

fn print_commands(json_output: bool) {
    if json_output {
        println!(
            "{}",
            json!({ "schemaVersion": SCHEMA_VERSION, "commands": command_names() })
        );
    } else {
        for command in command_names() {
            println!("{command}");
        }
    }
}

#[derive(Clone)]
struct ChatTurn {
    role: &'static str,
    text: String,
}

const CHAT_CONTEXT_LIMIT: usize = 18_000;

fn chat_prompt(history: &[ChatTurn], current: &str) -> String {
    if current.chars().count() >= CHAT_CONTEXT_LIMIT {
        return current.to_owned();
    }

    let mut context = String::new();
    let mut context_chars = 0;
    for turn in history.iter().rev() {
        let entry = format!("{}: {}\n", turn.role, turn.text);
        let entry_chars = entry.chars().count();
        if context_chars + entry_chars + current.chars().count() + 32 > CHAT_CONTEXT_LIMIT {
            break;
        }
        context.insert_str(0, &entry);
        context_chars += entry_chars;
    }

    if context.is_empty() {
        current.to_owned()
    } else {
        format!("Lịch sử gần đây:\n{context}\nTin nhắn mới: {current}")
    }
}

fn chat_turn(prompt: &str) -> Result<String, String> {
    static NEXT_JOB: AtomicU64 = AtomicU64::new(1);
    let job_id = format!(
        "lumina-{}-{}",
        std::process::id(),
        NEXT_JOB.fetch_add(1, Ordering::Relaxed)
    );
    ai::cli::ai_cli_start_backend(
        job_id.clone(),
        "claude".to_owned(),
        "default".to_owned(),
        None,
        prompt.to_owned(),
        None,
        None,
        None,
    )
    .map_err(|message| {
        format!(
            "{message}\nKiểm tra Claude Code CLI đã được cài và đăng nhập bằng `claude`, rồi thử lại."
        )
    })?;

    let mut shown_chars = 0;
    loop {
        let result = ai::cli::ai_cli_poll(job_id.clone())?;
        let state =
            serde_json::to_value(result).map_err(|_| "Không đọc được phản hồi AI.".to_owned())?;
        let text = state["text"].as_str().unwrap_or_default();
        let char_count = text.chars().count();
        if char_count > shown_chars {
            print!("{}", text.chars().skip(shown_chars).collect::<String>());
            io::stdout().flush().map_err(|error| error.to_string())?;
            shown_chars = char_count;
        }
        match state["status"].as_str().unwrap_or_default() {
            "done" => {
                if !text.is_empty() {
                    println!();
                }
                return Ok(text.to_owned());
            }
            "error" => {
                return Err(state["error"]
                    .as_str()
                    .unwrap_or("Yêu cầu AI thất bại.")
                    .to_owned())
            }
            "cancelled" => return Err("Đã dừng yêu cầu AI.".to_owned()),
            _ => thread::sleep(Duration::from_millis(250)),
        }
    }
}

fn run_chat() -> io::Result<()> {
    tui::load_google_env();
    let screen = tui::Screen::detect();
    screen.welcome();
    tui::connection_status(&screen);
    tui::account(&screen);
    screen.location();
    let mut history: Vec<ChatTurn> = Vec::new();
    loop {
        let Some(line) = screen.read_input()? else {
            println!("\nĐã đóng Lumina Veyra AI.");
            return Ok(());
        };
        let input = line.trim();
        match input {
            "/exit" | "/quit" => {
                println!("Đã đóng Lumina Veyra AI.");
                return Ok(());
            }
            "/help" => {
                println!("Nhập tin nhắn để trò chuyện. Lệnh: /help, /login, /logout, /exit, /quit.\n");
                continue;
            }
            "/login" => {
                tui::sign_in(&screen);
                continue;
            }
            "/logout" => {
                tui::sign_out(&screen);
                continue;
            }
            "" => continue,
            _ => {}
        }

        let prompt = chat_prompt(&history, input);
        print!("Veyra › ");
        io::stdout().flush()?;
        match chat_turn(&prompt) {
            Ok(reply) => {
                history.push(ChatTurn {
                    role: "Bạn",
                    text: input.to_owned(),
                });
                history.push(ChatTurn {
                    role: "Veyra",
                    text: reply,
                });
            }
            Err(message) => eprintln!("\nVeyra › Lỗi: {message}"),
        }
        println!();
    }
}

fn main() {
    let mut args = std::env::args().skip(1);
    let mut json_output = false;
    let mut command = None;
    for arg in args.by_ref() {
        match arg.as_str() {
            "--json" => json_output = true,
            value if command.is_none() => command = Some(value.to_owned()),
            _ => {
                eprintln!("lumina: đối số không được hỗ trợ");
                std::process::exit(2);
            }
        }
    }
    let result = match command.as_deref() {
        Some("ping") => {
            print_ping(json_output);
            Ok(())
        }
        Some("commands") => {
            print_commands(json_output);
            Ok(())
        }
        Some("chat") => run_chat(),
        Some("serve") => run_server(),
        Some("serve-http") => run_http_server(),
        Some("linkedin-connect") => linkedin::connect_from_stdin().map_err(io::Error::other),
        _ => {
            eprintln!("Usage: lumina [--json] <ping|commands|chat|serve|serve-http>");
            std::process::exit(2);
        }
    };
    if let Err(error) = result {
        eprintln!("lumina: {error}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::{dispatch, Request, SCHEMA_VERSION};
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
        assert_eq!(response.data.expect("data")["platform"], super::platform());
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

#[cfg(test)]
mod zalo_args_tests {
    #[test]
    fn a_photo_batch_is_an_accepted_argument() {
        let args = serde_json::json!({"threadId":"1", "group":false, "filename":"a.png", "data":"", "width":1, "height":1, "requestId":"r", "more":[]});
        assert!(super::allowed_zalo_args("zalo_send_file", &args));
    }
}
