//! Kết nối Chat AI tới các CLI đã cài và đăng nhập sẵn trên máy: Claude Code, Codex, Gemini.
//!
//! Ranh giới an toàn:
//! - Chỉ chạy ba binary trong allowlist, không qua shell; tham số cố định, người dùng không chèn được cờ.
//! - Prompt đi qua stdin, không bao giờ nằm trong argv (không có option injection, không giới hạn độ dài argv).
//! - Chạy trong thư mục sandbox rỗng và tắt công cụ/ghi file nếu CLI hỗ trợ; không truyền EVERAI_API_KEY.
//! - Kết quả lấy bằng cách poll (không cần quyền sự kiện cho webview); stderr được redact trước khi hiển thị.

use crate::boundaries::redact;
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

pub fn runtime() -> &'static tokio::runtime::Runtime {
    static RUNTIME: OnceLock<tokio::runtime::Runtime> = OnceLock::new();
    RUNTIME.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("CLI runtime could not start")
    })
}

const MAX_PROMPT_CHARS: usize = 20_000;
const MAX_OUTPUT_BYTES: usize = 256 * 1024;
const MAX_STDERR_BYTES: usize = 16 * 1024;
const RUN_TIMEOUT: Duration = Duration::from_secs(240);
const MAX_JOBS: usize = 32;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Provider {
    Claude,
    Codex,
    Gemini,
}

impl Provider {
    fn parse(id: &str) -> Option<Self> {
        match id {
            "claude" => Some(Self::Claude),
            "codex" => Some(Self::Codex),
            "gemini" => Some(Self::Gemini),
            _ => None,
        }
    }
    fn id(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
            Self::Gemini => "gemini",
        }
    }
    fn binary(self) -> &'static str {
        self.id()
    }
    fn label(self) -> &'static str {
        match self {
            Self::Claude => "Claude Code",
            Self::Codex => "Codex",
            Self::Gemini => "Gemini CLI",
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderStatus {
    id: &'static str,
    label: &'static str,
    installed: bool,
    version: Option<String>,
    /// Claude và Codex: đã đăng nhập chưa (Gemini: không xác định).
    logged_in: Option<bool>,
    account: Option<CliAccount>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatPoll {
    /// running | done | error | cancelled
    status: &'static str,
    /// starting | thinking | writing | finished
    phase: &'static str,
    text: String,
    error: Option<String>,
    activity: Option<String>,
    elapsed_ms: u64,
}

struct JobState {
    status: &'static str,
    phase: &'static str,
    text: String,
    error: Option<String>,
    activity: Option<String>,
}

struct Job {
    state: Mutex<JobState>,
    child: Mutex<Option<Child>>,
    started: Instant,
}

fn jobs() -> &'static Mutex<HashMap<String, Arc<Job>>> {
    static JOBS: OnceLock<Mutex<HashMap<String, Arc<Job>>>> = OnceLock::new();
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

/// PATH của app GUI thường rất ngắn, nên tìm thêm ở các thư mục cài CLI phổ biến.
pub(crate) fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    if let Some(home) = home_dir() {
        for extra in [
            ".local/bin",
            ".cargo/bin",
            ".npm-global/bin",
            ".bun/bin",
            ".volta/bin",
            "bin",
        ] {
            dirs.push(home.join(extra));
        }
    }
    for extra in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
        dirs.push(PathBuf::from(extra));
    }
    dirs
}

pub(crate) fn is_executable(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.is_file()
            && path
                .metadata()
                .map(|meta| meta.permissions().mode() & 0o111 != 0)
                .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        path.is_file()
    }
}

/// Lệnh (tên hoặc đường dẫn tuyệt đối) có tồn tại và chạy được không; dùng để kiểm tra MCP stdio mà không chạy thử.
pub fn command_exists(command: &str) -> bool {
    if command.contains('/') || command.contains('\\') {
        return is_executable(Path::new(command));
    }
    search_dirs().iter().any(|dir| {
        is_executable(&dir.join(command))
            || (cfg!(windows) && is_executable(&dir.join(format!("{command}.exe"))))
    })
}

fn find_binary(provider: Provider) -> Option<PathBuf> {
    let name = provider.binary();
    let candidates: Vec<String> = if cfg!(windows) {
        vec![
            format!("{name}.exe"),
            format!("{name}.cmd"),
            format!("{name}.bat"),
        ]
    } else {
        vec![name.to_owned()]
    };
    for dir in search_dirs() {
        for candidate in &candidates {
            let path = dir.join(candidate);
            if is_executable(&path) {
                return Some(path);
            }
        }
    }
    None
}

/// PATH cho tiến trình con: thư mục của binary + các thư mục tìm kiếm (để script node tìm được `node`).
fn child_path(binary: &Path) -> Option<std::ffi::OsString> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(parent) = binary.parent() {
        dirs.push(parent.to_path_buf());
    }
    dirs.extend(search_dirs());
    std::env::join_paths(dirs).ok()
}

fn read_version(binary: &Path) -> Option<String> {
    let mut command = Command::new(binary);
    command
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if let Some(path) = child_path(binary) {
        command.env("PATH", path);
    }
    let mut child = command.spawn().ok()?;
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(40)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let mut out = String::new();
    child
        .stdout
        .take()?
        .take(512)
        .read_to_string(&mut out)
        .ok()?;
    let line = out.lines().next()?.trim();
    (!line.is_empty()).then(|| line.chars().take(80).collect())
}

fn sandbox_dir() -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join("lumina-veyra-ai-sandbox");
    std::fs::create_dir_all(&dir)
        .map_err(|_| "Không tạo được thư mục chạy AI an toàn.".to_owned())?;
    Ok(dir)
}

