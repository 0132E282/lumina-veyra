//! Tạo ảnh và video bằng Gemini API (Interactions API).
//!
//! API key chỉ được đọc từ biến môi trường `GEMINI_API_KEY` ở phía Rust, không đi qua giao diện,
//! không ghi log. Kết quả được trả về dạng base64 qua lệnh poll để giao diện lưu vào project.

use base64::Engine;
use lumina_protocol::response_error;
use lumina_protocol::response_ok;
use lumina_protocol::response_serialized;
use lumina_protocol::EmptyInput;
use lumina_protocol::Request;
use lumina_protocol::Response;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

pub fn find_ffmpeg() -> Option<std::path::PathBuf> {
    let name = if cfg!(windows) {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    let dirs = ffmpeg_dirs();
    dirs.into_iter()
        .map(|dir| dir.join(name))
        .find(|path| path.is_file())
}

fn ffmpeg_dirs() -> Vec<std::path::PathBuf> {
    let mut dirs: Vec<std::path::PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    dirs.extend(
        ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]
            .iter()
            .map(std::path::PathBuf::from),
    );
    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        dirs.push(std::path::PathBuf::from(home).join(".local/bin"));
    }
    dirs
}

const OPENAI_DEFAULT_IMAGE_MODEL: &str = "gpt-image-2.6-sunburst";
const OPENAI_DEFAULT_VIDEO_MODEL: &str = "sora-2";
const IMAGE_MODEL: &str = "gemini-nano-banana-3";
const VIDEO_MODEL: &str = "gemini-omni-1.2-flash";
const MAX_PROMPT_CHARS: usize = 4000;
const MAX_REF_BASE64: usize = 8_000_000;
const MAX_REFS: usize = 3;
const MAX_JOBS: usize = 8;

struct JobState {
    status: &'static str,
    error: Option<String>,
    mime_type: Option<String>,
    data: Option<String>,
}

struct Job {
    state: Mutex<JobState>,
    started: Instant,
}

fn jobs() -> &'static Mutex<HashMap<String, Arc<Job>>> {
    static JOBS: OnceLock<Mutex<HashMap<String, Arc<Job>>>> = OnceLock::new();
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefImage {
    mime_type: String,
    data: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenPoll {
    status: &'static str,
    error: Option<String>,
    mime_type: Option<String>,
    data: Option<String>,
    elapsed_ms: u64,
}

fn api_key() -> Result<String, String> {
    lumina_auth::secrets::get("GEMINI_API_KEY")
        .ok_or_else(|| "Chưa có key Google (Gemini). Nhập key trong mục Kết nối AI.".to_owned())
}

fn openai_key() -> Result<String, String> {
    lumina_auth::secrets::get("OPENAI_API_KEY")
        .ok_or_else(|| "Chưa có key OpenAI. Nhập key trong mục Kết nối AI.".to_owned())
}

/// Model ảnh OpenAI: mặc định hoặc lấy từ OPENAI_IMAGE_MODEL (chỉ nhận ký tự an toàn).
fn openai_image_model() -> String {
    std::env::var("OPENAI_IMAGE_MODEL")
        .ok()
        .map(|m| m.trim().to_owned())
        .filter(|m| {
            !m.is_empty()
                && m.len() <= 60
                && m.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
        })
        .unwrap_or_else(|| OPENAI_DEFAULT_IMAGE_MODEL.to_owned())
}

fn openai_video_model() -> String {
    std::env::var("OPENAI_VIDEO_MODEL")
        .ok()
        .map(|m| m.trim().to_owned())
        .filter(|m| {
            !m.is_empty()
                && m.len() <= 60
                && m.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
        })
        .unwrap_or_else(|| OPENAI_DEFAULT_VIDEO_MODEL.to_owned())
}

/// Sora chỉ nhận 4, 8 hoặc 12 giây và hai kích thước dọc/ngang.
fn video_seconds(duration: Option<u32>) -> &'static str {
    match duration.unwrap_or(8) {
        0..=4 => "4",
        5..=8 => "8",
        _ => "12",
    }
}

fn build_openai_video_body(
    prompt: &str,
    aspect_ratio: &str,
    duration: Option<u32>,
    model: &str,
) -> Result<Value, String> {
    let size = match aspect_ratio {
        "9:16" => "720x1280",
        "16:9" => "1280x720",
        _ => return Err("Khung hình này chưa được dịch vụ hỗ trợ.".to_owned()),
    };
    let seconds = video_seconds(duration);
    Ok(json!({"model": model, "prompt": prompt, "size": size, "seconds": seconds}))
}

