use super::LocalZaloService;
use lumina_common::events;
use lumina_protocol::response_error;
use lumina_protocol::response_ok;
use lumina_protocol::Request;
use lumina_protocol::Response;
use serde::Deserialize;
use serde_json::Value;
use std::sync::{Mutex, OnceLock};

static ZALO_SERVICE: OnceLock<Mutex<Option<LocalZaloService>>> = OnceLock::new();

const ZALO_ARGUMENTS: &[(&str, &[&str])] = &[
    ("zalo_link_preview", &["account", "thread", "group", "id"]),
    ("zalo_cached_load", &["account", "thread", "limit"]),
    ("zalo_accounts", &[]),
    ("zalo_cleanup_sessions", &[]),
    ("zalo_restore_background", &[]),
    ("zalo_start", &["attemptId"]),
    ("zalo_restore", &["attemptId", "account"]),
    ("zalo_forget_session", &["account"]),
    ("zalo_stop", &["account", "qrOnly"]),
    (
        "zalo_download_attachment",
        &["threadId", "group", "messageId", "account", "maxBytes"],
    ),
    ("zalo_verify_direct", &["threadId", "account"]),
    ("zalo_group_history", &["threadId", "account"]),
    ("zalo_phone_sync", &["account"]),
    ("zalo_groups_sync", &["account"]),
    (
        "zalo_read_only_configure",
        &["accounts", "threads", "deniedThreads"],
    ),
    (
        "zalo_typing",
        &["account", "threadId", "group", "automated"],
    ),
    (
        "zalo_react",
        &[
            "account",
            "threadId",
            "group",
            "messageId",
            "emoji",
            "requestId",
        ],
    ),
    (
        "zalo_undo",
        &["account", "threadId", "group", "messageId", "requestId"],
    ),
    (
        "zalo_send",
        &[
            "threadId",
            "group",
            "text",
            "requestId",
            "quoteId",
            "account",
            "automated",
        ],
    ),
    ("zalo_sticker_pack", &["link"]),
    ("zalo_sticker_store", &[]),
    ("zalo_sticker_suggest", &["account", "keyword"]),
    (
        "zalo_send_sticker",
        &["account", "threadId", "group", "stickerId", "requestId"],
    ),
    (
        "zalo_send_file",
        &[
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
    ),
];

fn allowed_zalo_args(command: &str, args: &Value) -> bool {
    let Some(object) = args.as_object() else {
        return false;
    };
    ZALO_ARGUMENTS
        .iter()
        .find(|(name, _)| *name == command)
        .is_some_and(|(_, fields)| object.keys().all(|key| fields.contains(&key.as_str())))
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
        *service = Some(LocalZaloService::new(
            root,
            std::sync::Arc::new(|topic, event| events::publish(topic, event)),
        )?);
    }
    service
        .as_ref()
        .ok_or_else(|| "Không mở được dịch vụ Zalo.".to_owned())?
        .command(&command, &args)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ZaloCallInput {
    command: String,
    args: Value,
}

pub async fn handle_zalo_call(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let input = match serde_json::from_value::<ZaloCallInput>(input) {
        Ok(input) => input,
        Err(_) => return response_error(request_id, "INVALID_INPUT", "Yêu cầu Zalo không hợp lệ."),
    };
    match tokio::task::spawn_blocking(move || call_zalo(input.command, input.args)).await {
        Ok(Ok(data)) => response_ok(request_id, data),
        Ok(Err(message)) => response_error(request_id, "INVALID_INPUT", message),
        Err(_) => response_error(request_id, "INTERNAL", "Không xử lý được yêu cầu Zalo."),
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