/// Giải mã một ảnh dạng data URL (png, jpeg, webp, gif; tối đa 5 MB) và ghi vào thư mục chạy AI an toàn.
fn write_attached_image(
    sandbox: &Path,
    request_id: &str,
    index: usize,
    data: &str,
) -> Result<PathBuf, String> {
    use base64::Engine;
    let (head, body) = data
        .strip_prefix("data:image/")
        .and_then(|rest| rest.split_once(";base64,"))
        .ok_or_else(|| "Ảnh đính kèm không hợp lệ.".to_owned())?;
    let ext = match head {
        "png" => "png",
        "jpeg" | "jpg" => "jpg",
        "webp" => "webp",
        "gif" => "gif",
        _ => return Err("Chỉ nhận ảnh png, jpeg, webp hoặc gif.".to_owned()),
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(body)
        .map_err(|_| "Ảnh đính kèm không hợp lệ.".to_owned())?;
    if bytes.is_empty() || bytes.len() > 5 * 1024 * 1024 {
        return Err("Mỗi ảnh phải nhỏ hơn 5 MB.".to_owned());
    }
    let path = sandbox.join(format!("img-{request_id}-{index}.{ext}"));
    std::fs::write(&path, &bytes).map_err(|_| "Không lưu được ảnh đính kèm.".to_owned())?;
    Ok(path)
}

fn valid_request_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn parse_effort(effort: &str) -> Result<Option<&str>, String> {
    match effort {
        "" | "default" => Ok(None),
        "low" | "medium" | "high" | "xhigh" => Ok(Some(effort)),
        _ => Err("Mức độ suy nghĩ chưa được hỗ trợ.".to_owned()),
    }
}

fn build_args(
    provider: Provider,
    model: &str,
    effort: &str,
    sandbox: &Path,
) -> Result<Vec<String>, String> {
    let effort = parse_effort(effort)?;
    match provider {
        Provider::Claude => {
            let mut args: Vec<String> = [
                "-p",
                "--tools",
                "",
                "--no-session-persistence",
                "--output-format",
                "json",
            ]
            .iter()
            .map(|s| (*s).to_owned())
            .collect();
            match model {
                "" | "default" => {}
                "sonnet" | "opus" | "haiku" => {
                    args.push("--model".to_owned());
                    args.push(model.to_owned());
                }
                _ => return Err("Model Claude chưa được hỗ trợ.".to_owned()),
            }
            if let Some(level) = effort {
                args.push("--effort".to_owned());
                args.push(level.to_owned());
            }
            Ok(args)
        }
        Provider::Codex => {
            let valid_slug = model.len() <= 40
                && model
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
            if !(model.is_empty()
                || model == "default"
                || (valid_slug && model.starts_with("gpt-")))
            {
                return Err("Model Codex chưa được hỗ trợ.".to_owned());
            }
            let mut args: Vec<String> = [
                "exec",
                "--sandbox",
                "read-only",
                "--skip-git-repo-check",
                "--ephemeral",
                "--color",
                "never",
            ]
            .iter()
            .map(|s| (*s).to_owned())
            .collect();
            if let Some(level) = effort {
                args.push("-c".to_owned());
                args.push(format!("model_reasoning_effort=\"{level}\""));
            }
            args.push("-C".to_owned());
            args.push(sandbox.to_string_lossy().into_owned());
            args.push("-".to_owned());
            Ok(args)
        }
        Provider::Gemini => {
            if !(model.is_empty() || model == "default") {
                return Err("Model Gemini chưa được hỗ trợ.".to_owned());
            }
            Ok(vec![
                "-p".to_owned(),
                "Trả lời yêu cầu nhận qua đầu vào chuẩn (stdin).".to_owned(),
            ])
        }
    }
}

/// Cho CLI đúng hai công cụ đọc web; mọi công cụ khác vẫn tắt.
fn allow_web(provider: Provider, args: &mut Vec<String>) {
    const WEB_TOOLS: &str = "WebSearch,WebFetch";
    match provider {
        Provider::Claude => {
            if let Some(at) = args.iter().position(|arg| arg == "--tools") {
                args[at + 1] = WEB_TOOLS.to_owned();
                args.extend(["--allowedTools".to_owned(), WEB_TOOLS.to_owned()]);
            }
        }
        Provider::Codex => args.insert(0, "--search".to_owned()),
        Provider::Gemini => {}
    }
}

fn without_hook_lines(output: &str) -> String {
    output
        .lines()
        .filter(|line| !line.starts_with("hook: "))
        .collect::<Vec<_>>()
        .join("\n")
}

fn set_error(job: &Job, message: String) {
    let mut state = job.state.lock().unwrap();
    if state.status == "running" {
        state.status = "error";
        state.phase = "finished";
        state.error = Some(message);
    }
}

// Keep CLI sign-in notices and metadata out of drafts and outgoing messages.
fn claude_result(output: &str) -> Option<String> {
    let result = output.lines().rev().find_map(|line| {
        let v: serde_json::Value = serde_json::from_str(line).ok()?;
        (v["type"] == "result").then_some(v)
    })?;
    if result["is_error"] != false {
        return None;
    }
    result["result"].as_str().map(str::to_owned)
}

#[test]
fn claude_notice_is_never_a_reply() {
    let raw = r#"Warning: this sign-in ends between 2026-12-27 and 2026-12-30
{"type":"result","is_error":false,"result":"Chào bạn"}"#;
    assert_eq!(claude_result(raw).as_deref(), Some("Chào bạn"));
    assert!(claude_result("Warning: this sign-in ends").is_none());
    assert!(claude_result(r#"{"type":"result","is_error":true,"result":"expired"}"#).is_none());
}

/// Dòng log nội bộ của CLI (ví dụ máy chủ MCP chưa đăng nhập) không phải tiến độ để hiện cho người dùng.
fn is_log_line(line: &str) -> bool {
    line.contains(" ERROR ")
        || line.contains(" WARN ")
        || line.contains("rmcp::")
        || line.contains("AuthRequired")
}

/// Dòng tiến trình cho người dùng. Codex in cả prompt, hook và đường dẫn ra stderr
/// nên chỉ lấy bước đã biết, không đưa log thô lên màn hình.
fn step_label(provider: Provider, line: &str) -> Option<String> {
    let line = line.trim();
    if provider == Provider::Codex {
        return line
            .starts_with("web search:")
            .then(|| "Đang tìm trên web…".to_owned());
    }
    (!line.is_empty() && !is_log_line(line)).then(|| redact(line).chars().take(140).collect())
}

fn run_job(
    job: Arc<Job>,
    provider: Provider,
    binary: PathBuf,
    args: Vec<String>,
    prompt: String,
    sandbox: PathBuf,
    answer_file: Option<PathBuf>,
    env: Vec<(String, String)>,
) {
    let mut command = Command::new(&binary);
    command.envs(env);
    command
        .args(&args)
        .current_dir(&sandbox)
        .env_remove("EVERAI_API_KEY")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(path) = child_path(&binary) {
        command.env("PATH", path);
    }
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(_) => {
            set_error(
                &job,
                format!(
                    "Không chạy được {}. Kiểm tra lại bản cài đặt.",
                    provider.label()
                ),
            );
            return;
        }
    };
    let stdin = child.stdin.take();
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    *job.child.lock().unwrap() = Some(child);
    {
        let mut state = job.state.lock().unwrap();
        if state.status == "running" {
            state.phase = "thinking";
        }
    }

    let writer = thread::spawn(move || {
        if let Some(mut stdin) = stdin {
            let _ = stdin.write_all(prompt.as_bytes());
        }
    });

    let out_job = Arc::clone(&job);
    let out_thread = thread::spawn(move || {
        let Some(mut stdout) = stdout else { return };
        let mut buffer = [0u8; 4096];
        let mut structured = String::new();
        let mut pending: Vec<u8> = Vec::new();
        let mut total = 0usize;
        loop {
            match stdout.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(count) => {
                    total += count;
                    if total > MAX_OUTPUT_BYTES {
                        break;
                    }
                    pending.extend_from_slice(&buffer[..count]);
                    // Chỉ đẩy phần UTF-8 hợp lệ; byte dở của ký tự nhiều byte để lại lần sau.
                    let valid = match std::str::from_utf8(&pending) {
                        Ok(_) => pending.len(),
                        Err(error) => error.valid_up_to(),
                    };
                    if valid > 0 {
                        let chunk = String::from_utf8_lossy(&pending[..valid]).into_owned();
                        pending.drain(..valid);
                        if provider == Provider::Claude || answer_file.is_some() {
                            structured.push_str(&chunk);
                            continue;
                        }
                        let mut state = out_job.state.lock().unwrap();
                        state.text.push_str(&chunk);
                        if state.status == "running" {
                            state.phase = "writing";
                        }
                    }
                }
            }
        }
        if provider == Provider::Claude {
            if let Some(answer) = claude_result(&structured) {
                out_job.state.lock().unwrap().text = answer;
            }
        }
        if let Some(file) = &answer_file {
            let answer = std::fs::read_to_string(file).unwrap_or_default();
            let _ = std::fs::remove_file(file);
            out_job.state.lock().unwrap().text = if answer.trim().is_empty() {
                without_hook_lines(&structured)
            } else {
                answer
            };
        }
    });

    let err_job = Arc::clone(&job);
    let err_buffer = Arc::new(Mutex::new(String::new()));
    let err_buffer_writer = Arc::clone(&err_buffer);
    let err_thread = thread::spawn(move || {
        let Some(mut stderr) = stderr else { return };
        let mut buffer = [0u8; 2048];
        loop {
            match stderr.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(count) => {
                    let chunk = String::from_utf8_lossy(&buffer[..count]).into_owned();
                    let mut collected = err_buffer_writer.lock().unwrap();
                    if collected.len() < MAX_STDERR_BYTES {
                        collected.push_str(&chunk);
                    }
                    if provider == Provider::Claude {
                        continue;
                    }
                    if let Some(step) = chunk
                        .lines()
                        .rev()
                        .find_map(|line| step_label(provider, line))
                    {
                        err_job.state.lock().unwrap().activity = Some(step);
                    }
                }
            }
        }
    });

    // Chờ tiến trình kết thúc, hủy, hoặc quá hạn.
    let exit_ok = loop {
        let finished = {
            let mut guard = job.child.lock().unwrap();
            match guard.as_mut() {
                Some(child) => match child.try_wait() {
                    Ok(Some(status)) => Some(status.success()),
                    Ok(None) => None,
                    Err(_) => Some(false),
                },
                None => Some(false),
            }
        };
        if let Some(success) = finished {
            break success;
        }
        if job.state.lock().unwrap().status != "running" {
            break false;
        }
        if job.started.elapsed() > RUN_TIMEOUT {
            if let Some(child) = job.child.lock().unwrap().as_mut() {
                let _ = child.kill();
            }
            set_error(
                &job,
                "AI trả lời quá lâu nên đã dừng. Thử lại với yêu cầu ngắn hơn.".to_owned(),
            );
            break false;
        }
        thread::sleep(Duration::from_millis(60));
    };
    let _ = writer.join();
    let _ = out_thread.join();
    let _ = err_thread.join();
    if let Some(mut child) = job.child.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    let mut state = job.state.lock().unwrap();
    if state.status != "running" {
        return;
    }
    if exit_ok && !state.text.trim().is_empty() {
        state.status = "done";
        state.phase = "finished";
    } else {
        let detail = redact(err_buffer.lock().unwrap().trim());
        let hint = if detail.is_empty() {
            "Không nhận được trả lời. Kiểm tra CLI đã đăng nhập chưa.".to_owned()
        } else {
            let tail: String = detail
                .chars()
                .rev()
                .take(300)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect();
            format!("{} báo lỗi: {}", provider.label(), tail)
        };
        state.status = "error";
        state.phase = "finished";
        state.error = Some(hint);
    }
}