fn openai_error(code: u16) -> String {
    match code {
        400 => "OpenAI từ chối yêu cầu (nội dung hoặc tham số không hợp lệ).".to_owned(),
        401 | 403 => "Key OpenAI không hợp lệ hoặc chưa có quyền dùng model video.".to_owned(),
        404 => "Model video không còn khả dụng với key này.".to_owned(),
        429 => "Đã hết hạn mức hoặc gọi quá nhanh. Thử lại sau.".to_owned(),
        _ => format!("OpenAI trả lỗi (HTTP {code})."),
    }
}

fn auth_headers(provider: &str, initial: String) -> Vec<String> {
    let name = if provider == "google" {
        "GEMINI_API_KEY"
    } else {
        "OPENAI_API_KEY"
    };
    let mut headers = vec![initial];
    for key in lumina_auth::secrets::get_all(name) {
        let value = if provider == "google" {
            key
        } else {
            format!("Bearer {key}")
        };
        if !headers.contains(&value) {
            headers.push(value);
        }
    }
    headers
}
async fn post_generation(
    client: &reqwest::Client,
    url: &str,
    header: &str,
    headers: &[String],
    body: &Value,
    on_network: &str,
    on_empty: &str,
) -> Result<(reqwest::Response, String), String> {
    let mut selected = None;
    for (index, value) in headers.iter().enumerate() {
        let response = client
            .post(url)
            .header(header, value)
            .json(body)
            .send()
            .await
            .map_err(|_| on_network.to_owned())?;
        if response.status().as_u16() == 429 && index + 1 < headers.len() {
            continue;
        }
        selected = Some((response, value.clone()));
        break;
    }
    selected.ok_or_else(|| on_empty.to_owned())
}

async fn wait_for_video(client: &reqwest::Client, id: &str, auth: &str) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(600);
    loop {
        if Instant::now() > deadline {
            return Err("Quá thời gian chờ OpenAI tạo video.".to_owned());
        }
        let _ = tokio::task::spawn_blocking(|| std::thread::sleep(Duration::from_secs(5))).await;
        let status = client
            .get(format!(
                "{}/{id}",
                lumina_config::urls().open_ai_videos.as_str()
            ))
            .header("authorization", auth)
            .send()
            .await
            .map_err(|_| "Mất kết nối tới OpenAI.".to_owned())?;
        if !status.status().is_success() {
            return Err(openai_error(status.status().as_u16()));
        }
        let value: Value = status
            .json()
            .await
            .map_err(|_| "Phản hồi từ OpenAI không đọc được.".to_owned())?;
        match value["status"].as_str() {
            Some("completed") => break,
            Some("failed") => {
                return Err(value["error"]["message"]
                    .as_str()
                    .map(|m| format!("OpenAI không tạo được video: {m}"))
                    .unwrap_or_else(|| {
                        "OpenAI không tạo được video (có thể bị chặn vì chính sách).".to_owned()
                    }))
            }
            _ => {}
        }
    }
    Ok(())
}
async fn download_openai_video(
    client: &reqwest::Client,
    id: &str,
    auth: &str,
) -> Result<(String, String), String> {
    let file = client
        .get(format!(
            "{}/{id}/content",
            lumina_config::urls().open_ai_videos.as_str()
        ))
        .header("authorization", auth)
        .timeout(Duration::from_secs(300))
        .send()
        .await
        .map_err(|_| "Không tải được video từ OpenAI.".to_owned())?;
    if !file.status().is_success() {
        return Err(openai_error(file.status().as_u16()));
    }
    let bytes = file
        .bytes()
        .await
        .map_err(|_| "Tải video từ OpenAI bị ngắt.".to_owned())?;
    if bytes.is_empty() || bytes.len() > 200 * 1024 * 1024 {
        return Err("Video tải về trống hoặc quá lớn.".to_owned());
    }
    Ok((
        "video/mp4".to_owned(),
        base64::engine::general_purpose::STANDARD.encode(&bytes),
    ))
}
fn finish_job(job: &Job, result: Result<(String, String), String>) {
    let mut state = job.state.lock().unwrap();
    match result {
        Ok((mime, data)) => {
            state.status = "done";
            state.mime_type = Some(mime);
            state.data = Some(data);
        }
        Err(message) => {
            state.status = "error";
            state.error = Some(message);
        }
    }
}
async fn run_openai_video(job: Arc<Job>, key: String, body: Value) {
    let result: Result<(String, String), String> = async {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(120))
            .build()
            .map_err(|_| "Không tạo được kết nối mạng.".to_owned())?;
        let headers = auth_headers("openai", format!("Bearer {key}"));
        let (response, auth) = post_generation(
            &client,
            lumina_config::urls().open_ai_videos.as_str(),
            "authorization",
            &headers,
            &body,
            "Không kết nối được tới OpenAI. Kiểm tra mạng.",
            "Không có key OpenAI khả dụng.",
        )
        .await?;
        if !response.status().is_success() {
            return Err(openai_error(response.status().as_u16()));
        }
        let created: Value = response
            .json()
            .await
            .map_err(|_| "Phản hồi từ OpenAI không đọc được.".to_owned())?;
        let id = created["id"]
            .as_str()
            .filter(|id| {
                id.len() <= 100
                    && id
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
            })
            .ok_or_else(|| "OpenAI không trả mã video.".to_owned())?
            .to_owned();
        wait_for_video(&client, &id, &auth).await?;
        download_openai_video(&client, &id, &auth).await
    }
    .await;
    finish_job(&job, result);
}

