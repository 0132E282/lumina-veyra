//! Telegram worker supervision. Worker sessions and bot tokens never leave this process.
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::Duration,
};
use tokio::sync::oneshot;

const SERVICE: &str = "lumina-veyra-telegram";
const MAX_LINE: usize = 2_000_000;
const WORKER_FILE: &str = "telegram-worker.cjs";
const ERR: &str = "Không thể sử dụng Telegram. Kiểm tra kết nối và thử lại.";
type Reply = oneshot::Sender<Result<Value, String>>;
struct Worker {
    attempt: String,
    child: Child,
    stdin: ChildStdin,
    pending: Arc<Mutex<HashMap<String, Reply>>>,
    alive: Arc<Mutex<bool>>,
    ready: Arc<Mutex<bool>>,
}
impl Drop for Worker {
    fn drop(&mut self) {
        if let Ok(mut alive) = self.alive.lock() {
            *alive = false;
        }
        if let Ok(mut pending) = self.pending.lock() {
            for (_, tx) in pending.drain() {
                let _ = tx.send(Err(ERR.into()));
            }
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
#[derive(Default)]
struct TelegramWorkers {
    workers: Mutex<HashMap<String, Worker>>,
    seq: AtomicU64,
}

use lumina_accounts::account_slot::hex_id as valid_slot;
fn vault(slot: &str) -> Result<::keyring::Entry, String> {
    if !valid_slot(slot) {
        return Err("Tài khoản Telegram không hợp lệ.".into());
    }
    ::keyring::Entry::new(SERVICE, slot).map_err(|_| "Không mở được kho khóa hệ điều hành.".into())
}
// Serialize credential reads, worker replacement and persistence with account removal.
fn lifecycle_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}
fn index_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}
fn index_entry() -> Result<::keyring::Entry, String> {
    ::keyring::Entry::new(SERVICE, "accounts").map_err(|_| ERR.into())
}
fn read_index() -> Result<Vec<Value>, String> {
    match index_entry()?.get_password() {
        Ok(raw) if raw.len() <= 65536 => serde_json::from_str(&raw).map_err(|_| ERR.into()),
        Err(::keyring::Error::NoEntry) => Ok(Vec::new()),
        _ => Err("Không mở được danh sách tài khoản Telegram.".into()),
    }
}
fn remember(slot: &str, kind: &str, profile: &Value) -> Result<(), String> {
    let _guard = index_lock().lock().map_err(|_| ERR.to_owned())?;
    let mut index = read_index()?;
    index.retain(|v| v["slot"] != slot);
    let name = profile["name"]
        .as_str()
        .unwrap_or("Telegram")
        .chars()
        .take(120)
        .collect::<String>();
    index.push(json!({"slot":slot,"kind":kind,"name":name}));
    let encoded = serde_json::to_string(&index).map_err(|_| ERR.to_owned())?;
    if encoded.len() > 65536 {
        return Err("Danh sách tài khoản Telegram quá lớn.".into());
    }
    index_entry()?
        .set_password(&encoded)
        .map_err(|_| "Không lưu được danh sách tài khoản Telegram.".into())
}
fn telegram_accounts() -> Result<Vec<Value>, String> {
    let _guard = index_lock().lock().map_err(|_| ERR.to_owned())?;
    read_index()
}
fn save_with_rollback(
    new_value: &str,
    mut read: impl FnMut() -> Result<Option<String>, String>,
    mut write: impl FnMut(&str) -> Result<(), String>,
    mut delete: impl FnMut() -> Result<(), String>,
    mut update_index: impl FnMut() -> Result<(), String>,
) -> Result<(), String> {
    let old = read()?;
    write(new_value)?;
    if let Err(error) = update_index() {
        let restored = match old {
            Some(ref previous) => write(previous),
            None => delete(),
        };
        if restored.is_err() {
            return Err(
                "Không khôi phục được phiên Telegram sau lỗi lưu. Kiểm tra kho khóa hệ điều hành."
                    .into(),
            );
        }
        return Err(error);
    }
    Ok(())
}
fn supported_node_version(output: &str) -> bool {
    let major = output
        .trim()
        .strip_prefix('v')
        .unwrap_or(output.trim())
        .split('.')
        .next()
        .unwrap_or("");
    major.parse::<u32>().is_ok_and(|version| version >= 20)
}
fn check_node() -> Result<(), String> {
    let output = Command::new(crate::zalo::find_node())
        .arg("--version")
        .output()
        .map_err(|_| {
            "Cần Node.js 20 trở lên trên PATH của ứng dụng để dùng Telegram.".to_owned()
        })?;
    if !output.status.success() || !supported_node_version(&String::from_utf8_lossy(&output.stdout))
    {
        return Err("Cần Node.js 20 trở lên trên PATH của ứng dụng để dùng Telegram.".into());
    }
    Ok(())
}
/// Development runs the bundle built by `pnpm build:telegram-worker`; a packaged app ships the bundled one as a desktop resource next to this binary.
fn packaged_worker_candidates(exe: &std::path::Path) -> Vec<std::path::PathBuf> {
    let Some(dir) = exe.parent() else {
        return Vec::new();
    };
    let mut paths = Vec::new();
    // macOS: Contents/MacOS/lumina -> Contents/Resources. Linux: <prefix>/bin -> <prefix>/lib/<product>.
    if let Some(parent) = dir.parent() {
        paths.push(parent.join("Resources").join(WORKER_FILE));
        paths.push(parent.join("lib").join("Veyra AI").join(WORKER_FILE));
    }
    // Windows: resources sit beside the executable.
    paths.push(dir.join(WORKER_FILE));
    paths
}
fn worker_path() -> Result<std::path::PathBuf, String> {
    let dev = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../workers/personal/telegram/dist/worker.cjs");
    if cfg!(debug_assertions) && dev.is_file() {
        return Ok(dev);
    }
    let exe = std::env::current_exe().map_err(|_| ERR.to_owned())?;
    packaged_worker_candidates(&exe)
        .into_iter()
        .find(|path| path.is_file())
        .ok_or_else(|| "Thiếu worker Telegram trong ứng dụng.".into())
}
fn safe_error(code: &str) -> String {
    const ERROR_MESSAGES: &[(&str, &str)] = &[
        (
            "INVALID_CREDENTIALS",
            "Thông tin kết nối Telegram không hợp lệ.",
        ),
        ("INVALID_TOKEN", "Thông tin kết nối Telegram không hợp lệ."),
        (
            "LOGIN_FAILED",
            "Không đăng nhập được Telegram. Kiểm tra thông tin và mã xác nhận.",
        ),
        (
            "UNKNOWN_THREAD",
            "Hội thoại chưa được tải cho tài khoản này.",
        ),
        ("INVALID_MESSAGE", "Nội dung tin nhắn không hợp lệ."),
        (
            "SEND_UNCONFIRMED",
            "Chưa xác nhận gửi. Kiểm tra Telegram trước khi thử lại.",
        ),
        (
            "NOT_SUPPORTED",
            "Telegram không hỗ trợ thao tác này cho loại tài khoản.",
        ),
    ];
    let key = code;
    ERROR_MESSAGES
        .iter()
        .find_map(|&(candidate, value)| (candidate == key).then_some(value))
        .unwrap_or(ERR)
        .into()
}
fn profile_and_session(profile: Value, kind: &str) -> Result<(Value, Option<String>), String> {
    if !profile["account"].as_str().is_some_and(|id| {
        !id.is_empty() && id.len() <= 32 && id.bytes().all(|b| b.is_ascii_digit())
    }) {
        return Err(ERR.into());
    }
    let session = if kind == "personal" {
        Some(
            profile["session"]
                .as_str()
                .filter(|s| !s.is_empty() && s.len() <= 8192)
                .ok_or(ERR)?
                .to_owned(),
        )
    } else {
        None
    };
    let account = profile["account"].as_str().ok_or(ERR)?.to_owned();
    let name: String = profile["name"]
        .as_str()
        .unwrap_or("Telegram")
        .chars()
        .take(120)
        .collect();
    Ok((json!({"account":account,"name":name}), session))
}
fn write_request(stdin: &mut ChildStdin, value: &Value) -> Result<(), String> {
    let encoded = serde_json::to_string(value).map_err(|_| ERR.to_owned())?;
    if encoded.len() > MAX_LINE {
        return Err(ERR.into());
    }
    writeln!(stdin, "{encoded}")
        .and_then(|_| stdin.flush())
        .map_err(|_| ERR.into())
}
fn attempt_allowed(actual: &str, expected: &str, ready: bool, require_ready: bool) -> bool {
    actual == expected && (!require_ready || ready)
}
fn same_attempt(current: Option<&str>, expected: &str) -> bool {
    current == Some(expected)
}
fn send_request(
    state: &TelegramWorkers,
    slot: &str,
    attempt: &str,
    mut command: Value,
    require_ready: bool,
) -> Result<(String, oneshot::Receiver<Result<Value, String>>), String> {
    if !valid_slot(slot) || !valid_slot(attempt) {
        return Err(ERR.into());
    }
    let id = state.seq.fetch_add(1, Ordering::Relaxed).to_string();
    command["id"] = json!(id);
    let (tx, rx) = oneshot::channel();
    let mut workers = state.workers.lock().map_err(|_| ERR.to_owned())?;
    let worker = workers
        .get_mut(slot)
        .ok_or("Tài khoản Telegram chưa kết nối.")?;
    let ready = *worker.ready.lock().map_err(|_| ERR.to_owned())?;
    if !attempt_allowed(&worker.attempt, attempt, ready, require_ready) {
        return Err("Phiên Telegram đã thay đổi hoặc chưa hoàn tất đăng nhập.".into());
    }
    worker
        .pending
        .lock()
        .map_err(|_| ERR.to_owned())?
        .insert(id.clone(), tx);
    if let Err(error) = write_request(&mut worker.stdin, &command) {
        if let Ok(mut pending) = worker.pending.lock() {
            pending.remove(&id);
        }
        return Err(error);
    }
    Ok((id, rx))
}
async fn request(
    state: &TelegramWorkers,
    slot: &str,
    attempt: &str,
    command: Value,
    require_ready: bool,
) -> Result<Value, String> {
    let (id, rx) = send_request(state, slot, attempt, command, require_ready)?;
    match tokio::time::timeout(Duration::from_secs(60), rx).await {
        Ok(result) => result.map_err(|_| ERR.to_owned())?,
        Err(_) => {
            if let Ok(workers) = state.workers.lock() {
                if let Some(worker) = workers.get(slot) {
                    if let Ok(mut pending) = worker.pending.lock() {
                        pending.remove(&id);
                    }
                }
            }
            Err("Telegram chưa phản hồi.".into())
        }
    }
}
fn emit(slot: &str, attempt: &str, value: Value) {
    lumina_common::events::publish(
        "telegram-worker",
        json!({"slot": slot, "attempt": attempt, "data": value}),
    );
}

fn login_credentials(
    slot: &str,
    kind: &str,
    api_id: Option<u32>,
    api_hash: Option<String>,
    phone: Option<String>,
    token: Option<String>,
    restore: bool,
) -> Result<Value, String> {
    Ok(if restore {
        let raw = vault(&slot)?
            .get_password()
            .map_err(|_| "Không tìm thấy phiên Telegram trong kho khóa.".to_owned())?;
        if raw.len() > 16384 {
            return Err(ERR.into());
        }
        serde_json::from_str::<Value>(&raw).map_err(|_| ERR.to_owned())?
    } else if kind == "personal" {
        let hash = api_hash.ok_or(ERR)?;
        let number = phone.ok_or(ERR)?;
        let id = api_id.ok_or(ERR)?;
        if id == 0
            || hash.len() != 32
            || !hash.bytes().all(|b| b.is_ascii_hexdigit())
            || number.len() > 32
            || !number.starts_with('+')
            || !number[1..].bytes().all(|b| b.is_ascii_digit())
        {
            return Err("Thông tin Telegram không hợp lệ.".into());
        }
        json!({"kind":"personal", "apiId":id,"apiHash":hash,"phone":number})
    } else {
        let secret = token.ok_or(ERR)?;
        if secret.len() > 256 || !secret.contains(':') || secret.chars().any(char::is_control) {
            return Err("Token bot không hợp lệ.".into());
        }
        json!({"kind":"bot","token":secret})
    })
}

fn handle_worker_reply(
    value: Value,
    pending: &Mutex<HashMap<String, Reply>>,
    slot: &str,
    attempt: &str,
) {
    if value["event"] == "auth_prompt" {
        if let Some(kind) = value["kind"]
            .as_str()
            .filter(|s| matches!(*s, "code" | "password"))
        {
            emit(slot, attempt, json!({"event":"auth_prompt","kind":kind}));
        }
        return;
    }
    let Some(id) = value["id"].as_str() else {
        return;
    };
    let result = if value["ok"] == true {
        Ok(value["value"].clone())
    } else {
        Err(safe_error(value["error"].as_str().unwrap_or("")))
    };
    if let Ok(mut waiting) = pending.lock() {
        if let Some(tx) = waiting.remove(id) {
            let _ = tx.send(result);
        }
    }
}

fn read_worker(
    stdout: std::process::ChildStdout,
    pending: Arc<Mutex<HashMap<String, Reply>>>,
    reader_alive: Arc<Mutex<bool>>,
    slot2: String,
    attempt2: String,
) {
    for line in BufReader::new(stdout).lines() {
        let Ok(line) = line else { break };
        if line.len() > MAX_LINE {
            break;
        }
        let Ok(active) = reader_alive.lock() else {
            break;
        };
        if !*active {
            break;
        }
        let Ok(value) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        handle_worker_reply(value, &pending, &slot2, &attempt2);
    }
    if let Ok(mut waiting) = pending.lock() {
        for (_, tx) in waiting.drain() {
            let _ = tx.send(Err(ERR.into()));
        }
    }
    if reader_alive.lock().is_ok_and(|active| *active) {
        emit(&slot2, &attempt2, json!({"event":"stopped"}));
    }
}

fn remove_failed_worker(state: &TelegramWorkers, slot: &str, attempt: &str) {
    if let Ok(mut workers) = state.workers.lock() {
        if same_attempt(
            workers.get(slot).map(|worker| worker.attempt.as_str()),
            attempt,
        ) {
            workers.remove(slot);
        }
    }
}

async fn finish_connection(
    rx: oneshot::Receiver<Result<Value, String>>,
    alive: Arc<Mutex<bool>>,
    ready: Arc<Mutex<bool>>,
    slot3: String,
    attempt3: String,
    kind: String,
    credentials: Value,
) {
    let result = tokio::time::timeout(Duration::from_secs(300), rx)
        .await
        .map_err(|_| "Đăng nhập Telegram hết thời gian chờ.".to_owned())
        .and_then(|r| r.map_err(|_| ERR.to_owned()))
        .and_then(|r| r);
    let Ok(_lifecycle) = lifecycle_lock().lock() else {
        return;
    };
    let Ok(active) = alive.lock() else { return };
    if !*active {
        return;
    }
    match result {
        Ok(raw) => {
            finish_login(raw, &slot3, &attempt3, &kind, credentials, &ready);
        }
        Err(error) => emit(&slot3, &attempt3, json!({"event":"error","message":error})),
    }
}

fn finish_login(
    raw: Value,
    slot3: &str,
    attempt3: &str,
    kind: &str,
    credentials: Value,
    ready: &Mutex<bool>,
) {
    let (profile, session) = match profile_and_session(raw, &kind) {
        Ok(value) => value,
        Err(error) => {
            emit(&slot3, &attempt3, json!({"event":"error","message":error}));
            return;
        }
    };
    let mut saved = credentials;
    if let Some(session) = session {
        saved["session"] = json!(session);
    }
    let stored = vault(&slot3).and_then(|entry| {
        save_with_rollback(
            &saved.to_string(),
            || match entry.get_password() {
                Ok(value) => Ok(Some(value)),
                Err(::keyring::Error::NoEntry) => Ok(None),
                Err(_) => Err("Không đọc được phiên Telegram trong kho khóa.".into()),
            },
            |value| {
                entry
                    .set_password(value)
                    .map_err(|_| "Không lưu được phiên Telegram vào kho khóa.".into())
            },
            || match entry.delete_credential() {
                Ok(()) | Err(::keyring::Error::NoEntry) => Ok(()),
                Err(_) => Err("Không xóa được phiên Telegram.".into()),
            },
            || remember(&slot3, &kind, &profile),
        )
    });
    if let Err(error) = stored {
        emit(&slot3, &attempt3, json!({"event":"error","message":error}));
        return;
    }
    if let Ok(mut state) = ready.lock() {
        *state = true;
    } else {
        emit(&slot3, &attempt3, json!({"event":"error","message":ERR}));
        return;
    }
    emit(
        &slot3,
        &attempt3,
        json!({"event":"connected","profile":profile}),
    );
}

fn connect_command(kind: &str, credentials: &Value) -> Value {
    if kind == "personal" {
        json!({"op":"connect_personal","apiId":credentials["apiId"],"apiHash":credentials["apiHash"],"phone":credentials["phone"],"session":credentials.get("session").cloned().unwrap_or(json!(""))})
    } else {
        json!({"op":"connect_bot","token":credentials["token"]})
    }
}

fn telegram_open(
    state: &TelegramWorkers,
    slot: String,
    attempt: String,
    kind: String,
    api_id: Option<u32>,
    api_hash: Option<String>,
    phone: Option<String>,
    token: Option<String>,
    restore: bool,
) -> Result<(), String> {
    if !valid_slot(&slot) || !valid_slot(&attempt) || !matches!(kind.as_str(), "personal" | "bot") {
        return Err(ERR.into());
    }
    let lifecycle = lifecycle_lock().lock().map_err(|_| ERR.to_owned())?;
    let credentials = login_credentials(&slot, &kind, api_id, api_hash, phone, token, restore)?;
    if credentials["kind"] != kind {
        return Err(ERR.into());
    }
    let path = worker_path()?;
    check_node()?;
    let mut child = Command::new(crate::zalo::find_node())
        .arg(path)
        .env("LUMINA_WORKER_CONFIG", lumina_config::worker_config())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Không tìm thấy Node.js để chạy Telegram.".to_owned())?;
    let stdin = child.stdin.take().ok_or(ERR)?;
    let stdout = child.stdout.take().ok_or(ERR)?;
    let pending: Arc<Mutex<HashMap<String, Reply>>> = Arc::new(Mutex::new(HashMap::new()));
    let alive = Arc::new(Mutex::new(true));
    let ready = Arc::new(Mutex::new(false));
    {
        let mut workers = state.workers.lock().map_err(|_| ERR.to_owned())?;
        if workers.contains_key(&slot) {
            let _ = child.kill();
            return Err("Tài khoản Telegram đang kết nối.".into());
        }
        workers.insert(
            slot.clone(),
            Worker {
                attempt: attempt.clone(),
                child,
                stdin,
                pending: pending.clone(),
                alive: alive.clone(),
                ready: ready.clone(),
            },
        );
    }
    let reader_slot = slot.clone();
    let reader_attempt = attempt.clone();
    let reader_alive = alive.clone();
    std::thread::spawn(move || {
        read_worker(stdout, pending, reader_alive, reader_slot, reader_attempt)
    });
    let command = connect_command(&kind, &credentials);
    let (_id, rx) = match send_request(state, &slot, &attempt, command, false) {
        Ok(value) => value,
        Err(error) => {
            remove_failed_worker(state, &slot, &attempt);
            return Err(error);
        }
    };
    drop(lifecycle);
    tokio::spawn(finish_connection(
        rx,
        alive,
        ready,
        slot,
        attempt,
        kind,
        credentials,
    ));
    Ok(())
}
async fn telegram_auth_input(
    state: &TelegramWorkers,
    slot: String,
    attempt: String,
    kind: String,
    value: String,
) -> Result<(), String> {
    if !matches!(kind.as_str(), "code" | "password") || value.is_empty() || value.len() > 512 {
        return Err(ERR.into());
    }
    request(
        state,
        &slot,
        &attempt,
        json!({"op":"auth_input","kind":kind,"value":value}),
        false,
    )
    .await
    .map(|_| ())
}
async fn telegram_request(
    state: &TelegramWorkers,
    slot: String,
    attempt: String,
    op: String,
    thread_id: Option<String>,
    text: Option<String>,
) -> Result<Value, String> {
    if !matches!(op.as_str(), "dialogs" | "messages" | "updates" | "send") {
        return Err(ERR.into());
    }
    if thread_id
        .as_ref()
        .is_some_and(|s| s.len() > 128 || !s.bytes().all(|b| b.is_ascii_digit() || b == b'-'))
        || text.as_ref().is_some_and(|s| s.len() > 16384)
    {
        return Err(ERR.into());
    }
    let sending = op == "send";
    let result = request(
        state,
        &slot,
        &attempt,
        json!({"op":op,"threadId":thread_id,"text":text}),
        true,
    )
    .await;
    if sending {
        result.map_err(|_| "Chưa xác nhận gửi. Kiểm tra Telegram trước khi thử lại.".into())
    } else {
        result
    }
}
fn close_worker(state: &TelegramWorkers, slot: &str, attempt: Option<&str>) -> Result<(), String> {
    if !valid_slot(slot) {
        return Err(ERR.into());
    }
    let mut workers = state.workers.lock().map_err(|_| ERR.to_owned())?;
    if attempt.is_some_and(|expected| {
        workers
            .get(slot)
            .is_some_and(|worker| worker.attempt != expected)
    }) {
        return Ok(());
    }
    workers.remove(slot);
    Ok(())
}
fn telegram_close(
    state: &TelegramWorkers,
    slot: String,
    attempt: Option<String>,
) -> Result<(), String> {
    let _lifecycle = lifecycle_lock().lock().map_err(|_| ERR.to_owned())?;
    close_worker(state, &slot, attempt.as_deref())
}

fn telegram_forget(state: &TelegramWorkers, slot: String) -> Result<(), String> {
    let _lifecycle = lifecycle_lock().lock().map_err(|_| ERR.to_owned())?;
    close_worker(state, &slot, None)?;
    let _guard = index_lock().lock().map_err(|_| ERR.to_owned())?;
    let entry = vault(&slot)?;
    match entry.delete_credential() {
        Ok(()) | Err(::keyring::Error::NoEntry) => {}
        Err(_) => return Err("Không xóa được phiên Telegram.".into()),
    }
    match entry.get_password() {
        Err(::keyring::Error::NoEntry) => {}
        _ => return Err("Không xác nhận được việc xóa phiên Telegram.".into()),
    }
    let mut index = read_index()?;
    index.retain(|v| v["slot"] != slot);
    index_entry()?
        .set_password(&serde_json::to_string(&index).map_err(|_| ERR.to_owned())?)
        .map_err(|_| ERR.into())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenArgs {
    slot: String,
    attempt: String,
    kind: String,
    api_id: Option<u32>,
    api_hash: Option<String>,
    phone: Option<String>,
    token: Option<String>,
    restore: bool,
}
#[derive(Deserialize)]
struct AuthArgs {
    slot: String,
    attempt: String,
    kind: String,
    value: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RequestArgs {
    slot: String,
    attempt: String,
    op: String,
    thread_id: Option<String>,
    text: Option<String>,
}
#[derive(Deserialize)]
struct CloseArgs {
    slot: String,
    attempt: Option<String>,
}
#[derive(Deserialize)]
struct SlotArgs {
    slot: String,
}
fn args<T: DeserializeOwned>(input: Value) -> Result<T, String> {
    serde_json::from_value(input).map_err(|_| ERR.to_owned())
}
fn reply<T: Serialize>(value: T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|_| ERR.to_owned())
}
async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|_| ERR.to_owned())?
}
fn workers() -> &'static TelegramWorkers {
    static WORKERS: OnceLock<TelegramWorkers> = OnceLock::new();
    WORKERS.get_or_init(TelegramWorkers::default)
}

