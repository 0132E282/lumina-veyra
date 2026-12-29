pub mod boundaries;
mod ai_browser;
mod cli_server;
mod link_image;
#[cfg(target_os = "macos")]
mod personal_browser;
mod side_browser;
mod commands;
pub mod ipc;
pub mod lifecycle;
mod linkedin;
pub mod media;
pub mod notifications;
mod notify;
mod service_profiles;
mod shop_link;
pub mod storage;
mod telegram_api;

use serde::{Deserialize, Serialize};
use serde_json::json;
use std::time::Duration;

fn valid_facebook_profile(slug: &str) -> bool {
    !slug.is_empty()
        && slug.len() <= 80
        && slug
            .split('.')
            .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric()))
        && !slug.to_ascii_lowercase().ends_with(".php")
        && !matches!(
            slug.to_ascii_lowercase().as_str(),
            "0" | "groups"
                | "messages"
                | "login"
                | "logout"
                | "watch"
                | "help"
                | "friends"
                | "settings"
                | "marketplace"
                | "search"
                | "pages"
                | "events"
                | "reels"
                | "notifications"
        )
}

#[test]
fn facebook_profile_paths() {
    for valid in ["123456789", "Test.User"] {
        assert!(valid_facebook_profile(valid));
    }
    for invalid in [
        "",
        "..",
        "/login",
        "Groups",
        "logout.php",
        "a?b",
        "abc%2F",
        "https://invalid.test",
    ] {
        assert!(!valid_facebook_profile(invalid));
    }
}

/// Opens a web address from a chat message in the system browser. Only plain http(s) addresses are accepted, never anything else a message could carry.
#[tauri::command]
fn open_external_link(url: String) -> Result<(), String> {
    let parsed = reqwest::Url::parse(&url).map_err(|_| "Địa chỉ không hợp lệ.".to_owned())?;
    if !matches!(parsed.scheme(), "http" | "https")
        || parsed.host_str().is_none_or(str::is_empty)
        || url.len() > 2000
        || url.chars().any(char::is_control)
    {
        return Err("Chỉ mở được địa chỉ web http hoặc https.".into());
    }
    let target = parsed.as_str();
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(target).spawn();
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("explorer").arg(target).spawn();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let result = std::process::Command::new("xdg-open").arg(target).spawn();
    result
        .map(|_| ())
        .map_err(|_| "Không mở được trình duyệt.".into())
}

/// Phiên mà `lumina serve-http` đã ghi ra; trả None khi CLI chưa chạy lần nào.
#[tauri::command]
fn cli_session() -> Option<String> {
    if let Some(session) = cli_server::session() {
        return Some(session);
    }
    let path = dirs::data_dir()?.join("app.luminaveyra.desktop/cli-session.json");
    std::fs::read_to_string(path).ok()
}

/// Closes the Chat AI window, used when the user signs out of the app.
#[tauri::command]
fn close_ai_chat_window(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;

    match app.get_webview_window("ai-chat") {
        Some(window) => window
            .close()
            .map_err(|_| "Không đóng được cửa sổ Chat AI.".to_owned()),
        None => Ok(()),
    }
}

/// Opens or focuses the dedicated Chat AI webview window.
#[tauri::command]
fn open_ai_chat_window(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;

    if let Some(window) = app.get_webview_window("ai-chat") {
        window
            .show()
            .map_err(|_| "Không hiển thị được cửa sổ Chat AI.".to_owned())?;
        window
            .set_focus()
            .map_err(|_| "Không đưa được cửa sổ Chat AI lên trước.".to_owned())?;
        return Ok(());
    }

    let window = tauri::WebviewWindowBuilder::new(
        &app,
        "ai-chat",
        tauri::WebviewUrl::App("ai-chat.html".into()),
    )
    .title("Lumina Veyra AI")
    .visible(true)
    .inner_size(1080.0, 760.0)
    .min_inner_size(760.0, 560.0)
    .build()
    .map_err(|_| "Không tạo được cửa sổ Chat AI.".to_owned())?;
    window
        .show()
        .map_err(|_| "Không hiển thị được cửa sổ Chat AI.".to_owned())?;
    window
        .set_focus()
        .map_err(|_| "Không đưa được cửa sổ Chat AI lên trước.".to_owned())?;
    Ok(())
}

