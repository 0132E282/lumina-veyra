//! A single explicit Facebook post attempt; ambiguous outcomes are never retried automatically.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{mpsc, Mutex, OnceLock},
    time::Duration,
};

struct Pending {
    path: PathBuf,
    nonce: String,
}
static PENDING: OnceLock<Mutex<HashMap<String, Pending>>> = OnceLock::new();
fn pending() -> &'static Mutex<HashMap<String, Pending>> {
    PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn start(slot: &str, owner: &str, text: &str, page_name: Option<&str>) -> Result<(), String> {
    // Đăng bằng danh tính Trang: phải nêu đúng tên Trang để trang soạn bài đối chiếu.
    let page_name = page_name.map(str::trim);
    if page_name.is_some_and(|name| {
        name.is_empty() || name.chars().count() > 100 || name.chars().any(char::is_control)
    }) {
        return Err("Tên Trang không hợp lệ.".into());
    }
    if text.trim().is_empty()
        || text.encode_utf16().count() > lumina_config::publishing_limits().facebook_post_utf16
    {
        return Err("Hãy nhập nội dung bài viết hợp lệ.".into());
    }
    if owner.is_empty() || owner.len() > 30 || !owner.bytes().all(|b| b.is_ascii_digit()) {
        return Err("Chưa xác minh được tài khoản Facebook.".into());
    }
    let mut active = pending()
        .lock()
        .map_err(|_| "Không kiểm tra được trạng thái đăng.")?;
    if active.contains_key(slot) {
        return Err("Tài khoản này đang có lượt đăng chưa hoàn tất.".into());
    }
    let dir = lumina_common::host::app_data_dir()?.join("personal-post-attempts");
    let path = create_attempt(&dir, slot, owner, text)?;
    let mut bytes = [0u8; 16];
    if getrandom::fill(&mut bytes).is_err() {
        let _ = fs::remove_file(path);
        return Err("Không tạo được mã lượt đăng.".into());
    }
    let nonce: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    active.insert(
        slot.to_owned(),
        Pending {
            path,
            nonce: nonce.clone(),
        },
    );
    drop(active);
    let expires = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64 + 55_000)
        .unwrap_or(0);
    // A failed pipe write may still have delivered the request; keep it pending until timeout.
    let _ = lumina_tools::web_profile::publish_facebook(
        "messenger",
        slot,
        owner,
        text,
        &nonce,
        expires,
        page_name,
    );
    let slot = slot.to_owned();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(80));
        report(
            &slot,
            &json!({ "state": "unknown", "nonce": nonce }).to_string(),
        );
    });
    Ok(())
}

fn worker_paths() -> Result<(PathBuf, PathBuf), String> {
    if cfg!(debug_assertions) {
        let dev = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../workers/personal/facebook");
        let worker = dev.join("worker.cjs");
        let core = dev.join("node_modules/playwright-core");
        if worker.is_file() && core.is_dir() {
            return Ok((worker, core));
        }
    }
    let exe = std::env::current_exe().map_err(|_| "Không tìm được Playwright trong ứng dụng.")?;
    lumina_common::host::resource_dirs(&exe)
        .into_iter()
        .map(|root| {
            (
                root.join("facebook-post-worker/worker.cjs"),
                root.join("playwright-core"),
            )
        })
        .find(|(worker, core)| worker.is_file() && core.is_dir())
        .ok_or_else(|| "Không tìm được Playwright trong ứng dụng.".into())
}

fn profile_dir(slot: &str) -> Result<PathBuf, String> {
    if !lumina_accounts::account_slot::legacy_or_lowercase_id(slot) {
        return Err("Mã tài khoản không hợp lệ.".into());
    }
    let dir = lumina_common::host::app_local_data_dir()?
        .join("personal-post-playwright")
        .join(slot);
    fs::create_dir_all(&dir).map_err(|_| "Không tạo được hồ sơ Playwright.")?;
    let meta = fs::symlink_metadata(&dir).map_err(|_| "Không kiểm tra được hồ sơ Playwright.")?;
    if !meta.is_dir() || meta.file_type().is_symlink() {
        return Err("Hồ sơ Playwright không an toàn.".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))
            .map_err(|_| "Không bảo vệ được hồ sơ Playwright.")?;
    }
    Ok(dir)
}

