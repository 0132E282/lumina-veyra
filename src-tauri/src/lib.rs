pub mod ai;
mod discord;
pub mod media;
pub mod storage;
mod app_icons;
mod cleanup;
mod system_tools;
mod resources;
pub mod boundaries;
mod commands;
pub mod ipc;
pub mod lifecycle;
pub mod notifications;
mod slot_registry;
mod linkedin;
mod mail;
mod service_profiles;
mod web_profile;
mod events;
mod notify;
mod messenger;
mod zalo;
mod telegram;

use serde::{Deserialize, Serialize};
use serde_json::json;
use std::time::Duration;

#[tauri::command]
async fn facebook_publish_page(page_id: String, token: String, message: String) -> Result<String, String> {
    if page_id.is_empty() || !page_id.bytes().all(|b| b.is_ascii_digit()) || token.trim().is_empty() || message.trim().is_empty() {
        return Err("Cần ID Page dạng số, Page access token và nội dung.".into());
    }
    let client = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(30)).build().map_err(|_| "Không thể khởi tạo kết nối.")?;
    let response = client.post(format!("https://graph.facebook.com/v24.0/{page_id}/feed"))
        .bearer_auth(token.trim()).form(&[("message", message.as_str())]).send().await
        .map_err(|_| "Chưa xác định bài đã được đăng hay chưa. Hãy kiểm tra Page trước khi thử lại.".to_owned())?;
    if !response.status().is_success() { return Err("Facebook từ chối yêu cầu hoặc xảy ra lỗi. Hãy kiểm tra quyền và Page trước khi thử lại.".into()); }
    let body: serde_json::Value = response.json().await.map_err(|_| "Chưa xác định kết quả. Hãy kiểm tra Page trước khi thử lại.".to_owned())?;
    body.get("id").and_then(|v| v.as_str()).map(str::to_owned).ok_or_else(|| "Chưa xác định kết quả. Hãy kiểm tra Page trước khi thử lại.".to_owned())
}

/// Opens a web address from a chat message in the system browser. Only plain http(s) addresses are accepted, never anything else a message could carry.
#[tauri::command]
fn open_external_link(url: String) -> Result<(), String> {
    let parsed = reqwest::Url::parse(&url).map_err(|_| "Địa chỉ không hợp lệ.".to_owned())?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none_or(str::is_empty) || url.len() > 2000 || url.chars().any(char::is_control) { return Err("Chỉ mở được địa chỉ web http hoặc https.".into()); }
    let target = parsed.as_str();
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(target).spawn();
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("explorer").arg(target).spawn();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let result = std::process::Command::new("xdg-open").arg(target).spawn();
    result.map(|_| ()).map_err(|_| "Không mở được trình duyệt.".into())
}

/// Zalo cannot place calls through its web API, so the call buttons open the installed Zalo desktop app.
#[tauri::command]
async fn open_zalo_app() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").args(["-a", "Zalo"]).status();
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("cmd").args(["/C", "start", "", "zalo:"]).status();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let result: std::io::Result<std::process::ExitStatus> = Err(std::io::Error::other("unsupported"));
    match result { Ok(status) if status.success() => Ok(()), _ => Err("Không mở được ứng dụng Zalo.".into()) }
}