/// Zalo cannot place calls through its web API, so the call buttons open the installed Zalo desktop app.
#[tauri::command]
async fn open_zalo_app() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open")
        .args(["-a", "Zalo"])
        .status();
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("cmd")
        .args(["/C", "start", "", "zalo:"])
        .status();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let result: std::io::Result<std::process::ExitStatus> =
        Err(std::io::Error::other("unsupported"));
    match result {
        Ok(status) if status.success() => Ok(()),
        _ => Err("Không mở được ứng dụng Zalo.".into()),
    }
}

fn personal_service_url(
    service: &str,
    profile: Option<&str>,
    calendar: Option<String>,
) -> Result<String, String> {
    const SERVICES: &[(&str, &str)] = &[
        ("claude_usage", lumina_desktop_config::CLAUDE_USAGE),
        ("codex_usage", lumina_desktop_config::CODEX_USAGE),
        ("gmail", lumina_desktop_config::GMAIL_HOME),
        ("instagram", lumina_desktop_config::INSTAGRAM_INBOX),
        ("whatsapp", lumina_desktop_config::WHATSAPP_WEB),
        ("tiktok", lumina_desktop_config::TIKTOK_HOME),
        ("x", lumina_desktop_config::X_HOME),
        ("canva", lumina_desktop_config::CANVA_HOME),
        ("figma", lumina_desktop_config::FIGMA_HOME),
        ("outlook", lumina_desktop_config::OUTLOOK_MAIL),
        ("zalo", lumina_desktop_config::ZALO_CHAT),
        ("messenger", lumina_desktop_config::MESSENGER_HOME),
        ("facebook", lumina_desktop_config::FACEBOOK_HOME),
        ("facebook_groups", lumina_desktop_config::FACEBOOK_GROUPS),
        ("linkedin", lumina_desktop_config::LINKED_IN_FEED),
    ];
    if service == "google_calendar" {
        let query = calendar
            .filter(|q| q.len() <= 4096 && !q.contains(['#', '"', '\r', '\n']))
            .ok_or("Thông tin lịch không hợp lệ.")?;
        return Ok(format!(
            "{}?action=TEMPLATE&{query}", lumina_desktop_config::GOOGLE_CALENDAR_RENDER
        ));
    }
    if let ("facebook", Some(slug)) = (service, profile) {
        if !valid_facebook_profile(slug) {
            return Err("Địa chỉ hồ sơ không hợp lệ.".into());
        }
        return Ok(format!("{}{slug}", lumina_desktop_config::FACEBOOK_HOME));
    }
    SERVICES
        .iter()
        .find_map(|&(key, url)| (key == service).then(|| url.to_owned()))
        .ok_or_else(|| "Dịch vụ không được hỗ trợ.".to_owned())
}

#[tauri::command]
async fn open_personal_service(
    service: String,
    profile: Option<String>,
    calendar: Option<String>,
) -> Result<(), String> {
    let url = personal_service_url(&service, profile.as_deref(), calendar)?;
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(url).spawn();
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("explorer").arg(url).spawn();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let result = std::process::Command::new("xdg-open").arg(url).spawn();
    result
        .map(|_| ())
        .map_err(|_| "Không mở được trình duyệt. Hãy mở dịch vụ thủ công.".into())
}

const EVERAI_TTS_URL: &str = lumina_desktop_config::EVERAI_TTS;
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
        .ok_or_else(|| {
            "Chưa cấu hình EVERAI_API_KEY. Thêm biến môi trường rồi khởi động lại ứng dụng."
                .to_owned()
        })
}

fn parse_job(envelope: EverAiEnvelope) -> Result<EverAiJob, String> {
    if envelope.status != Some(1) {
        return Err(
            "EverAI từ chối yêu cầu. Kiểm tra API key và credits trong tài khoản.".to_owned(),
        );
    }
    envelope
        .result
        .ok_or_else(|| "EverAI không trả về trạng thái yêu cầu.".to_owned())
}