enum SpawnFailure {
    Unstarted,
    Ambiguous,
}
fn spawn_worker(worker: &Path, input: &Value) -> Result<std::process::Child, SpawnFailure> {
    let mut child = Command::new("node")
        .arg(worker)
        .env("LUMINA_WORKER_CONFIG", lumina_config::worker_config())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| SpawnFailure::Unstarted)?;
    let sent = child
        .stdin
        .take()
        .is_some_and(|mut stdin| writeln!(stdin, "{input}").is_ok());
    // A broken pipe can race with the worker reading the full command. Do not retry it blindly.
    if !sent {
        let _ = child.kill();
        let _ = child.wait();
        return Err(SpawnFailure::Ambiguous);
    }
    Ok(child)
}

pub fn login(slot: &str) -> Result<(), String> {
    if pending()
        .lock()
        .map_err(|_| "Không đọc được trạng thái đăng.")?
        .contains_key(slot)
    {
        return Err("Tài khoản này đang có lượt đăng chưa hoàn tất.".into());
    }
    let (worker, core) = worker_paths()?;
    let profile = profile_dir(slot)?;
    let mut child = spawn_worker(
        &worker,
        &json!({ "action": "login", "profile": profile, "core": core }),
    )
    .map_err(|_| "Không mở được Playwright. Cần Node.js và Google Chrome trên máy.")?;
    let output = child
        .stdout
        .take()
        .ok_or("Không kết nối được Playwright.")?;
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let mut line = String::new();
        let _ = BufReader::new(output).read_line(&mut line);
        let _ = sender.send(line);
    });
    let ready = receiver
        .recv_timeout(Duration::from_secs(45))
        .ok()
        .and_then(|line| serde_json::from_str::<Value>(&line).ok())
        .is_some_and(|value| value["state"] == "ready");
    if !ready {
        let _ = child.kill();
        let _ = child.wait();
        return Err("Không mở được phiên Playwright. Hãy kiểm tra Node.js, Google Chrome, kết nối mạng hoặc đóng cửa sổ đăng nhập đang mở.".into());
    }
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(test)]
fn read_worker_state(child: &mut std::process::Child) -> &'static str {
    let Some(output) = child.stdout.take() else {
        return "unknown";
    };
    let mut line = String::new();
    if BufReader::new(output).read_line(&mut line).is_err() {
        return "unknown";
    }
    match serde_json::from_str::<Value>(&line)
        .ok()
        .as_ref()
        .and_then(|v| v["state"].as_str())
    {
        Some("failed") => "failed",
        _ => "unknown",
    }
}

#[cfg(test)]
fn spawn_failure_state(error: SpawnFailure) -> &'static str {
    match error {
        SpawnFailure::Unstarted => "failed",
        SpawnFailure::Ambiguous => "unknown",
    }
}

#[cfg(test)]
fn run_post(worker: &Path, input: &Value) -> &'static str {
    let mut child = match spawn_worker(worker, input) {
        Ok(child) => child,
        Err(error) => return spawn_failure_state(error),
    };
    let start = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => {
                return read_worker_state(&mut child);
            }
            Ok(None) if start.elapsed() < Duration::from_secs(80) => {
                std::thread::sleep(Duration::from_millis(100))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return "unknown";
            }
        }
    }
}

fn attempt_path(dir: &Path, slot: &str, owner: &str, text: &str) -> PathBuf {
    let digest = Sha256::digest(format!("{slot}\0{owner}\0{text}").as_bytes());
    let name: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    dir.join(name)
}

fn clear_attempt(dir: &Path, slot: &str, owner: &str, text: &str) -> Result<(), String> {
    let path = attempt_path(dir, slot, owner, text);
    let metadata =
        fs::symlink_metadata(&path).map_err(|_| "Không tìm thấy lượt đăng chưa rõ kết quả.")?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > 300_000 {
        return Err("Dữ liệu lượt đăng không hợp lệ.".into());
    }
    let data = fs::read(&path).map_err(|_| "Không đọc được lượt đăng.")?;
    let value: Value =
        serde_json::from_slice(&data).map_err(|_| "Dữ liệu lượt đăng không hợp lệ.")?;
    if value["state"] != "unknown"
        || value["slot"] != slot
        || value["owner"] != owner
        || value["text"] != text
    {
        return Err("Lượt đăng không khớp tài khoản hoặc nội dung.".into());
    }
    fs::remove_file(path).map_err(|_| "Không xóa được dấu lượt đăng.".to_owned())
}

pub fn acknowledge(slot: &str, owner: &str, text: &str) -> Result<(), String> {
    let active = pending()
        .lock()
        .map_err(|_| "Không đọc được trạng thái đăng.")?;
    if active.contains_key(slot) {
        return Err("Lượt đăng vẫn đang xử lý.".into());
    }
    let dir = lumina_common::host::app_data_dir()?.join("personal-post-attempts");
    clear_attempt(&dir, slot, owner, text)
}