fn prune_finished(map: &mut HashMap<String, Arc<Job>>) {
    if map.len() < MAX_JOBS {
        return;
    }
    map.retain(|_, job| job.state.lock().unwrap().status == "running");
}

fn openai_key() -> Option<String> {
    crate::secrets::get("OPENAI_API_KEY")
}

fn anthropic_key() -> Option<String> {
    crate::secrets::get("ANTHROPIC_API_KEY")
}

fn valid_anthropic_model(model: &str) -> bool {
    model.starts_with("claude-")
        && model.len() <= 80
        && model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
}

fn anthropic_http_error(code: u16) -> String {
    match code {
        401 | 403 => "Key Claude không hợp lệ hoặc không có quyền dùng model này.".to_owned(),
        404 => "Model không tồn tại với key này.".to_owned(),
        429 => "Claude báo hết hạn mức hoặc gọi quá nhanh.".to_owned(),
        529 => "Claude đang quá tải, thử lại sau.".to_owned(),
        _ => format!("Claude trả lỗi (HTTP {code})."),
    }
}

async fn run_anthropic(job: Arc<Job>, key: String, model: String, prompt: String) {
    let result: Result<String, String> = async {
        let client = reqwest::Client::builder().timeout(RUN_TIMEOUT).build().map_err(|_| "Không tạo được kết nối mạng.".to_owned())?;
        let body = serde_json::json!({"model": model, "max_tokens": 8192, "messages": [{"role": "user", "content": prompt}]});
        let mut keys = vec![key];
        for next in crate::secrets::get_all("ANTHROPIC_API_KEY") {
            if !keys.contains(&next) { keys.push(next); }
        }
        let mut response = None;
        for (index, key) in keys.iter().enumerate() {
            let current = client.post("https://api.anthropic.com/v1/messages")
                .header("x-api-key", key)
                .header("anthropic-version", "2023-06-01")
                .json(&body).send().await
                .map_err(|_| "Không kết nối được tới Claude. Kiểm tra mạng.".to_owned())?;
            if current.status().as_u16() == 429 && index + 1 < keys.len() { continue; }
            response = Some(current);
            break;
        }
        let response = response.ok_or_else(|| "Không có key Claude khả dụng.".to_owned())?;
        if !response.status().is_success() {
            return Err(anthropic_http_error(response.status().as_u16()));
        }
        let value: serde_json::Value = response.json().await.map_err(|_| "Phản hồi từ Claude không đọc được.".to_owned())?;
        let text: String = value["content"].as_array().map(|parts| parts.iter().filter(|p| p["type"] == "text").filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("")).unwrap_or_default();
        if text.trim().is_empty() { Err("Claude không trả nội dung.".to_owned()) } else { Ok(text) }
    }
    .await;
    let mut state = job.state.lock().unwrap();
    if state.status != "running" {
        return;
    }
    state.phase = "finished";
    match result {
        Ok(mut text) => {
            text.truncate(MAX_OUTPUT_BYTES);
            state.text = text;
            state.status = "done";
        }
        Err(message) => {
            state.status = "error";
            state.error = Some(message);
        }
    }
}