#[tauri::command]
async fn open_personal_service(service: String, profile: Option<String>, calendar: Option<String>) -> Result<(), String> {
    let profile_url;
    let url = match service.as_str() {
        "claude_usage" => "https://claude.ai/settings/usage",
        "codex_usage" => "https://chatgpt.com/codex/settings/usage",
        "google_calendar" => {
            let query = calendar.filter(|q| q.len() <= 4096 && !q.contains(['#', '"', '\r', '\n']))
                .ok_or("Thông tin lịch không hợp lệ.")?;
            profile_url = format!("https://calendar.google.com/calendar/render?action=TEMPLATE&{query}");
            profile_url.as_str()
        }
        "gmail" => "https://mail.google.com/",
        "instagram" => "https://www.instagram.com/direct/inbox/",
        "whatsapp" => "https://web.whatsapp.com/",
        "outlook" => "https://outlook.live.com/mail/",
        "zalo" => "https://chat.zalo.me/",
        "messenger" => "https://www.messenger.com/",
        "facebook" if profile.is_some() => {
            let slug = profile.as_deref().unwrap_or_default();
            if !messenger::valid_facebook_profile(slug) {
                return Err("Địa chỉ hồ sơ không hợp lệ.".into());
            }
            profile_url = format!("https://www.facebook.com/{slug}");
            profile_url.as_str()
        }
        "facebook" => "https://www.facebook.com/",
        "facebook_groups" => "https://www.facebook.com/groups/",
        "linkedin" => "https://www.linkedin.com/feed/",
        _ => return Err("Dịch vụ không được hỗ trợ.".into()),
    };
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(url).spawn();
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("explorer").arg(url).spawn();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let result = std::process::Command::new("xdg-open").arg(url).spawn();
    result.map(|_| ()).map_err(|_| "Không mở được trình duyệt. Hãy mở dịch vụ thủ công.".into())
}

const EVERAI_TTS_URL: &str = "https://www.everai.vn/api/v1/tts";
const THUY_TIEN_VOICE_CODE: &str = "vi_female_thuytien_mn";

#[derive(Deserialize)]
struct EverAiEnvelope {
    status: Option<u8>,
    result: Option<EverAiJob>,
}