fn create_attempt(
    dir: &std::path::Path,
    slot: &str,
    owner: &str,
    text: &str,
) -> Result<PathBuf, String> {
    fs::create_dir_all(dir).map_err(|_| "Không lưu được trạng thái đăng.")?;
    let metadata =
        fs::symlink_metadata(&dir).map_err(|_| "Không kiểm tra được thư mục đăng bài.")?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("Thư mục đăng bài không an toàn.".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))
            .map_err(|_| "Không bảo vệ được thư mục đăng bài.")?;
    }
    let path = attempt_path(dir, slot, owner, text);
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::AlreadyExists {
            "Bài này đã được gửi hoặc chưa rõ kết quả. Hãy kiểm tra Facebook trước khi đăng lại."
        } else {
            "Không lưu được trạng thái đăng."
        }
    })?;
    let snapshot =
        json!({ "state": "unknown", "slot": slot, "owner": owner, "text": text }).to_string();
    if file
        .write_all(snapshot.as_bytes())
        .and_then(|_| file.sync_all())
        .is_err()
    {
        let _ = fs::remove_file(&path);
        return Err("Không lưu được trạng thái đăng.".into());
    }
    Ok(path)
}

fn take_matching(all: &mut HashMap<String, Pending>, slot: &str, nonce: &str) -> Option<Pending> {
    if all.get(slot).is_some_and(|attempt| attempt.nonce == nonce) {
        all.remove(slot)
    } else {
        None
    }
}

fn failure_message(reason: Option<&str>) -> &'static str {
    const FAILURE_MESSAGES: &[(&str, &str)] = &[
        ("page", "Không vào được trang soạn bài hợp lệ hoặc lượt đăng đã hết hạn. Hãy kiểm tra phiên Facebook."),
        ("page_mismatch", "Phiên Facebook không dùng đúng Trang đã nhập. Hãy chuyển sang Trang đó trên Facebook và kiểm tra lại tên Trang."),
        ("identity", "Không xác minh được danh tính phiên Facebook. Hãy kiểm tra tài khoản đã kết nối."),
        ("editor", "Không xác định được ô soạn bài Facebook. Hãy kiểm tra giao diện Facebook."),
        ("author", "Không xác minh được tác giả hiển thị trong cửa sổ soạn bài."),
        ("author_mismatch", "Tác giả trong cửa sổ soạn bài không khớp tài khoản đã chọn. Hãy chọn đúng danh tính trên Facebook."),
        ("editor_not_empty", "Ô soạn bài không trống; ứng dụng đã dừng để tránh thay nội dung hiện có."),
        ("insert", "Không điền được chữ vào ô soạn bài."),
        ("content", "Chữ trong ô soạn bài không khớp nội dung cần đăng nên đã dừng."),
        ("button", "Không xác định được nút đăng khả dụng trong cửa sổ soạn bài."),
    ];
    let key = reason.unwrap_or_default();
    FAILURE_MESSAGES.iter().find_map(|&(candidate, value)| (candidate == key).then_some(value)).unwrap_or("Không thể xác minh tài khoản hoặc nội dung trên Facebook. Hãy kiểm tra phiên Lumina và thử lại.")
}

fn post_outcome_message(state: &str, reason: Option<&str>) -> &'static str {
    if state == "failed" {
        return failure_message(reason);
    }
    if state == "published" {
        return "Facebook đã nhận bài đăng.";
    }
    const REASONS: &[(&str, &str)] = &[
        (
            "clicked",
            "Đã bấm Đăng nhưng chưa đọc được kết quả. Hãy kiểm tra Facebook trước khi thử lại.",
        ),
        (
            "reloaded",
            "Đã bấm Đăng và Facebook tải lại trang. Hãy kiểm tra Facebook trước khi thử lại.",
        ),
        (
            "press_error",
            "Gặp lỗi khi đang bấm Đăng. Hãy kiểm tra Facebook trước khi thử lại.",
        ),
    ];
    REASONS
        .iter()
        .find_map(|(key, value)| (Some(*key) == reason).then_some(*value))
        .unwrap_or(
            "Cửa sổ Facebook đóng hoặc hết giờ chờ. Hãy kiểm tra Facebook trước khi thử lại.",
        )
}