#[derive(Serialize)]
pub struct ModelInfo {
    id: String,
    name: String,
}

/// Danh sách model Claude mà key này dùng được.
pub async fn ai_anthropic_models() -> Result<Vec<ModelInfo>, String> {
    let key = anthropic_key().ok_or_else(|| "Chưa có key Claude.".to_owned())?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "Không tạo được kết nối mạng.".to_owned())?;
    let response = client
        .get("https://api.anthropic.com/v1/models?limit=100")
        .header("x-api-key", key)
        .header("anthropic-version", "2023-06-01")
        .send()
        .await
        .map_err(|_| "Không kết nối được tới Claude.".to_owned())?;
    if !response.status().is_success() {
        return Err(anthropic_http_error(response.status().as_u16()));
    }
    let value: serde_json::Value = response
        .json()
        .await
        .map_err(|_| "Phản hồi từ Claude không đọc được.".to_owned())?;
    Ok(value["data"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|m| {
                    let id = m["id"].as_str()?;
                    if !valid_anthropic_model(id) {
                        return None;
                    }
                    Some(ModelInfo {
                        id: id.to_owned(),
                        name: m["display_name"].as_str().unwrap_or(id).to_owned(),
                    })
                })
                .collect()
        })
        .unwrap_or_default())
}

fn valid_openai_model(model: &str) -> bool {
    model.starts_with("gpt-")
        && model.len() <= 60
        && model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
}