/// Same command names and argument names the desktop app's native commands had.
pub async fn dispatch(command: &str, input: Value) -> Result<Value, String> {
    let handle = lumina_protocol::service_handler(ROUTES, command)
        .ok_or_else(|| "Command chưa được CLI runtime hỗ trợ.".to_owned())?;
    handle(input).await
}

const ROUTES: lumina_protocol::ServiceRoutes<Value> = &[
    ("telegram_open", |args| Box::pin(handle_telegram_open(args))),
    ("telegram_auth_input", |args| {
        Box::pin(handle_telegram_auth_input(args))
    }),
    ("telegram_request", |args| {
        Box::pin(handle_telegram_request(args))
    }),
    ("telegram_close", |args| {
        Box::pin(handle_telegram_close(args))
    }),
    ("telegram_accounts", |args| {
        Box::pin(handle_telegram_accounts(args))
    }),
    ("telegram_forget", |args| {
        Box::pin(handle_telegram_forget(args))
    }),
];

async fn handle_telegram_open(input: Value) -> Result<Value, String> {
    let a: OpenArgs = args(input)?;
    blocking(move || {
        telegram_open(
            workers(),
            a.slot,
            a.attempt,
            a.kind,
            a.api_id,
            a.api_hash,
            a.phone,
            a.token,
            a.restore,
        )
    })
    .await
    .and_then(reply)
}