fn build_openai_body(prompt: &str, aspect_ratio: &str, model: &str) -> Result<Value, String> {
    let size = match aspect_ratio {
        "1:1" => "1024x1024",
        "9:16" => "1024x1536",
        "16:9" => "1536x1024",
        _ => return Err("Khung hình này chưa được dịch vụ hỗ trợ.".to_owned()),
    };
    Ok(
        json!({"model": model, "prompt": prompt, "size": size, "quality": "medium", "output_format": "jpeg"}),
    )
}

fn valid_request_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn validate_ratio(kind: &str, aspect_ratio: &str) -> Result<(), String> {
    let ratio_ok = match kind {
        "image" => matches!(aspect_ratio, "1:1" | "9:16" | "16:9"),
        "video" => matches!(aspect_ratio, "9:16" | "16:9"),
        _ => return Err("Loại nội dung tạo không hợp lệ.".to_owned()),
    };
    if !ratio_ok {
        return Err("Khung hình này chưa được dịch vụ hỗ trợ.".to_owned());
    }
    Ok(())
}
fn validate_references(refs: &[RefImage]) -> Result<(), String> {
    if refs.len() > MAX_REFS || refs.iter().map(|r| r.data.len()).sum::<usize>() > MAX_REF_BASE64 {
        return Err("Ảnh tham chiếu quá nhiều hoặc quá lớn.".to_owned());
    }
    if refs.iter().any(|r| {
        !matches!(
            r.mime_type.as_str(),
            "image/png" | "image/jpeg" | "image/webp"
        )
    }) {
        return Err("Ảnh tham chiếu phải là PNG, JPEG hoặc WEBP.".to_owned());
    }
    Ok(())
}

fn build_body(
    kind: &str,
    prompt: &str,
    aspect_ratio: &str,
    duration: Option<u32>,
    refs: &[RefImage],
) -> Result<Value, String> {
    validate_ratio(kind, aspect_ratio)?;
    validate_references(refs)?;
    let input = if refs.is_empty() {
        json!(prompt)
    } else {
        let mut items: Vec<Value> = refs
            .iter()
            .map(|r| json!({"type": "image", "mime_type": r.mime_type, "data": r.data}))
            .collect();
        items.push(json!({"type": "text", "text": prompt}));
        Value::Array(items)
    };
    let (model, response_format) = if kind == "video" {
        let seconds = duration.unwrap_or(6).clamp(3, 15);
        (
            VIDEO_MODEL,
            json!({"type": "video", "aspect_ratio": aspect_ratio, "resolution": "720p", "duration": format!("{seconds}s")}),
        )
    } else {
        (
            IMAGE_MODEL,
            json!({"type": "image", "aspect_ratio": aspect_ratio, "image_size": "1K", "mime_type": "image/jpeg"}),
        )
    };
    Ok(json!({"model": model, "input": input, "response_format": response_format}))
}

fn inline_media(map: &serde_json::Map<String, Value>, kind: &str) -> Option<(String, String)> {
    if map.get("type").and_then(Value::as_str) == Some(kind) {
        if let Some(data) = map.get("data").and_then(Value::as_str) {
            let mime = map
                .get("mime_type")
                .and_then(Value::as_str)
                .unwrap_or(if kind == "video" {
                    "video/mp4"
                } else {
                    "image/jpeg"
                });
            return Some((mime.to_owned(), data.to_owned()));
        }
    }
    None
}