pub fn report(slot: &str, data: &str) {
    let Ok(value) = serde_json::from_str::<Value>(data) else {
        return;
    };
    let state = value["state"].as_str().unwrap_or("unknown");
    let state = match state {
        "failed" => "failed",
        "published" => "published",
        _ => "unknown",
    };
    let nonce = value["nonce"].as_str().unwrap_or_default();
    let Some(attempt) = pending()
        .lock()
        .ok()
        .and_then(|mut all| take_matching(&mut all, slot, nonce))
    else {
        return;
    };
    // Kết quả đã rõ thì bỏ dấu chặn; chỉ lượt chưa rõ mới phải giữ để không đăng trùng.
    if state != "unknown" {
        let _ = fs::remove_file(attempt.path);
    }
    let reason = value["reason"].as_str();
    crate::notices::diag(&format!(
        "facebook.post state={state} reason={}",
        reason.unwrap_or("window_closed_or_timeout")
    ));
    let message = post_outcome_message(state, reason);
    crate::publishing::personal_report(slot, state, message);
    lumina_common::host::emit(
        "facebook-personal-post",
        json!({ "slot": slot, "state": state, "message": message }),
    );
}

#[cfg(test)]
mod tests {
    use super::{clear_attempt, create_attempt, failure_message, run_post, take_matching, Pending};
    use std::fs;
    use std::{collections::HashMap, path::PathBuf};
    #[test]
    fn diagnostic_message_uses_only_known_failure_categories() {
        assert!(failure_message(Some("author_mismatch")).contains("không khớp"));
        assert!(failure_message(Some("identity")).contains("danh tính"));
        assert_eq!(
            failure_message(Some("private input")),
            failure_message(None)
        );
    }
    #[test]
    fn stale_reports_cannot_finish_a_new_attempt_or_another_slot() {
        let mut all = HashMap::new();
        all.insert(
            "slot-a".into(),
            Pending {
                path: PathBuf::from("a"),
                nonce: "new".into(),
            },
        );
        all.insert(
            "slot-b".into(),
            Pending {
                path: PathBuf::from("b"),
                nonce: "other".into(),
            },
        );
        assert!(take_matching(&mut all, "slot-a", "old").is_none());
        assert!(take_matching(&mut all, "slot-b", "new").is_none());
        assert!(take_matching(&mut all, "slot-a", "new").is_some());
        assert!(all.contains_key("slot-b"));
    }
    #[test]
    fn snapshot_is_account_scoped_and_prevents_blind_repeat() {
        let mut random = [0u8; 16];
        getrandom::fill(&mut random).unwrap();
        let id: String = random.iter().map(|b| format!("{b:02x}")).collect();
        let dir = std::env::temp_dir().join(format!("lumina-personal-post-{id}"));
        let first = create_attempt(&dir, "slot-a", "123", "hello").unwrap();
        assert!(create_attempt(&dir, "slot-a", "123", "hello").is_err());
        let second = create_attempt(&dir, "slot-b", "456", "hello").unwrap();
        assert_ne!(first, second);
        assert!(clear_attempt(&dir, "slot-b", "456", "different").is_err());
        let value: serde_json::Value = serde_json::from_slice(&fs::read(&first).unwrap()).unwrap();
        assert_eq!(value["state"], "unknown");
        assert_eq!(value["text"], "hello");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&first).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        clear_attempt(&dir, "slot-a", "123", "hello").unwrap();
        assert!(second.exists());
        assert!(create_attempt(&dir, "slot-a", "123", "hello").is_ok());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn worker_outcome_requires_explicit_failure_and_defaults_to_unknown() {
        let mut random = [0u8; 16];
        getrandom::fill(&mut random).unwrap();
        let id: String = random.iter().map(|b| format!("{b:02x}")).collect();
        let dir = std::env::temp_dir().join(format!("lumina-personal-post-{id}"));
        fs::create_dir_all(&dir).unwrap();
        let worker = dir.join("worker.cjs");
        fs::write(&worker, "process.stdin.resume(); process.stdin.on('end', () => console.log(JSON.stringify({state: 'failed'})));").unwrap();
        assert_eq!(run_post(&worker, &serde_json::json!({})), "failed");
        fs::write(&worker, "process.stdin.resume(); process.stdin.on('end', () => console.log(JSON.stringify({state: 'unknown'})));").unwrap();
        assert_eq!(run_post(&worker, &serde_json::json!({})), "unknown");
        fs::write(&worker, "process.exit(1);").unwrap();
        assert_eq!(run_post(&worker, &serde_json::json!({})), "unknown");
        fs::remove_dir_all(dir).unwrap();
    }
}