fn openai_http_error(code: u16) -> String {
    match code {
        401 | 403 => "OPENAI_API_KEY không hợp lệ hoặc không có quyền dùng model này.".to_owned(),
        404 => "Model không tồn tại với key này.".to_owned(),
        429 => "OpenAI báo hết hạn mức hoặc gọi quá nhanh.".to_owned(),
        _ => format!("OpenAI trả lỗi (HTTP {code})."),
    }
}

fn extract_openai_text(value: &serde_json::Value) -> String {
    let mut text = String::new();
    if let Some(items) = value["output"].as_array() {
        for item in items {
            if let Some(content) = item["content"].as_array() {
                for part in content {
                    if part["type"] == "output_text" {
                        if let Some(t) = part["text"].as_str() {
                            text.push_str(t);
                        }
                    }
                }
            }
        }
    }
    if text.is_empty() {
        if let Some(t) = value["output_text"].as_str() {
            text.push_str(t);
        }
    }
    text
}

async fn run_openai(
    job: Arc<Job>,
    key: String,
    model: String,
    effort: Option<String>,
    prompt: String,
) {
    let result: Result<String, String> = async {
        let client = reqwest::Client::builder()
            .timeout(RUN_TIMEOUT)
            .build()
            .map_err(|_| "Không tạo được kết nối mạng.".to_owned())?;
        let mut keys = vec![key];
        for next in crate::secrets::get_all("OPENAI_API_KEY") {
            if !keys.contains(&next) {
                keys.push(next);
            }
        }
        let send = |key: String, with_reasoning: bool| {
            let mut body = serde_json::json!({"model": model, "input": prompt, "store": false});
            if let (true, Some(level)) = (with_reasoning, effort.as_deref()) {
                body["reasoning"] =
                    serde_json::json!({"effort": if level == "xhigh" { "high" } else { level }});
            }
            client
                .post("https://api.openai.com/v1/responses")
                .bearer_auth(&key)
                .json(&body)
                .send()
        };
        let mut selected = None;
        for (index, key) in keys.iter().enumerate() {
            let mut current = send(key.clone(), true)
                .await
                .map_err(|_| "Không kết nối được tới OpenAI. Kiểm tra mạng.".to_owned())?;
            if current.status().as_u16() == 400 && effort.is_some() {
                current = send(key.clone(), false)
                    .await
                    .map_err(|_| "Không kết nối được tới OpenAI. Kiểm tra mạng.".to_owned())?;
            }
            if current.status().as_u16() == 429 && index + 1 < keys.len() {
                continue;
            }
            selected = Some(current);
            break;
        }
        let response = selected.ok_or_else(|| "Không có key OpenAI khả dụng.".to_owned())?;
        if !response.status().is_success() {
            return Err(openai_http_error(response.status().as_u16()));
        }
        let value: serde_json::Value = response
            .json()
            .await
            .map_err(|_| "Phản hồi từ OpenAI không đọc được.".to_owned())?;
        let text = extract_openai_text(&value);
        if text.trim().is_empty() {
            Err("OpenAI không trả nội dung.".to_owned())
        } else {
            Ok(text)
        }
    }
    .await;
    let mut state = job.state.lock().unwrap();
    if state.status != "running" {
        return;
    }
    state.phase = "finished";
    match result {
        Ok(mut text) => {
            text.truncate(MAX_OUTPUT_BYTES);
            state.text = text;
            state.status = "done";
        }
        Err(message) => {
            state.status = "error";
            state.error = Some(message);
        }
    }
}

/// Danh sách model chat của OpenAI mà key này dùng được (chỉ họ gpt-, bỏ ảnh/âm thanh/embedding).
pub async fn ai_openai_models() -> Result<Vec<String>, String> {
    let key = openai_key().ok_or_else(|| "Chưa cấu hình OPENAI_API_KEY.".to_owned())?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "Không tạo được kết nối mạng.".to_owned())?;
    let response = client
        .get("https://api.openai.com/v1/models")
        .bearer_auth(key)
        .send()
        .await
        .map_err(|_| "Không kết nối được tới OpenAI.".to_owned())?;
    if !response.status().is_success() {
        return Err(openai_http_error(response.status().as_u16()));
    }
    let value: serde_json::Value = response
        .json()
        .await
        .map_err(|_| "Phản hồi từ OpenAI không đọc được.".to_owned())?;
    let skip = [
        "image",
        "audio",
        "realtime",
        "tts",
        "transcribe",
        "embedding",
        "moderation",
        "search",
        "instruct",
        "codex",
        "whisper",
        "dall",
    ];
    let mut ids: Vec<String> = value["data"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|m| m["id"].as_str())
                .filter(|id| {
                    valid_openai_model(id)
                        && !skip.iter().any(|w| id.contains(w))
                        && !id
                            .chars()
                            .rev()
                            .take(10)
                            .all(|c| c.is_ascii_digit() || c == '-')
                })
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();
    ids.sort();
    ids.reverse();
    ids.truncate(30);
    Ok(ids)
}

#[derive(Serialize, Default)]
struct CliAccount {
    email: Option<String>,
    plan: Option<String>,
}

fn claude_account(out: &str) -> Option<CliAccount> {
    let status: serde_json::Value = serde_json::from_str(out).ok()?;
    if status["loggedIn"] != true {
        return None;
    }
    let field = |key: &str, max: usize| {
        status[key]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.len() <= max && !s.chars().any(char::is_control))
            .map(str::to_owned)
    };
    Some(CliAccount {
        email: field("email", 254).filter(|s| s.contains('@')),
        plan: field("subscriptionType", 48).or_else(|| field("planTier", 48)),
    })
}

