//! Kết nối Chat AI tới các CLI đã cài và đăng nhập sẵn trên máy: Claude Code, Codex, Gemini.
//!
//! Ranh giới an toàn:
//! - Chỉ chạy ba binary trong allowlist, không qua shell; tham số cố định, người dùng không chèn được cờ.
//! - Prompt đi qua stdin, không bao giờ nằm trong argv (không có option injection, không giới hạn độ dài argv).
//! - Chạy trong thư mục sandbox rỗng và tắt công cụ/ghi file nếu CLI hỗ trợ; không truyền EVERAI_API_KEY.
//! - Kết quả lấy bằng cách poll (không cần quyền sự kiện cho webview); stderr được redact trước khi hiển thị.

use crate::api::{run_anthropic, run_openai};
use crate::cli_accounts;
use crate::market::Access;
use lumina_common::boundaries::redact;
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
pub(crate) const RUN_TIMEOUT: Duration = Duration::from_secs(240);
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

pub(crate) struct Job {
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
pub fn search_dirs() -> Vec<PathBuf> {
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

pub fn is_executable(path: &Path) -> bool {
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
fn use_active(command: &mut Command, binary: &Path) {
    let provider = binary.file_stem().and_then(|name| name.to_str());
    let id = provider.map_or_else(String::new, cli_accounts::active);
    cli_accounts::apply(command, binary, &id);
}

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
    use_active(&mut command, binary);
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

fn image_extension(head: &str) -> Result<&'static str, String> {
    let ext = match head {
        "png" => "png",
        "jpeg" | "jpg" => "jpg",
        "webp" => "webp",
        "gif" => "gif",
        _ => return Err("Chỉ nhận ảnh png, jpeg, webp hoặc gif.".to_owned()),
    };
    Ok(ext)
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
    let ext = image_extension(head)?;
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
        Provider::Claude => claude_args(model, effort),
        Provider::Codex => codex_args(model, effort, sandbox),
        Provider::Gemini => gemini_args(model),
    }
}

fn claude_args(model: &str, effort: Option<&str>) -> Result<Vec<String>, String> {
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

fn codex_args(model: &str, effort: Option<&str>, sandbox: &Path) -> Result<Vec<String>, String> {
    let valid_slug = model.len() <= 40
        && model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    if !(model.is_empty() || model == "default" || (valid_slug && model.starts_with("gpt-"))) {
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

fn gemini_args(model: &str) -> Result<Vec<String>, String> {
    if !(model.is_empty() || model == "default") {
        return Err("Model Gemini chưa được hỗ trợ.".to_owned());
    }
    Ok(vec![
        "-p".to_owned(),
        "Trả lời yêu cầu nhận qua đầu vào chuẩn (stdin).".to_owned(),
    ])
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

fn child_exit_status(job: &Job) -> Option<bool> {
    let mut guard = job.child.lock().unwrap();
    match guard.as_mut() {
        Some(child) => match child.try_wait() {
            Ok(Some(status)) => Some(status.success()),
            Ok(None) => None,
            Err(_) => Some(false),
        },
        None => Some(false),
    }
}

fn wait_for_job(job: &Job) -> bool {
    loop {
        let finished = child_exit_status(job);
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
                job,
                "AI trả lời quá lâu nên đã dừng. Thử lại với yêu cầu ngắn hơn.".to_owned(),
            );
            break false;
        }
        thread::sleep(Duration::from_millis(60));
    }
}

fn utf8_prefix_len(bytes: &[u8]) -> usize {
    match std::str::from_utf8(bytes) {
        Ok(_) => bytes.len(),
        Err(error) => error.valid_up_to(),
    }
}

fn append_streamed_text(job: &Job, chunk: &str) {
    let mut state = job.state.lock().unwrap();
    state.text.push_str(chunk);
    if state.status == "running" {
        state.phase = "writing";
    }
}

fn read_final_answer(
    out_job: &Job,
    provider: Provider,
    answer_file: Option<&Path>,
    structured: &str,
) {
    if provider == Provider::Claude {
        if let Some(answer) = claude_result(structured) {
            out_job.state.lock().unwrap().text = answer;
        }
    }
    if let Some(file) = answer_file {
        let answer = std::fs::read_to_string(file).unwrap_or_default();
        let _ = std::fs::remove_file(file);
        out_job.state.lock().unwrap().text = if answer.trim().is_empty() {
            without_hook_lines(structured)
        } else {
            answer
        };
    }
}

/// One run of the CLI. `None` when it could not be started; the job then already carries the error.
struct Run {
    exit_ok: bool,
    stdout: String,
    stderr: Arc<Mutex<String>>,
}

fn run_once(
    job: &Arc<Job>,
    provider: Provider,
    binary: &Path,
    args: &[String],
    prompt: String,
    sandbox: &Path,
    answer_file: Option<&Path>,
) -> Option<Run> {
    let mut command = Command::new(binary);
    command
        .args(args)
        .current_dir(sandbox)
        .env_remove("EVERAI_API_KEY")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    use_active(&mut command, binary);
    if let Some(path) = child_path(binary) {
        command.env("PATH", path);
    }
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(_) => {
            set_error(
                job,
                format!(
                    "Không chạy được {}. Kiểm tra lại bản cài đặt.",
                    provider.label()
                ),
            );
            return None;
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

    let out_job = Arc::clone(job);
    let answer = answer_file.map(Path::to_path_buf);
    let out_thread = thread::spawn(move || {
        let Some(mut stdout) = stdout else {
            return String::new();
        };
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
                    let valid = utf8_prefix_len(&pending);
                    if valid == 0 {
                        continue;
                    }
                    let chunk = String::from_utf8_lossy(&pending[..valid]).into_owned();
                    pending.drain(..valid);
                    if provider == Provider::Claude || answer.is_some() {
                        structured.push_str(&chunk);
                    } else {
                        append_streamed_text(&out_job, &chunk);
                    }
                }
            }
        }
        read_final_answer(&out_job, provider, answer.as_deref(), &structured);
        structured
    });

    let err_job = Arc::clone(job);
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
    let exit_ok = wait_for_job(job);
    let _ = writer.join();
    let structured = out_thread.join().unwrap_or_default();
    let _ = err_thread.join();
    if let Some(mut child) = job.child.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    Some(Run {
        exit_ok,
        stdout: structured,
        stderr: err_buffer,
    })
}

/// Added to the prompt when another account takes over a turn that was cut off.
const RESUME: &str = "(Lượt trước bị ngắt vì tài khoản hết hạn mức. Làm tiếp yêu cầu dưới đây; kiểm tra việc nào đã làm thì không gửi, mua hay tạo lại.)\n\n";

/// Runs the turn, and runs it again on the next account while the one in use has no quota left.
fn run_job(
    job: Arc<Job>,
    provider: Provider,
    binary: PathBuf,
    args: Vec<String>,
    prompt: String,
    sandbox: PathBuf,
    answer_file: Option<PathBuf>,
) {
    let mut spare = cli_accounts::ids(provider.id()).map_or(0, |ids| ids.len() - 1);
    let mut input = prompt.clone();
    loop {
        let answer = answer_file.as_deref();
        let Some(run) = run_once(&job, provider, &binary, &args, input, &sandbox, answer) else {
            return;
        };
        let output = run.stdout + &run.stderr.lock().unwrap();
        let retry = !run.exit_ok && spare > 0 && is_running(&job) && out_of_quota(&output);
        if !retry || !switch_account(provider, &binary) {
            return finish_cli_job(&job, provider, run.exit_ok, &run.stderr);
        }
        spare -= 1;
        job.state.lock().unwrap().text.clear();
        input = format!("{RESUME}{prompt}");
    }
}

fn finish_cli_job(job: &Job, provider: Provider, exit_ok: bool, err_buffer: &Mutex<String>) {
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
    lumina_auth::secrets::get("OPENAI_API_KEY")
}

fn anthropic_key() -> Option<String> {
    lumina_auth::secrets::get("ANTHROPIC_API_KEY")
}

fn valid_anthropic_model(model: &str) -> bool {
    model.starts_with("claude-")
        && model.len() <= 80
        && model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
}

pub(crate) fn anthropic_http_error(code: u16) -> String {
    match code {
        401 | 403 => "Key Claude không hợp lệ hoặc không có quyền dùng model này.".to_owned(),
        404 => "Model không tồn tại với key này.".to_owned(),
        429 => "Claude báo hết hạn mức hoặc gọi quá nhanh.".to_owned(),
        529 => "Claude đang quá tải, thử lại sau.".to_owned(),
        _ => format!("Claude trả lỗi (HTTP {code})."),
    }
}

pub(crate) fn provider_keys(key: String, name: &str) -> Vec<String> {
    let mut keys = vec![key];
    for next in lumina_auth::secrets::get_all(name) {
        if !keys.contains(&next) {
            keys.push(next);
        }
    }
    keys
}

/// Adds one streamed piece to the reply. `false` once the job stopped running or the reply reached its limit.
pub(crate) fn stream_into(job: &Job, chunk: &str) -> bool {
    let mut state = job.state.lock().unwrap();
    if state.status != "running" || state.text.len() + chunk.len() > MAX_OUTPUT_BYTES {
        return false;
    }
    state.text.push_str(chunk);
    state.phase = "writing";
    true
}

pub(crate) fn is_running(job: &Job) -> bool {
    job.state.lock().unwrap().status == "running"
}

pub(crate) fn set_activity(job: &Job, activity: &str) {
    job.state.lock().unwrap().activity = Some(activity.to_owned());
}

pub(crate) fn job_text(job: &Job) -> String {
    job.state.lock().unwrap().text.clone()
}

pub(crate) fn finish_api_job(job: &Job, result: Result<String, String>) {
    let mut state = job.state.lock().unwrap();
    if state.status != "running" {
        return;
    }
    state.phase = "finished";
    match result {
        Ok(mut text) => {
            text.truncate(text.floor_char_boundary(MAX_OUTPUT_BYTES));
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
        .get(lumina_config::urls().anthropic_models.as_str())
        .query(&[("limit", "100")])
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

pub(crate) fn openai_http_error(code: u16) -> String {
    match code {
        401 | 403 => "OPENAI_API_KEY không hợp lệ hoặc không có quyền dùng model này.".to_owned(),
        404 => "Model không tồn tại với key này.".to_owned(),
        429 => "OpenAI báo hết hạn mức hoặc gọi quá nhanh.".to_owned(),
        _ => format!("OpenAI trả lỗi (HTTP {code})."),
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
        .get(lumina_config::urls().open_ai_models.as_str())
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
    account_of(provider, binary, &cli_accounts::active(provider.id()))
}

fn account_of(provider: Provider, binary: &Path, id: &str) -> Option<CliAccount> {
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
    cli_accounts::apply(&mut command, binary, id);
    if let Some(path) = child_path(binary) {
        command.env("PATH", path);
    }
    let Ok(child) = command.spawn() else {
        return None;
    };
    wait_for_login(provider, child)
}

fn wait_for_login(provider: Provider, mut child: std::process::Child) -> Option<CliAccount> {
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                return read_cli_account(provider, &mut child, status.success());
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

fn read_cli_account(
    provider: Provider,
    child: &mut std::process::Child,
    success: bool,
) -> Option<CliAccount> {
    let mut out = String::new();
    if let Some(mut stdout) = child.stdout.take() {
        let _ = stdout.read_to_string(&mut out);
    }
    if !success {
        return None;
    }
    if provider == Provider::Claude {
        return claude_account(&out);
    }
    if let Some(mut stderr) = child.stderr.take() {
        let _ = stderr.read_to_string(&mut out);
    }
    out.to_lowercase()
        .contains("logged in")
        .then(CliAccount::default)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountStatus {
    id: String,
    email: Option<String>,
    plan: Option<String>,
    logged_in: bool,
    active: bool,
}

fn signing_in(provider: &str) -> Result<(Provider, PathBuf), String> {
    let provider = match Provider::parse(provider) {
        Some(p @ (Provider::Claude | Provider::Codex)) => p,
        _ => return Err("Nhà cung cấp này không hỗ trợ đăng nhập trong app.".to_owned()),
    };
    let binary = find_binary(provider)
        .ok_or_else(|| format!("Chưa tìm thấy {} trên máy này.", provider.label()))?;
    Ok((provider, binary))
}

pub fn ai_cli_accounts(name: &str) -> Result<Vec<AccountStatus>, String> {
    let (provider, binary) = signing_in(name)?;
    let active = cli_accounts::active(name);
    let status = |id: String| {
        let account = account_of(provider, &binary, &id);
        AccountStatus {
            logged_in: account.is_some(),
            active: id == active,
            email: account.as_ref().and_then(|a| a.email.clone()),
            plan: account.and_then(|a| a.plan),
            id,
        }
    };
    Ok(cli_accounts::ids(name)?.into_iter().map(status).collect())
}

/// Signs one account out; an added account is also forgotten.
fn sign_out(name: &str, id: &str) -> Result<(), String> {
    let (provider, binary) = signing_in(name)?;
    if !cli_accounts::ids(name)?.iter().any(|known| known == id) {
        return Err("Không có tài khoản này.".to_owned());
    }
    let args: &[&str] = if provider == Provider::Claude {
        &["auth", "logout"]
    } else {
        &["logout"]
    };
    let mut command = Command::new(&binary);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    cli_accounts::apply(&mut command, &binary, id);
    if let Some(path) = child_path(&binary) {
        command.env("PATH", path);
    }
    let done = command.status().is_ok_and(|status| status.success());
    if !done && account_of(provider, &binary, id).is_some() {
        return Err(format!("Không đăng xuất được {}.", provider.label()));
    }
    cli_accounts::remove(name, id)
}

/// `add`, `select` or `logout` one account, then reports them all.
pub fn ai_cli_account(name: &str, action: &str, id: &str) -> Result<Vec<AccountStatus>, String> {
    match action {
        "add" => cli_accounts::add(name)?,
        "select" => cli_accounts::select(name, id)?,
        "logout" => sign_out(name, id)?,
        _ => return Err("Thao tác tài khoản không hợp lệ.".to_owned()),
    }
    ai_cli_accounts(name)
}

/// Moves to the next signed-in account. `false` when there is no other one.
fn switch_account(provider: Provider, binary: &Path) -> bool {
    let name = provider.id();
    let Ok(ids) = cli_accounts::ids(name) else {
        return false;
    };
    let current = cli_accounts::active(name);
    let start = ids.iter().position(|id| *id == current).unwrap_or(0);
    let others = ids.iter().cycle().skip(start + 1).take(ids.len() - 1);
    let next = others
        .into_iter()
        .find(|id| account_of(provider, binary, id).is_some());
    next.is_some_and(|id| cli_accounts::select(name, id).is_ok())
}

/// What Claude and Codex say when a plan has nothing left.
fn out_of_quota(output: &str) -> bool {
    let output = output.to_lowercase();
    ["usage limit", "hit your limit", "limit reached", "rate limit", "quota"]
        .iter()
        .any(|phrase| output.contains(phrase))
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
    use_active(&mut command, &binary);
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
        installed: lumina_auth::secrets::get(name).is_some(),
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
/// The caller must have checked that `google_account` is a connected account.
#[allow(clippy::too_many_arguments)]
pub fn ai_cli_start_backend(
    request_id: String,
    provider: String,
    model: String,
    effort: Option<String>,
    prompt: String,
    images: Option<Vec<String>>,
    web_search: Option<bool>,
    google_account: Option<String>,
) -> Result<(), String> {
    let prompt = prompt.trim().to_owned();
    let web = web_search == Some(true);
    let access = Access::new(web, google_account)?;
    validate_chat_request(&request_id, &provider, &prompt, web)?;
    match provider.as_str() {
        "anthropic" => start_anthropic(request_id, model, prompt, access),
        "openai" => start_openai(request_id, model, effort, prompt, access),
        _ => start_local_chat(request_id, provider, model, effort, prompt, images, access),
    }
}

fn validate_chat_request(
    request_id: &str,
    provider: &str,
    prompt: &str,
    web: bool,
) -> Result<(), String> {
    if !valid_request_id(request_id) {
        return Err("Mã yêu cầu AI không hợp lệ.".to_owned());
    }
    // Claude và Codex có sẵn tìm web; model khác cần ít nhất một MCP người dùng đã bật.
    if web && !matches!(provider, "claude" | "codex") && !crate::market::any_enabled() {
        return Err(
            "Tìm trên web cần ChatGPT (Codex), Claude Code, hoặc một MCP đã bật trong Cài đặt."
                .to_owned(),
        );
    }
    if prompt.is_empty() || prompt.chars().count() > MAX_PROMPT_CHARS {
        return Err("Nội dung gửi AI phải có từ 1 đến 20.000 ký tự.".to_owned());
    }
    Ok(())
}

fn register_chat_job(request_id: String, phase: &'static str) -> Result<Arc<Job>, String> {
    let job = Arc::new(Job {
        state: Mutex::new(JobState {
            status: "running",
            phase,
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
    Ok(job)
}

fn start_anthropic(
    request_id: String,
    model: String,
    prompt: String,
    access: Access,
) -> Result<(), String> {
    let key = anthropic_key()
        .ok_or_else(|| "Chưa có key Claude. Nhập key trong mục Kết nối AI.".to_owned())?;
    if !valid_anthropic_model(&model) {
        return Err("Model Claude không hợp lệ.".to_owned());
    }
    let job = register_chat_job(request_id, "thinking")?;
    runtime().spawn(run_anthropic(job, key, model, prompt, access));
    Ok(())
}

fn start_openai(
    request_id: String,
    model: String,
    effort: Option<String>,
    prompt: String,
    access: Access,
) -> Result<(), String> {
    let key = openai_key().ok_or_else(|| {
        "Chưa cấu hình OPENAI_API_KEY. Thêm biến môi trường rồi khởi động lại ứng dụng.".to_owned()
    })?;
    if !valid_openai_model(&model) {
        return Err("Model OpenAI không hợp lệ.".to_owned());
    }
    let effort = effort.filter(|e| parse_effort(e).map(|v| v.is_some()).unwrap_or(false));
    let job = register_chat_job(request_id, "thinking")?;
    runtime().spawn(run_openai(job, key, model, effort, prompt, access));
    Ok(())
}

struct ImageAttachments(Vec<PathBuf>);

impl Drop for ImageAttachments {
    fn drop(&mut self) {
        for file in &self.0 {
            let _ = std::fs::remove_file(file);
        }
    }
}

impl ImageAttachments {
    fn stage(
        provider: Provider,
        sandbox: &Path,
        request_id: &str,
        images: &[String],
    ) -> Result<Self, String> {
        let mut files = Self(Vec::new());
        if images.is_empty() {
            return Ok(files);
        }
        if provider != Provider::Codex {
            return Err(
                "Model này chưa nhận ảnh. Chọn ChatGPT (Codex) để đính kèm ảnh.".to_owned(),
            );
        }
        if images.len() > 4 {
            return Err("Chỉ đính kèm tối đa 4 ảnh.".to_owned());
        }
        for (index, data) in images.iter().enumerate() {
            files
                .0
                .push(write_attached_image(sandbox, request_id, index, data)?);
        }
        Ok(files)
    }

    fn add_args(&self, args: &mut Vec<String>) {
        let at = args
            .iter()
            .position(|arg| arg == "-C")
            .unwrap_or(args.len());
        args.splice(
            at..at,
            self.0
                .iter()
                .map(|path| format!("--image={}", path.display())),
        );
    }
}

/// Gemini đọc cấu hình MCP trong thư mục chạy, nên lượt có công cụ dùng thư mục riêng.
fn run_dir(provider: Provider, access: &Access) -> Result<PathBuf, String> {
    let sandbox = sandbox_dir()?;
    if provider == Provider::Gemini && !matches!(access, Access::Plain) {
        return crate::market::gemini_dir(&sandbox, access);
    }
    Ok(sandbox)
}

/// Web search and marketplace servers, or the Google server alone; never both.
fn add_tools(provider: Provider, access: &Access, args: &mut Vec<String>) -> Result<(), String> {
    // Cùng cổng với tìm web: app chỉ bật khi đoạn chat không chứa tin nhắn hay dữ liệu riêng.
    if matches!(access, Access::Market) {
        allow_web(provider, args);
    }
    crate::market::attach(provider.id(), access, args)
}

fn start_local_chat(
    request_id: String,
    provider: String,
    model: String,
    effort: Option<String>,
    prompt: String,
    images: Option<Vec<String>>,
    access: Access,
) -> Result<(), String> {
    let provider =
        Provider::parse(&provider).ok_or_else(|| "Nhà cung cấp AI chưa được hỗ trợ.".to_owned())?;
    let binary = find_binary(provider)
        .ok_or_else(|| format!("Chưa tìm thấy {} trên máy này.", provider.label()))?;
    let sandbox = run_dir(provider, &access)?;
    let mut args = build_args(provider, &model, effort.as_deref().unwrap_or(""), &sandbox)?;
    add_tools(provider, &access, &mut args)?;
    // Codex in cả log hook ra stdout nên lấy câu trả lời từ tệp riêng.
    let answer_file = (provider == Provider::Codex && valid_request_id(&request_id))
        .then(|| sandbox.join(format!("answer-{request_id}.txt")));
    if let Some(file) = &answer_file {
        let at = args.len().saturating_sub(1);
        args.splice(at..at, ["-o".to_owned(), file.display().to_string()]);
    }
    // Ảnh đính kèm (data URL) ghi thành tệp tạm trong thư mục chạy AI an toàn rồi truyền cho Codex bằng `--image`; xóa ngay khi phiên kết thúc.
    let files = ImageAttachments::stage(
        provider,
        &sandbox,
        &request_id,
        images.as_deref().unwrap_or_default(),
    )?;
    files.add_args(&mut args);
    let job = register_chat_job(request_id, "starting")?;
    thread::spawn(move || {
        run_job(job, provider, binary, args, prompt, sandbox, answer_file);
        drop(files);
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
    fn a_google_reply_gets_no_web_tools() {
        let access = Access::new(false, Some("a@x.com".to_owned())).unwrap();
        let sandbox = Path::new("/tmp/x");
        for provider in [Provider::Claude, Provider::Codex] {
            let mut args = build_args(provider, "", "", sandbox).unwrap();
            add_tools(provider, &access, &mut args).unwrap();
            let line = args.join(" ");
            assert!(line.contains("google") && !line.contains("WebSearch"));
            assert!(!args.contains(&"--search".to_owned()));
        }
        let both = ai_cli_start_backend(
            "both-1".into(),
            "claude".into(),
            "default".into(),
            None,
            "hi".into(),
            None,
            Some(true),
            Some("a@x.com".into()),
        );
        assert!(both.unwrap_err().contains("web"));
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