#[derive(Deserialize)]
struct EverAiJob {
    request_id: Option<String>,
    status: Option<String>,
    progress: Option<u8>,
    audio_link: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TtsRequestStatus {
    request_id: String,
    status: String,
    progress: Option<u8>,
    audio_link: Option<String>,
}

fn everai_api_key() -> Result<String, String> {
    std::env::var("EVERAI_API_KEY")
        .ok()
        .map(|key| key.trim().to_owned())
        .filter(|key| !key.is_empty())
        .ok_or_else(|| "Chưa cấu hình EVERAI_API_KEY. Thêm biến môi trường rồi khởi động lại ứng dụng.".to_owned())
}

fn parse_job(envelope: EverAiEnvelope) -> Result<EverAiJob, String> {
    if envelope.status != Some(1) {
        return Err("EverAI từ chối yêu cầu. Kiểm tra API key và credits trong tài khoản.".to_owned());
    }
    envelope.result.ok_or_else(|| "EverAI không trả về trạng thái yêu cầu.".to_owned())
}

fn status_from_job(job: EverAiJob, fallback_id: Option<String>) -> Result<TtsRequestStatus, String> {
    let request_id = job.request_id.or(fallback_id).ok_or_else(|| "EverAI không trả về mã yêu cầu.".to_owned())?;
    let audio_link = match job.audio_link {
        Some(link) => Some(validate_audio_link(&link)?),
        None => None,
    };
    Ok(TtsRequestStatus {
        request_id,
        status: job.status.unwrap_or_else(|| "new".to_owned()),
        progress: job.progress,
        audio_link,
    })
}

fn validate_audio_link(link: &str) -> Result<String, String> {
    let parsed = reqwest::Url::parse(link).map_err(|_| "EverAI trả về liên kết âm thanh không hợp lệ.".to_owned())?;
    let host = parsed.host_str().unwrap_or_default();
    let trusted_host = host == "everai.vn"
        || host.ends_with(".everai.vn")
        || host.ends_with(".everaicdn.com")
        || host.ends_with(".r2.cloudflarestorage.com");
    if parsed.scheme() != "https" || !trusted_host {
        return Err("Liên kết âm thanh EverAI dùng máy chủ chưa được xác nhận.".to_owned());
    }
    Ok(parsed.to_string())
}

#[tauri::command]
fn everai_tts_is_configured() -> bool {
    everai_api_key().is_ok()
}

#[tauri::command]
async fn everai_tts_create(
    input_text: String,
    voice_code: String,
    speed_rate: f64,
    pitch_rate: f64,
    volume: u16,
) -> Result<TtsRequestStatus, String> {
    let key = everai_api_key()?;
    let text = input_text.trim();
    if text.is_empty() || text.chars().count() > 12_000 {
        return Err("Kịch bản phải có từ 1 đến 12.000 ký tự.".to_owned());
    }
    if voice_code != THUY_TIEN_VOICE_CODE {
        return Err("Mã giọng EverAI chưa được hỗ trợ trong workspace này.".to_owned());
    }
    if !(0.5..=2.0).contains(&speed_rate) || !(0.5..=2.0).contains(&pitch_rate) || !(50..=150).contains(&volume) {
        return Err("Cài đặt giọng đọc nằm ngoài giới hạn của EverAI.".to_owned());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "Không khởi tạo được kết nối EverAI.".to_owned())?;
    let response = client
        .post(EVERAI_TTS_URL)
        .bearer_auth(key)
        .json(&json!({
            "response_type": "indirect",
            "input_text": text,
            "voice_code": voice_code,
            "audio_type": "mp3",
            "speed_rate": speed_rate,
            "pitch_rate": pitch_rate,
            "volume": volume,
        }))
        .send()
        .await
        .map_err(|_| "Không kết nối được EverAI. Kịch bản vẫn được giữ trên thiết bị.".to_owned())?;
    if !response.status().is_success() {
        return Err(format!("EverAI từ chối yêu cầu (HTTP {}).", response.status().as_u16()));
    }
    let envelope = response.json::<EverAiEnvelope>().await
        .map_err(|_| "EverAI trả về dữ liệu không đúng định dạng.".to_owned())?;
    let job = parse_job(envelope)?;
    status_from_job(job, None)
}

#[tauri::command]
async fn everai_tts_get_request(request_id: String) -> Result<TtsRequestStatus, String> {
    let key = everai_api_key()?;
    if request_id.is_empty() || !request_id.chars().all(|character| character.is_ascii_alphanumeric() || character == '-') {
        return Err("Mã yêu cầu EverAI không hợp lệ.".to_owned());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "Không khởi tạo được kết nối EverAI.".to_owned())?;
    let response = client
        .get(format!("{EVERAI_TTS_URL}/{request_id}"))
        .bearer_auth(key)
        .send()
        .await
        .map_err(|_| "Không kiểm tra được trạng thái EverAI.".to_owned())?;
    if !response.status().is_success() {
        return Err(format!("EverAI không trả trạng thái yêu cầu (HTTP {}).", response.status().as_u16()));
    }
    let envelope = response.json::<EverAiEnvelope>().await
        .map_err(|_| "EverAI trả về trạng thái không đúng định dạng.".to_owned())?;
    let job = parse_job(envelope)?;
    status_from_job(job, Some(request_id))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    storage::env::load();
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(zalo::ZaloWorkers::default())
        .manage(telegram::TelegramWorkers::default())
        .invoke_handler(tauri::generate_handler![
open_personal_service, open_zalo_app, open_external_link, facebook_publish_page,
            telegram::telegram_open, telegram::telegram_auth_input, telegram::telegram_request, telegram::telegram_close, telegram::telegram_accounts, telegram::telegram_forget,
            media::sticker::sticker_png,
            zalo::zalo_start, zalo::zalo_restore_background, zalo::zalo_accounts, zalo::zalo_download_attachment, zalo::zalo_verify_direct, zalo::zalo_typing, zalo::zalo_read_only_configure, zalo::zalo_react, zalo::zalo_undo, zalo::zalo_send, zalo::zalo_send_file, zalo::zalo_group_history, zalo::zalo_groups_sync, zalo::zalo_phone_sync, zalo::zalo_cached_load, zalo::links::zalo_link_preview, zalo::zalo_restore, zalo::zalo_forget_session, zalo::zalo_cleanup_sessions, zalo::zalo_stop,
            mail::mail_connect, mail::mail_connect_google, mail::mail_google_env_configured, mail::mail_google_cancel, mail::mail_open_link,mail::avatar::mail_sender_avatar, mail::mail_accounts, mail::mail_google_signature, mail::mail_list, mail::mail_fetch, mail::mail_send, mail::mail_fetch_many, mail::mail_compose, mail::mail_remove,
            messenger::messenger_connect, messenger::messenger_accounts, messenger::messenger_forget, messenger::messenger_conversations, messenger::messenger_messages, messenger::messenger_send, messenger::messenger_react, messenger::messenger_unsend, messenger::messenger_download_file, messenger::open_messenger_personal, messenger::messenger_enter_pin, messenger::logout_messenger, messenger::messenger_personal_accounts, events::events_publish, storage::chat::chat_search, notify::notifications_configure, notify::notifications_message, messenger::api::messenger_api_start, messenger::api::messenger_api_stop, messenger::api::messenger_api_status,
            discord::personal::open_discord_personal, discord::personal::discord_personal_accounts, discord::personal::discord_personal_conversations, discord::personal::discord_personal_guilds, discord::personal::discord_personal_open_guild, discord::personal::discord_personal_messages, discord::personal::discord_personal_send, discord::personal::discord_personal_send_file, discord::personal::discord_personal_pins, discord::personal::discord_personal_edit, discord::personal::discord_personal_delete, discord::personal::discord_personal_react, discord::personal::logout_discord_personal,
            linkedin::linkedin_connect, linkedin::linkedin_connect_browser, linkedin::linkedin_accounts, linkedin::linkedin_forget, linkedin::linkedin_conversations, linkedin::linkedin_messages, linkedin::linkedin_send,
            commands::app_ping,
            ai::cli::ai_cli_detect,
            ai::cli::ai_cli_start,
            ai::mcp::mcp_list, ai::mcp::mcp_save, ai::mcp::mcp_delete, ai::mcp::mcp_set_enabled, ai::mcp::mcp_test,
            system_tools::system_overview, resources::resources_snapshot, resources::resources_stop,cleanup::cleanup_scan, cleanup::cleanup_run, app_icons::app_icon,
            ai::cli::ai_cli_poll,
            ai::cli::ai_cli_cancel,
ai::cli::ai_anthropic_models,
storage::secrets::secret_status,
storage::secrets::secret_set, storage::secrets::secret_manage, service_profiles::open_service_profile,
storage::secrets::secret_clear,
ai::cli::ai_cli_login,
ai::cli::ai_openai_models,
media::generate::media_gen_configured,
media::generate::media_gen_providers,
media::generate::media_gen_start,
media::generate::media_gen_poll,
media::remotion::remotion_gen_providers,
media::remotion::remotion_gen_start,
media::remotion::remotion_gen_poll,
storage::project::project_store_list,
storage::project::project_store_save,
storage::project::project_store_blob_put,
storage::project::project_store_blob_get,
storage::project::project_store_remove,
storage::project::app_state_get,
storage::project::app_state_put,
storage::project::storage_location_get,
storage::project::storage_location_pick,
storage::project::storage_location_set,
storage::project::storage_location_suggestions,
media::generate::open_gemini_window,
media::video::video_export_available,
media::video::video_export_start,
media::video::video_export_poll,
media::video::reveal_export,
            everai_tts_is_configured,
            everai_tts_create,
            everai_tts_get_request,
        ])
        .setup(|app| { #[cfg(all(target_os = "macos", debug_assertions))] { if let Ok(id) = std::env::var("__CFBundleIdentifier") { if !id.is_empty() { let _ = notify_rust::set_application(&id); } } } { use tauri_plugin_notification::NotificationExt; let _ = app.notification().request_permission(); } messenger::restore_personal(app.handle()); discord::personal::restore(app.handle()); Ok(()) })
        .build(tauri::generate_context!())
        .expect("failed to build Lumina Veyra desktop app")
        .run(|_, event| { if matches!(event, tauri::RunEvent::Exit) { web_profile::stop_all(); } });
}

/// Development-only, explicit loopback Zalo web host.
pub async fn run_zalo_web() -> Result<(), String> { zalo::web::run().await }