#[test]
fn only_display_signed_in_account_fields() {
    assert!(claude_account(r#"{"loggedIn":false,"email":"old@example.org"}"#).is_none());
    let account = claude_account(
        r#"{"loggedIn":true,"email":"me@example.org","subscriptionType":"pro","orgId":"hidden"}"#,
    )
    .unwrap();
    assert_eq!(
        serde_json::to_value(account).unwrap(),
        serde_json::json!({"email":"me@example.org","plan":"pro"})
    );
}

fn cli_account(provider: Provider, binary: &Path) -> Option<CliAccount> {
    let args: &[&str] = match provider {
        Provider::Claude => &["auth", "status"],
        Provider::Codex => &["login", "status"],
        Provider::Gemini => return Some(CliAccount::default()),
    };
    let mut command = Command::new(binary);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(if provider == Provider::Codex {
            Stdio::piped()
        } else {
            Stdio::null()
        });
    if let Some(path) = child_path(binary) {
        command.env("PATH", path);
    }
    let Ok(mut child) = command.spawn() else {
        return None;
    };
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut out = String::new();
                if let Some(mut stdout) = child.stdout.take() {
                    let _ = stdout.read_to_string(&mut out);
                }
                if !status.success() {
                    return None;
                }
                if provider == Provider::Claude {
                    return claude_account(&out);
                }
                if let Some(mut stderr) = child.stderr.take() {
                    let _ = stderr.read_to_string(&mut out);
                }
                return out
                    .to_lowercase()
                    .contains("logged in")
                    .then(CliAccount::default);
            }
            Ok(None) if started.elapsed() > Duration::from_secs(5) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            Ok(None) => thread::sleep(Duration::from_millis(50)),
            Err(_) => return None,
        }
    }
}

/// Mở luồng đăng nhập của Claude hoặc Codex (trình duyệt tự mở). Giao diện poll `ai_cli_detect` để biết khi nào xong.
pub fn ai_cli_login(provider: String) -> Result<(), String> {
    let provider = match Provider::parse(&provider) {
        Some(p @ (Provider::Claude | Provider::Codex)) => p,
        _ => return Err("Nhà cung cấp này không hỗ trợ đăng nhập trong app.".to_owned()),
    };
    let binary = find_binary(provider)
        .ok_or_else(|| format!("Chưa tìm thấy {} trên máy này.", provider.label()))?;
    if cli_account(provider, &binary).is_some() {
        return Ok(());
    }
    let mut command = Command::new(&binary);
    if provider == Provider::Claude {
        command.args(["auth", "login"]);
    } else {
        command.arg("login");
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(path) = child_path(&binary) {
        command.env("PATH", path);
    }
    let mut child = command
        .spawn()
        .map_err(|_| "Không mở được màn hình đăng nhập ChatGPT.".to_owned())?;
    thread::spawn(move || {
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(300) {
            if matches!(child.try_wait(), Ok(Some(_)) | Err(_)) {
                return;
            }
            thread::sleep(Duration::from_millis(500));
        }
        let _ = child.kill();
        let _ = child.wait();
    });
    Ok(())
}

/// Danh sách nhà cung cấp: CLI chính chủ dùng gói đã đăng ký (Claude Code, Codex) và API key.
pub fn ai_cli_detect() -> Vec<ProviderStatus> {
    let status = |id: &'static str, label: &'static str, name: &str| ProviderStatus {
        id,
        label,
        installed: crate::secrets::get(name).is_some(),
        version: None,
        logged_in: None,
        account: None,
    };
    let cli = |provider: Provider, label: &'static str| {
        let binary = find_binary(provider);
        let version = binary.as_deref().and_then(read_version);
        let account = binary.as_deref().and_then(|b| cli_account(provider, b));
        let logged_in = binary.as_ref().map(|_| account.is_some());
        ProviderStatus {
            id: provider.id(),
            label,
            installed: binary.is_some(),
            version,
            logged_in,
            account,
        }
    };
    vec![
        cli(Provider::Claude, "Claude Code · gói của bạn"),
        cli(Provider::Codex, "ChatGPT (Codex) · gói của bạn"),
        status("anthropic", "Claude · API key", "ANTHROPIC_API_KEY"),
        status("openai", "ChatGPT · API key", "OPENAI_API_KEY"),
        status("google", "Google · ảnh và video", "GEMINI_API_KEY"),
    ]
}

/// Starts an AI chat job for the Lumina CLI service.
pub fn ai_cli_start_backend(
    request_id: String,
    provider: String,
    model: String,
    effort: Option<String>,
    prompt: String,
    use_apps: Option<bool>,
    images: Option<Vec<String>>,
    web_search: Option<bool>,
) -> Result<(), String> {
    ai_cli_start_inner(
        request_id, provider, model, effort, prompt, use_apps, images, web_search,
    )
}