async fn handle_telegram_auth_input(input: Value) -> Result<Value, String> {
    let a: AuthArgs = args(input)?;
    reply(telegram_auth_input(workers(), a.slot, a.attempt, a.kind, a.value).await?)
}

async fn handle_telegram_request(input: Value) -> Result<Value, String> {
    let a: RequestArgs = args(input)?;
    telegram_request(workers(), a.slot, a.attempt, a.op, a.thread_id, a.text).await
}

async fn handle_telegram_close(input: Value) -> Result<Value, String> {
    let a: CloseArgs = args(input)?;
    blocking(move || telegram_close(workers(), a.slot, a.attempt))
        .await
        .and_then(reply)
}

async fn handle_telegram_accounts(_input: Value) -> Result<Value, String> {
    blocking(telegram_accounts).await.and_then(reply)
}

async fn handle_telegram_forget(input: Value) -> Result<Value, String> {
    let a: SlotArgs = args(input)?;
    blocking(move || telegram_forget(workers(), a.slot))
        .await
        .and_then(reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn session_is_never_part_of_public_profile() {
        let (profile, secret) = profile_and_session(
            json!({"account":"123","name":"Test","session":"private-session"}),
            "personal",
        )
        .unwrap();
        assert_eq!(secret.as_deref(), Some("private-session"));
        assert!(profile.get("session").is_none());
        assert!(profile_and_session(json!({"account":"123","session":""}), "personal").is_err());
        assert!(
            profile_and_session(json!({"account":"../bad","session":"x"}), "personal").is_err()
        );
        let (bot, secret) =
            profile_and_session(json!({"account":"7","session":"unexpected"}), "bot").unwrap();
        assert!(bot.get("session").is_none() && secret.is_none());
    }
    #[test]
    fn index_failure_restores_old_secret_or_removes_new_secret() {
        use std::cell::RefCell;
        for initial in [None, Some("old".to_string())] {
            let secret = RefCell::new(initial.clone());
            let result = save_with_rollback(
                "new",
                || Ok(secret.borrow().clone()),
                |s| {
                    *secret.borrow_mut() = Some(s.into());
                    Ok(())
                },
                || {
                    *secret.borrow_mut() = None;
                    Ok(())
                },
                || Err("index full".into()),
            );
            assert_eq!(result.unwrap_err(), "index full");
            assert_eq!(*secret.borrow(), initial);
        }
    }
    #[test]
    fn secret_write_failure_does_not_touch_index() {
        let mut indexed = false;
        let result = save_with_rollback(
            "new",
            || Ok(Some("old".into())),
            |_| Err("vault failure".into()),
            || Ok(()),
            || {
                indexed = true;
                Ok(())
            },
        );
        assert_eq!(result.unwrap_err(), "vault failure");
        assert!(!indexed);
    }
    #[test]
    fn restore_and_forget_are_serialized_before_persist() {
        use std::sync::{mpsc, Arc};
        // A restore reads an existing secret while holding the same lifecycle lock used by open.
        let secret = Arc::new(Mutex::new(Some("old-session".to_owned())));
        let active = Arc::new(Mutex::new(false));
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let restoring_secret = secret.clone();
        let restoring_active = active.clone();
        let restore = std::thread::spawn(move || {
            let _guard = lifecycle_lock().lock().unwrap();
            assert!(restoring_secret.lock().unwrap().is_some());
            entered_tx.send(()).unwrap();
            release_rx.recv().unwrap();
            *restoring_active.lock().unwrap() = true;
        });
        entered_rx.recv().unwrap();
        let forgotten_secret = secret.clone();
        let forgotten_active = active.clone();
        let forget = std::thread::spawn(move || {
            let _guard = lifecycle_lock().lock().unwrap();
            *forgotten_active.lock().unwrap() = false;
            *forgotten_secret.lock().unwrap() = None;
        });
        release_tx.send(()).unwrap();
        restore.join().unwrap();
        forget.join().unwrap();
        // Completion of the old login checks the alive flag under the lock before writing.
        {
            let _guard = lifecycle_lock().lock().unwrap();
            if *active.lock().unwrap() {
                *secret.lock().unwrap() = Some("resurrected".into());
            }
        }
        assert!(secret.lock().unwrap().is_none());
        // A restore that starts after forget cannot read credentials.
        let _guard = lifecycle_lock().lock().unwrap();
        assert!(secret.lock().unwrap().is_none());
    }
    #[test]
    fn old_attempt_cleanup_does_not_remove_replacement() {
        let mut workers = HashMap::from([("slot".to_string(), "A".to_string())]);
        workers.insert("slot".into(), "B".into());
        if same_attempt(workers.get("slot").map(String::as_str), "A") {
            workers.remove("slot");
        }
        assert_eq!(workers.get("slot").map(String::as_str), Some("B"));
        if same_attempt(workers.get("slot").map(String::as_str), "B") {
            workers.remove("slot");
        }
        assert!(!workers.contains_key("slot"));
    }
    #[test]
    fn packaged_worker_is_looked_up_next_to_the_app() {
        let paths =
            packaged_worker_candidates(std::path::Path::new("/A.app/Contents/MacOS/lumina"));
        assert!(paths.contains(&"/A.app/Contents/Resources/telegram-worker.cjs".into()));
        assert!(paths.contains(&"/A.app/Contents/MacOS/telegram-worker.cjs".into()));
    }
    #[test]
    fn slots_and_errors_are_bounded() {
        assert!(valid_slot("0123456789abcdef0123456789abcdef"));
        assert!(!valid_slot("../../bad"));
        assert!(!safe_error("token:private").contains("private"));
        assert!(attempt_allowed("A", "A", true, true));
        assert!(!attempt_allowed("B", "A", true, true));
        assert!(!attempt_allowed("A", "A", false, true));
        assert!(attempt_allowed("A", "A", false, false));
        assert!(supported_node_version("v20.1.0\n"));
        assert!(!supported_node_version("v18.20.0"));
        assert!(!supported_node_version("broken"));
    }
}