/// Tìm khối nội dung `{type: kind, data: base64}` đầu tiên trong phản hồi.
fn find_media(value: &Value, kind: &str) -> Option<(String, String)> {
    match value {
        Value::Object(map) => {
            if let Some(media) = inline_media(map, kind) {
                return Some(media);
            }
            map.values().find_map(|child| find_media(child, kind))
        }
        Value::Array(items) => items.iter().find_map(|child| find_media(child, kind)),
        _ => None,
    }
}

/// Tìm đường dẫn tệp (`uri`) của khối nội dung loại `kind` khi Google trả theo liên kết thay vì dữ liệu trực tiếp.
fn find_uri(value: &Value, kind: &str) -> Option<String> {
    match value {
        Value::Object(map) => {
            if map.get("type").and_then(Value::as_str) == Some(kind) {
                if let Some(uri) = map.get("uri").and_then(Value::as_str) {
                    return Some(uri.to_owned());
                }
            }
            map.values().find_map(|child| find_uri(child, kind))
        }
        Value::Array(items) => items.iter().find_map(|child| find_uri(child, kind)),
        _ => None,
    }
}

fn http_error(code: u16) -> String {
    match code {
        400 => "Google từ chối yêu cầu (nội dung hoặc tham số không hợp lệ).".to_owned(),
        401 | 403 => format!("Google từ chối (HTTP {code}). Nguyên nhân thường gặp: project của key chưa bật billing (model video {VIDEO_MODEL} không có gói miễn phí), key sai/hết hạn, hoặc project bị khóa. Gói Gemini Plus trong ứng dụng Gemini không áp dụng cho API. Bạn có thể bật billing, thêm key OpenAI để dùng Sora, hoặc dùng \"Mở Gemini\" rồi \"Tải video lên\" ở từng cảnh."),
        404 => "Model không còn khả dụng với key này.".to_owned(),
        429 => "Đã hết hạn mức hoặc gọi quá nhanh. Thử lại sau.".to_owned(),
        _ => format!("Google trả lỗi (HTTP {code})."),
    }
}

async fn download_google_media(
    client: &reqwest::Client,
    uri: String,
    used_key: &str,
) -> Result<(String, String), String> {
    // Chỉ tải từ đúng máy chủ Google API, kèm key trong header.
    if !uri.starts_with("https://generativelanguage.googleapis.com/") {
        return Err("Google trả liên kết tới máy chủ không được phép.".to_owned());
    }
    let download = if uri.contains("alt=media") {
        uri
    } else if uri.contains('?') {
        format!("{uri}&alt=media")
    } else {
        format!("{uri}?alt=media")
    };
    let file = client
        .get(download)
        .header("x-goog-api-key", used_key)
        .send()
        .await
        .map_err(|_| "Không tải được video từ Google.".to_owned())?;
    if !file.status().is_success() {
        return Err(http_error(file.status().as_u16()));
    }
    let mime = file
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("video/mp4")
        .split(';')
        .next()
        .unwrap_or("video/mp4")
        .to_owned();
    let bytes = file
        .bytes()
        .await
        .map_err(|_| "Tải video từ Google bị ngắt.".to_owned())?;
    if bytes.is_empty() || bytes.len() > 200 * 1024 * 1024 {
        return Err("Video tải về trống hoặc quá lớn.".to_owned());
    }
    Ok((
        mime,
        base64::engine::general_purpose::STANDARD.encode(&bytes),
    ))
}
async fn run(
    job: Arc<Job>,
    url: String,
    header: (&'static str, String),
    provider: String,
    kind: String,
    body: Value,
) {
    let result: Result<(String, String), String> = async {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(600))
            .build()
            .map_err(|_| "Không tạo được kết nối mạng.".to_owned())?;
        let headers = auth_headers(&provider, header.1);
        let (response, used_key) = post_generation(
            &client,
            &url,
            header.0,
            &headers,
            &body,
            "Không kết nối được tới dịch vụ AI. Kiểm tra mạng.",
            "Không có key khả dụng.",
        )
        .await?;
        if !response.status().is_success() {
            return Err(http_error(response.status().as_u16()));
        }
        let value: Value = response
            .json()
            .await
            .map_err(|_| "Phản hồi từ Google không đọc được.".to_owned())?;
        if provider == "openai" {
            let data = value["data"][0]["b64_json"]
                .as_str()
                .ok_or_else(|| "OpenAI không trả ảnh (có thể bị chặn vì chính sách).".to_owned())?;
            return Ok(("image/jpeg".to_owned(), data.to_owned()));
        }
        if let Some(found) = find_media(&value, &kind) {
            return Ok(found);
        }
        let uri = find_uri(&value, &kind).ok_or_else(|| {
            "Google không trả nội dung tạo ra (có thể bị chặn vì chính sách).".to_owned()
        })?;
        download_google_media(&client, uri, &used_key).await
    }
    .await;
    finish_job(&job, result);
}