fn ai_cli_start_inner(
    request_id: String,
    provider: String,
    model: String,
    effort: Option<String>,
    prompt: String,
    use_apps: Option<bool>,
    images: Option<Vec<String>>,
    web_search: Option<bool>,
) -> Result<(), String> {
    if !valid_request_id(&request_id) {
        return Err("Mã yêu cầu AI không hợp lệ.".to_owned());
    }
    let prompt = prompt.trim().to_owned();
    let web = web_search == Some(true);
    if web && !matches!(provider.as_str(), "claude" | "codex") {
        return Err("Tìm trên web chỉ chạy với ChatGPT (Codex) hoặc Claude Code.".to_owned());
    }
    if prompt.is_empty() || prompt.chars().count() > MAX_PROMPT_CHARS {
        return Err("Nội dung gửi AI phải có từ 1 đến 20.000 ký tự.".to_owned());
    }
    if provider == "anthropic" {
        let key = anthropic_key()
            .ok_or_else(|| "Chưa có key Claude. Nhập key trong mục Kết nối AI.".to_owned())?;
        if !valid_anthropic_model(&model) {
            return Err("Model Claude không hợp lệ.".to_owned());
        }
        let job = Arc::new(Job {
            state: Mutex::new(JobState {
                status: "running",
                phase: "thinking",
                text: String::new(),
                error: None,
                activity: None,
            }),
            child: Mutex::new(None),
            started: Instant::now(),
        });
        {
            let mut map = jobs().lock().unwrap();
            prune_finished(&mut map);
            if map.contains_key(&request_id) {
                return Err("Mã yêu cầu AI đã tồn tại.".to_owned());
            }
            map.insert(request_id, Arc::clone(&job));
        }
        runtime().spawn(run_anthropic(job, key, model, prompt));
        return Ok(());
    }
    if provider == "openai" {
        let key = openai_key().ok_or_else(|| {
            "Chưa cấu hình OPENAI_API_KEY. Thêm biến môi trường rồi khởi động lại ứng dụng."
                .to_owned()
        })?;
        if !valid_openai_model(&model) {
            return Err("Model OpenAI không hợp lệ.".to_owned());
        }
        let effort = effort.filter(|e| parse_effort(e).map(|v| v.is_some()).unwrap_or(false));
        let job = Arc::new(Job {
            state: Mutex::new(JobState {
                status: "running",
                phase: "thinking",
                text: String::new(),
                error: None,
                activity: None,
            }),
            child: Mutex::new(None),
            started: Instant::now(),
        });
        {
            let mut map = jobs().lock().unwrap();
            prune_finished(&mut map);
            if map.contains_key(&request_id) {
                return Err("Mã yêu cầu AI đã tồn tại.".to_owned());
            }
            map.insert(request_id, Arc::clone(&job));
        }
        runtime().spawn(run_openai(job, key, model, effort, prompt));
        return Ok(());
    }
    let provider =
        Provider::parse(&provider).ok_or_else(|| "Nhà cung cấp AI chưa được hỗ trợ.".to_owned())?;
    let binary = find_binary(provider)
        .ok_or_else(|| format!("Chưa tìm thấy {} trên máy này.", provider.label()))?;
    let sandbox = sandbox_dir()?;
    let mut args = build_args(provider, &model, effort.as_deref().unwrap_or(""), &sandbox)?;
    if web {
        allow_web(provider, &mut args);
    }
    // Codex in cả log hook ra stdout nên lấy câu trả lời từ tệp riêng.
    let answer_file = (provider == Provider::Codex && valid_request_id(&request_id))
        .then(|| sandbox.join(format!("answer-{request_id}.txt")));
    if let Some(file) = &answer_file {
        let at = args.len().saturating_sub(1);
        args.splice(at..at, ["-o".to_owned(), file.display().to_string()]);
    }
    // Ảnh đính kèm (data URL) ghi thành tệp tạm trong thư mục chạy AI an toàn rồi truyền cho Codex bằng `--image`; xóa ngay khi phiên kết thúc.
    let mut image_files: Vec<PathBuf> = Vec::new();
    if let Some(list) = images.filter(|list| !list.is_empty()) {
        if provider != Provider::Codex {
            return Err(
                "Model này chưa nhận ảnh. Chọn ChatGPT (Codex) để đính kèm ảnh.".to_owned(),
            );
        }
        if list.len() > 4 {
            return Err("Chỉ đính kèm tối đa 4 ảnh.".to_owned());
        }
        for (index, data) in list.iter().enumerate() {
            let written = write_attached_image(&sandbox, &request_id, index, data);
            match written {
                Ok(path) => image_files.push(path),
                Err(message) => {
                    for file in &image_files {
                        let _ = std::fs::remove_file(file);
                    }
                    return Err(message);
                }
            }
        }
        let at = args
            .iter()
            .position(|arg| arg == "-C")
            .unwrap_or(args.len());
        for (offset, path) in image_files.iter().enumerate() {
            args.insert(at + offset, format!("--image={}", path.display()));
        }
    }
    // Ứng dụng cho Agent (MCP): chỉ khi giao diện yêu cầu (khung Agent) và CLI có cờ truyền cấu hình đã kiểm chứng.
    // Hiện chỉ Claude Code (`--mcp-config`); Codex/Gemini chưa hỗ trợ nên không nhận ứng dụng nào.
    let mut temp_config: Option<PathBuf> = None;
    let mut env: Vec<(String, String)> = Vec::new();
    if use_apps == Some(true) {
        if provider == Provider::Codex {
            if let Some(apps) = crate::ai::mcp::prepare_codex()? {
                let at = args.len().saturating_sub(1);
                args.splice(at..at, apps.args);
                // Chỉ nạp ứng dụng đã bật trong app, không kèm máy chủ MCP cấu hình riêng trên máy.
                if let Some(exec) = args.iter().position(|arg| arg == "exec") {
                    args.insert(exec + 1, "--ignore-user-config".to_owned());
                }
                env = apps.env;
            }
        } else if provider == Provider::Claude {
            if !valid_request_id(&request_id) {
                return Err("Mã yêu cầu AI không hợp lệ.".to_owned());
            }
            if let Some(prepared) = crate::ai::mcp::prepare_claude(&request_id)? {
                args.extend(prepared.args);
                temp_config = Some(prepared.file);
            }
        }
    }

    let job = Arc::new(Job {
        state: Mutex::new(JobState {
            status: "running",
            phase: "starting",
            text: String::new(),
            error: None,
            activity: None,
        }),
        child: Mutex::new(None),
        started: Instant::now(),
    });
    {
        let mut map = jobs().lock().unwrap();
        prune_finished(&mut map);
        if map.contains_key(&request_id) {
            if let Some(file) = &temp_config {
                let _ = std::fs::remove_file(file);
            }
            for file in &image_files {
                let _ = std::fs::remove_file(file);
            }
            return Err("Mã yêu cầu AI đã tồn tại.".to_owned());
        }
        map.insert(request_id, Arc::clone(&job));
    }
    thread::spawn(move || {
        run_job(
            job,
            provider,
            binary,
            args,
            prompt,
            sandbox,
            answer_file,
            env,
        );
        // Cấu hình tạm có thể chứa token: xóa ngay khi phiên kết thúc.
        if let Some(file) = temp_config {
            let _ = std::fs::remove_file(file);
        }
        for file in image_files {
            let _ = std::fs::remove_file(file);
        }
    });
    Ok(())
}