fn status_from_job(
    job: EverAiJob,
    fallback_id: Option<String>,
) -> Result<TtsRequestStatus, String> {
    let request_id = job
        .request_id
        .or(fallback_id)
        .ok_or_else(|| "EverAI không trả về mã yêu cầu.".to_owned())?;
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
    let parsed = reqwest::Url::parse(link)
        .map_err(|_| "EverAI trả về liên kết âm thanh không hợp lệ.".to_owned())?;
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
    if !(0.5..=2.0).contains(&speed_rate)
        || !(0.5..=2.0).contains(&pitch_rate)
        || !(50..=150).contains(&volume)
    {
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
        .map_err(|_| {
            "Không kết nối được EverAI. Kịch bản vẫn được giữ trên thiết bị.".to_owned()
        })?;
    if !response.status().is_success() {
        return Err(format!(
            "EverAI từ chối yêu cầu (HTTP {}).",
            response.status().as_u16()
        ));
    }
    let envelope = response
        .json::<EverAiEnvelope>()
        .await
        .map_err(|_| "EverAI trả về dữ liệu không đúng định dạng.".to_owned())?;
    let job = parse_job(envelope)?;
    status_from_job(job, None)
}

#[tauri::command]
async fn everai_tts_get_request(request_id: String) -> Result<TtsRequestStatus, String> {
    let key = everai_api_key()?;
    if request_id.is_empty()
        || !request_id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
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
        return Err(format!(
            "EverAI không trả trạng thái yêu cầu (HTTP {}).",
            response.status().as_u16()
        ));
    }
    let envelope = response
        .json::<EverAiEnvelope>()
        .await
        .map_err(|_| "EverAI trả về trạng thái không đúng định dạng.".to_owned())?;
    let job = parse_job(envelope)?;
    status_from_job(job, Some(request_id))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    storage::env::load();
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        // macOS: nút đóng chỉ ẩn cửa sổ để tin nhắn, thông báo và lịch gửi vẫn chạy; ⌘Q mới thoát.
        .on_window_event(|_window, _event| {
            if let tauri::WindowEvent::Resized(size) = _event {
                if let (true, Ok(scale)) = (_window.label() == "main", _window.scale_factor()) {
                    let size = size.to_logical::<f64>(scale);
                    side_browser::resize(size.width, size.height);
                    #[cfg(target_os = "macos")]
                    personal_browser::resize(size.width, size.height);
                }
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = _event {
                if _window.label() == "main" && _window.hide().is_ok() {
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            open_personal_service,
            open_zalo_app,
            open_external_link,
            cli_session,
            ai_browser::open_ai_browser,
            side_browser::side_browser,
            link_image::link_image,
            open_ai_chat_window,
            close_ai_chat_window,
            notify::notifications_configure,
            notify::notifications_message,
            notify::notifications_test,
            linkedin::linkedin_connect_browser,
            shop_link::shop_link_start,
            shop_link::shop_link_wait,
            commands::app_ping,
            telegram_api::telegram_fetch_api,
            service_profiles::open_service_profile,
            service_profiles::instagram_profile_status,
            service_profiles::logout_messenger,
            service_profiles::logout_service_profile,
            storage::project::storage_location_pick,
            media::native::open_gemini_window,
            everai_tts_is_configured,
            everai_tts_create,
            everai_tts_get_request,
        ])
        .setup(|app| {
            // Trước CLI: trình duyệt của Messenger/Discord nối vào đây.
            #[cfg(target_os = "macos")]
            personal_browser::start(app.handle().clone());
            cli_server::start();
            #[cfg(target_os = "macos")]
            notify::show_banners_in_foreground();
            #[cfg(all(target_os = "macos", debug_assertions))]
            {
                if let Ok(id) = std::env::var("__CFBundleIdentifier") {
                    if !id.is_empty() {
                        let _ = notify_rust::set_application(&id);
                    }
                }
            }
            {
                use tauri_plugin_notification::NotificationExt;
                let _ = app.notification().request_permission();
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build Lumina Veyra desktop app")
        .run(|_app, _event| {
            if matches!(_event, tauri::RunEvent::Exit) {
                cli_server::stop();
            }
            // Bấm biểu tượng ở Dock: mở lại cửa sổ đã ẩn.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                use tauri::Manager;
                if let Some(window) = _app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
        });
}