pub fn media_gen_configured() -> bool {
    api_key().is_ok()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenProviders {
    google: bool,
    openai: bool,
}

pub fn media_gen_providers() -> GenProviders {
    GenProviders {
        google: api_key().is_ok(),
        openai: openai_key().is_ok(),
    }
}

fn register_job(request_id: String) -> Result<Arc<Job>, String> {
    let job = Arc::new(Job {
        state: Mutex::new(JobState {
            status: "running",
            error: None,
            mime_type: None,
            data: None,
        }),
        started: Instant::now(),
    });
    let mut map = jobs().lock().unwrap();
    if map.len() >= MAX_JOBS {
        map.retain(|_, job| job.state.lock().unwrap().status == "running");
    }
    if map.len() >= MAX_JOBS {
        return Err("Đang có quá nhiều yêu cầu tạo chạy cùng lúc.".to_owned());
    }
    if map.contains_key(&request_id) {
        return Err("Mã yêu cầu đã tồn tại.".to_owned());
    }
    map.insert(request_id, Arc::clone(&job));
    Ok(job)
}

fn validate_request(request_id: &str, prompt: &str) -> Result<String, String> {
    if !valid_request_id(request_id) {
        return Err("Mã yêu cầu không hợp lệ.".to_owned());
    }
    let prompt = prompt.trim().to_owned();
    if prompt.is_empty() || prompt.chars().count() > MAX_PROMPT_CHARS {
        return Err("Mô tả phải có từ 1 đến 4.000 ký tự.".to_owned());
    }
    Ok(prompt)
}

pub fn media_gen_start(
    request_id: String,
    kind: String,
    prompt: String,
    aspect_ratio: String,
    duration_seconds: Option<u32>,
    refs: Vec<RefImage>,
    provider: Option<String>,
) -> Result<(), String> {
    let prompt = validate_request(&request_id, &prompt)?;
    let provider = provider.unwrap_or_else(|| "google".to_owned());
    let openai_video = provider == "openai" && kind == "video";
    if openai_video {
        let key = openai_key()?;
        let body = build_openai_video_body(
            &prompt,
            &aspect_ratio,
            duration_seconds,
            &openai_video_model(),
        )?;
        let job = register_job(request_id)?;
        tokio::spawn(run_openai_video(job, key, body));
        return Ok(());
    }
    let (url, header, body) = match provider.as_str() {
        "google" => (
            lumina_config::urls()
                .google_interactions
                .as_str()
                .to_owned(),
            ("x-goog-api-key", api_key()?),
            build_body(&kind, &prompt, &aspect_ratio, duration_seconds, &refs)?,
        ),
        "openai" => {
            if kind != "image" {
                return Err("Loại nội dung tạo không hợp lệ.".to_owned());
            }
            (
                lumina_config::urls().open_ai_images.as_str().to_owned(),
                ("authorization", format!("Bearer {}", openai_key()?)),
                build_openai_body(&prompt, &aspect_ratio, &openai_image_model())?,
            )
        }
        _ => return Err("Nhà cung cấp tạo ảnh/video chưa được hỗ trợ.".to_owned()),
    };
    let job = register_job(request_id)?;
    tokio::spawn(run(job, url, header, provider, kind, body));
    Ok(())
}

pub fn media_gen_poll(request_id: String) -> Result<GenPoll, String> {
    let job = jobs()
        .lock()
        .unwrap()
        .get(&request_id)
        .cloned()
        .ok_or_else(|| "Không tìm thấy yêu cầu tạo.".to_owned())?;
    let state = job.state.lock().unwrap();
    Ok(GenPoll {
        status: state.status,
        error: state.error.clone(),
        mime_type: state.mime_type.clone(),
        data: state.data.clone(),
        elapsed_ms: job.started.elapsed().as_millis() as u64,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MediaGenStartInput {
    request_id: String,
    kind: String,
    prompt: String,
    aspect_ratio: String,
    duration_seconds: Option<u32>,
    refs: Vec<RefImage>,
    provider: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MediaGenPollInput {
    request_id: String,
}

pub async fn handle_media_gen_configured(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    if serde_json::from_value::<EmptyInput>(input).is_err() {
        return response_error(
            request_id,
            "INVALID_INPUT",
            "Input media_gen_configured không hợp lệ.",
        );
    }
    response_ok(request_id, json!(media_gen_configured()))
}

pub async fn handle_media_gen_providers(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    if serde_json::from_value::<EmptyInput>(input).is_err() {
        return response_error(
            request_id,
            "INVALID_INPUT",
            "Input media_gen_providers không hợp lệ.",
        );
    }
    response_serialized(request_id, media_gen_providers())
}

pub async fn handle_media_gen_start(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let input = match serde_json::from_value::<MediaGenStartInput>(input) {
        Ok(input) => input,
        Err(_) => {
            return response_error(
                request_id,
                "INVALID_INPUT",
                "Yêu cầu tạo nội dung không hợp lệ.",
            )
        }
    };
    match media_gen_start(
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

pub async fn handle_media_gen_poll(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let input = match serde_json::from_value::<MediaGenPollInput>(input) {
        Ok(input) => input,
        Err(_) => {
            return response_error(
                request_id,
                "INVALID_INPUT",
                "Yêu cầu kiểm tra tạo nội dung không hợp lệ.",
            )
        }
    };
    match media_gen_poll(input.request_id) {
        Ok(poll) => response_serialized(request_id, poll),
        Err(message) => response_error(request_id, "INVALID_INPUT", message),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn body_is_validated() {
        assert!(build_body("video", "a", "9:16", Some(8), &[]).is_ok());
        assert!(build_body("video", "a", "1:1", Some(8), &[]).is_err());
        assert!(build_body("audio", "a", "9:16", None, &[]).is_err());
        let bad = RefImage {
            mime_type: "text/html".to_owned(),
            data: "x".to_owned(),
        };
        assert!(build_body("image", "a", "1:1", None, &[bad]).is_err());
    }

    #[test]
    fn video_duration_is_clamped() {
        let body = build_body("video", "a", "16:9", Some(99), &[]).unwrap();
        assert_eq!(body["response_format"]["duration"], "15s");
        let body = build_body("video", "a", "16:9", Some(1), &[]).unwrap();
        assert_eq!(body["response_format"]["duration"], "3s");
    }

    #[test]
    fn finds_nested_media() {
        let value = json!({"steps": [{"type": "model_output", "content": [{"type": "image", "mime_type": "image/png", "data": "QUJD"}]}]});
        assert_eq!(
            find_media(&value, "image"),
            Some(("image/png".to_owned(), "QUJD".to_owned()))
        );
        assert_eq!(find_media(&value, "video"), None);
    }

    #[test]
    fn openai_body_maps_sizes() {
        let body = build_openai_body("a", "9:16", "gpt-image-2.6-sunburst").unwrap();
        assert_eq!(body["size"], "1024x1536");
        assert!(build_openai_body("a", "4:3", "m").is_err());
        assert!(media_gen_start(
            "ok".into(),
            "audio".into(),
            "a".into(),
            "16:9".into(),
            None,
            vec![],
            Some("openai".into())
        )
        .is_err());
    }

    #[test]
    fn openai_video_body_maps_size_and_seconds() {
        let body = build_openai_video_body("a", "9:16", Some(7), "sora-2").unwrap();
        assert_eq!(body["size"], "720x1280");
        assert_eq!(body["seconds"], "8");
        assert_eq!(
            build_openai_video_body("a", "16:9", Some(3), "m").unwrap()["seconds"],
            "4"
        );
        assert_eq!(
            build_openai_video_body("a", "16:9", Some(15), "m").unwrap()["seconds"],
            "12"
        );
        assert!(build_openai_video_body("a", "1:1", None, "m").is_err());
    }

    #[test]
    fn finds_uri() {
        let value = json!({"steps": [{"content": [{"type": "video", "uri": "https://generativelanguage.googleapis.com/v1beta/files/x"}]}]});
        assert!(find_uri(&value, "video").unwrap().ends_with("files/x"));
        assert!(find_uri(&value, "image").is_none());
    }

    #[test]
    fn request_id_is_checked() {
        assert!(valid_request_id("abc-123"));
        assert!(!valid_request_id("../x"));
    }
}