pub fn ai_cli_poll(request_id: String) -> Result<ChatPoll, String> {
    let job = jobs()
        .lock()
        .unwrap()
        .get(&request_id)
        .cloned()
        .ok_or_else(|| "Không tìm thấy yêu cầu AI.".to_owned())?;
    let state = job.state.lock().unwrap();
    Ok(ChatPoll {
        status: state.status,
        phase: state.phase,
        text: state.text.clone(),
        error: state.error.clone(),
        activity: state.activity.clone(),
        elapsed_ms: job.started.elapsed().as_millis() as u64,
    })
}

pub fn ai_cli_cancel(request_id: String) -> Result<(), String> {
    let job = jobs()
        .lock()
        .unwrap()
        .get(&request_id)
        .cloned()
        .ok_or_else(|| "Không tìm thấy yêu cầu AI.".to_owned())?;
    cancel_job(&job);
    Ok(())
}

fn cancel_job(job: &Job) {
    {
        let mut state = job.state.lock().unwrap();
        if state.status == "running" {
            state.status = "cancelled";
            state.phase = "finished";
        }
    }
    if let Some(child) = job.child.lock().unwrap().as_mut() {
        let _ = child.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_ids_are_restricted() {
        assert!(valid_request_id("abc-123"));
        for bad in ["", "a b", "../x", "a;b", &"x".repeat(65)] {
            assert!(!valid_request_id(bad), "{bad}");
        }
    }

    #[test]
    fn only_allowlisted_providers_and_models() {
        assert!(Provider::parse("claude").is_some());
        assert!(Provider::parse("rm").is_none());
        let sandbox = Path::new("/tmp/x");
        assert!(build_args(Provider::Claude, "sonnet", "", sandbox).is_ok());
        assert!(build_args(
            Provider::Claude,
            "--dangerously-skip-permissions",
            "",
            sandbox
        )
        .is_err());
        assert!(build_args(Provider::Codex, "gpt-6; rm", "", sandbox).is_err());
    }

    #[test]
    fn prompt_never_reaches_argv() {
        let args = build_args(Provider::Claude, "opus", "", Path::new("/tmp/x")).unwrap();
        assert!(args.iter().all(|arg| arg != "--prompt"));
        assert!(args.contains(&"--tools".to_owned()));
    }

    #[test]
    fn effort_is_allowlisted() {
        let sandbox = Path::new("/tmp/x");
        let claude = build_args(Provider::Claude, "sonnet", "high", sandbox).unwrap();
        assert!(claude.windows(2).any(|w| w == ["--effort", "high"]));
        assert!(is_log_line(
            "2026-12-28T16:28:36Z ERROR rmcp::transport::worker: worker quit"
        ));
        assert!(!is_log_line("Đang đọc tệp"));
        let codex = build_args(Provider::Codex, "", "low", sandbox).unwrap();
        assert!(codex.iter().any(|a| a == "model_reasoning_effort=\"low\""));
        assert!(build_args(Provider::Claude, "sonnet", "high; rm -rf", sandbox).is_err());
    }

    #[test]
    fn openai_models_are_validated() {
        assert!(valid_openai_model("gpt-5.2"));
        assert!(!valid_openai_model("gpt-5; rm"));
        assert!(!valid_openai_model("claude"));
    }

    #[test]
    fn extracts_openai_text() {
        let value = serde_json::json!({"output": [{"type": "message", "content": [{"type": "output_text", "text": "xin chào"}]}]});
        assert_eq!(extract_openai_text(&value), "xin chào");
    }

    #[test]
    fn web_search_opens_only_web_tools_and_hook_lines_are_dropped() {
        let sandbox = Path::new("/tmp/x");
        let mut claude = build_args(Provider::Claude, "sonnet", "", sandbox).unwrap();
        allow_web(Provider::Claude, &mut claude);
        let at = claude.iter().position(|a| a == "--tools").unwrap();
        assert_eq!(claude[at + 1], "WebSearch,WebFetch");
        let mut codex = build_args(Provider::Codex, "", "low", sandbox).unwrap();
        allow_web(Provider::Codex, &mut codex);
        assert_eq!(codex[0], "--search");
        assert_eq!(
            without_hook_lines("hook: Stop Completed\nXin chào"),
            "Xin chào"
        );
        assert_eq!(step_label(Provider::Codex, "hook: Stop Completed"), None);
        assert_eq!(
            step_label(Provider::Codex, "web search: https://x.vn").as_deref(),
            Some("Đang tìm trên web…")
        );
    }
}
