//! One Lumina browser (`lumina-browser`, a small wry window) per personal web account (Messenger, Discord).
//! Source of truth is the website the user signed in to; Lumina only mirrors what the page shows on screen. The data of every account
//! lives in its own profile `personal-browser/<channel>/<slot>` under the app's local data (the browser also keys its web data store by it), so accounts never share cookies.
//! No cookie or token is read. When this process ends (however it ends) the browser sees its stdin close and exits.
//! The browser reports page snapshots as single stdout lines and takes commands as JSON lines on stdin.
//! The signed-out account runs a visible window (login); a signed-in one runs the same profile hidden and is shown again on request.
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};

pub const NEED_BROWSER: &str = "Không tìm thấy trình duyệt tùy chọn lumina-browser. Đặt tệp cạnh CLI hoặc đặt LUMINA_BROWSER_BINARY thành đường dẫn tuyệt đối.";
const READY_TIMEOUT: Duration = Duration::from_secs(45);
const STOP_TIMEOUT: Duration = Duration::from_secs(10);
const SIGNED_IN_MARKER: &str = "lumina-signed-in";
const BROWSER: &str = if cfg!(windows) {
    "lumina-browser.exe"
} else {
    "lumina-browser"
};
const ERASE_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Headed,
    Headless,
}

impl Mode {
    fn name(self) -> &'static str {
        match self {
            Mode::Headed => "headed",
            Mode::Headless => "headless",
        }
    }
}

pub enum Event {
    /// A page report: `kind` names it ("threads", "snapshot", "reaction"), `data` is the page's JSON text. Both come from the page and are not validated here.
    Data { kind: String, data: String },
    /// The browser ended on its own (the user closed it or it crashed); not sent after `stop`.
    Closed { lived: Duration },
}

pub type Handler = Arc<dyn Fn(Event) + Send + Sync>;

pub struct Launch<'a> {
    pub channel: &'static str,
    pub slot: &'a str,
    pub url: &'static str,
    pub hosts: &'static [&'static str],
    pub script: &'static str,
    pub mode: Mode,
}

struct Running {
    generation: u64,
    mode: Mode,
    started: Instant,
    child: Child,
    stdin: Arc<Mutex<ChildStdin>>,
}

type Key = (String, String);
static RUNNING: Mutex<BTreeMap<Key, Running>> = Mutex::new(BTreeMap::new());
static STARTING: Mutex<BTreeSet<Key>> = Mutex::new(BTreeSet::new());
static GENERATION: AtomicU64 = AtomicU64::new(1);

fn key_of(channel: &str, slot: &str) -> Key {
    (channel.to_owned(), slot.to_owned())
}

/// Slot ids come from Lumina: the legacy "default" account or 32 lowercase hex digits; nothing else may name a directory.
use lumina_accounts::account_slot::legacy_or_lowercase_id as valid_slot;

fn profile_dir(channel: &str, slot: &str) -> Result<PathBuf, String> {
    if !valid_slot(slot) {
        return Err("Mã tài khoản không hợp lệ.".into());
    }
    Ok(lumina_common::host::app_local_data_dir()?
        .join("personal-browser")
        .join(channel)
        .join(slot))
}

/// The optional WebView helper is installed beside the CLI or selected explicitly.
pub fn browser_path() -> Result<PathBuf, String> {
    let selected = std::env::var_os("LUMINA_BROWSER_BINARY").map(PathBuf::from);
    resolve_browser(selected, std::env::current_exe().ok())
}

fn resolve_browser(
    selected: Option<PathBuf>,
    executable: Option<PathBuf>,
) -> Result<PathBuf, String> {
    let path = selected.or_else(|| Some(executable?.parent()?.join(BROWSER)));
    path.filter(|path| path.is_absolute() && path.is_file())
        .ok_or_else(|| NEED_BROWSER.to_owned())
}

pub fn mode_of(channel: &str, slot: &str) -> Option<Mode> {
    RUNNING
        .lock()
        .ok()?
        .get(&key_of(channel, slot))
        .map(|running| running.mode)
}

pub fn is_running(channel: &str, slot: &str) -> bool {
    mode_of(channel, slot).is_some()
}

/// Marks the profile as signed in, so the next start-up brings it back in the background. A profile never signed in is not started then.
pub fn mark_signed_in(channel: &str, slot: &str) {
    if let Ok(dir) = profile_dir(channel, slot) {
        if dir.is_dir() {
            let _ = std::fs::write(dir.join(SIGNED_IN_MARKER), b"");
        }
    }
}

pub fn was_signed_in(channel: &str, slot: &str) -> bool {
    profile_dir(channel, slot).is_ok_and(|dir| dir.join(SIGNED_IN_MARKER).is_file())
}

/// Whether the account has a browser profile folder (it was opened at least once).
pub fn has_profile(channel: &str, slot: &str) -> bool {
    profile_dir(channel, slot).is_ok_and(|dir| dir.exists())
}

/// Deletes the account's browser profile: its web data store (kept outside the folder on macOS 14+) and the profile folder. The browser must already be stopped.
/// The store of this slot only is erased, so the other accounts keep their login.
pub fn remove_profile(channel: &str, slot: &str, failure: &str) -> Result<(), String> {
    let dir = profile_dir(channel, slot)?;
    if cfg!(target_os = "macos") && dir.exists() {
        // Kho dữ liệu có thể còn bị giữ vài trăm mili giây sau khi trình duyệt thoát: thử lại tối đa 3 lần.
        let mut result = erase_store(&dir, failure);
        for _ in 0..2 {
            if result.is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(1200));
            result = erase_store(&dir, failure);
        }
        result?;
    }
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|_| failure.to_owned())?;
    }
    // Profile folder of the Chrome time (before the Lumina browser).
    let legacy = lumina_common::host::app_local_data_dir()?
        .join("personal-chrome")
        .join(channel)
        .join(slot);
    if legacy.exists() {
        std::fs::remove_dir_all(legacy).map_err(|_| failure.to_owned())?;
    }
    Ok(())
}

/// Runs `lumina-browser --erase <profile>`, which deletes the slot's web data store, and waits for it.
fn erase_store(dir: &std::path::Path, failure: &str) -> Result<(), String> {
    let mut child = Command::new(browser_path()?)
        .arg("--erase")
        .arg(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| NEED_BROWSER.to_owned())?;
    let deadline = Instant::now() + ERASE_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(_)) => return Err(failure.to_owned()),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(100)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(failure.to_owned());
            }
        }
    }
}

struct StartClaim(Key);

impl StartClaim {
    fn new(key: Key) -> Result<Self, String> {
        let mut starting = STARTING
            .lock()
            .map_err(|_| "Không quản lý được Trình duyệt Lumina.".to_owned())?;
        if !starting.insert(key.clone()) {
            return Err("Trình duyệt của tài khoản này đang khởi động.".into());
        }
        Ok(Self(key))
    }
}

impl Drop for StartClaim {
    fn drop(&mut self) {
        if let Ok(mut starting) = STARTING.lock() {
            starting.remove(&self.0);
        }
    }
}

fn take_if_current(key: &Key, generation: u64) -> Option<Running> {
    let mut running = RUNNING.lock().ok()?;
    if running
        .get(key)
        .is_some_and(|entry| entry.generation == generation)
    {
        running.remove(key)
    } else {
        None
    }
}

fn shop_navigation_entry(
    channel: &str,
    slot: &str,
    url: &str,
    title: &str,
    seconds: u64,
) -> Option<String> {
    if !channel.starts_with("shop-") || !(url.starts_with("https://") || url.starts_with("http://"))
    {
        return None;
    }
    let profile = if slot == "default" {
        "default".to_owned()
    } else {
        slot.chars()
            .rev()
            .take(6)
            .collect::<String>()
            .chars()
            .rev()
            .collect()
    };
    let title: String = title
        .chars()
        .filter(|character| !character.is_control())
        .take(120)
        .collect();
    let title = serde_json::to_string(&title).unwrap_or_else(|_| "\"\"".to_owned());
    Some(
        format!("{seconds} channel={channel} profile={profile} url={url} title={title}")
            .chars()
            .filter(|character| !character.is_control())
            .take(500)
            .collect(),
    )
}

fn log_shop_navigation(channel: &str, slot: &str, url: &str, title: &str) {
    let seconds = std::time::UNIX_EPOCH
        .elapsed()
        .map_or(0, |time| time.as_secs());
    let Some(entry) = shop_navigation_entry(channel, slot, url, title, seconds) else {
        return;
    };
    static LOCK: Mutex<()> = Mutex::new(());
    let Ok(_guard) = LOCK.lock() else { return };
    let Ok(dir) = lumina_common::host::app_data_dir() else {
        return;
    };
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = dir.join("shop-browser-diagnostics.log");
    let mut lines: Vec<String> = std::fs::read_to_string(&path)
        .unwrap_or_default()
        .lines()
        .rev()
        .take(199)
        .map(str::to_owned)
        .collect();
    lines.reverse();
    lines.push(entry);
    let _ = std::fs::write(path, lines.join("\n") + "\n");
}
fn dispatch_output_line(key: &Key, line: &str, handler: &Handler) {
    let Ok(message) = serde_json::from_str::<Value>(line) else {
        return;
    };
    if message["type"] == "navigation" {
        if let (Some(url), Some(title)) = (message["url"].as_str(), message["title"].as_str()) {
            log_shop_navigation(&key.0, &key.1, url, title);
        }
        return;
    }
    if message["type"] != "data" {
        return;
    }
    if let (Some(kind), Some(data)) = (message["kind"].as_str(), message["data"].as_str()) {
        handler(Event::Data {
            kind: kind.to_owned(),
            data: data.to_owned(),
        });
    }
}

fn read_output(
    key: Key,
    generation: u64,
    output: std::process::ChildStdout,
    ready: mpsc::Sender<String>,
    handler: Handler,
) {
    let mut lines = BufReader::new(output).lines();
    let mut announced = false;
    let mut live = false;
    while let Some(Ok(line)) = lines.next() {
        if !announced {
            announced = true;
            live = line == "ready";
            let _ = ready.send(line);
            continue;
        }
        dispatch_output_line(&key, &line, &handler);
    }
    if !announced {
        let _ = ready.send(String::new());
    }
    if let Some(mut ended) = take_if_current(&key, generation) {
        let _ = ended.child.wait();
        if live {
            handler(Event::Closed {
                lived: ended.started.elapsed(),
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_browser_path_must_be_an_existing_absolute_file() {
        let binary = std::env::current_exe().unwrap();
        assert_eq!(resolve_browser(Some(binary.clone()), None).unwrap(), binary);
        assert!(resolve_browser(Some(PathBuf::from("lumina-browser")), None).is_err());
        assert!(resolve_browser(Some(binary.join("missing")), None).is_err());
        assert!(resolve_browser(None, None).is_err());
    }

    #[test]
    fn shop_navigation_log_filters_non_shop_and_bounds_fields() {
        assert!(shop_navigation_entry(
            "messenger",
            "personal-id",
            "https://example.com/",
            "Title",
            1
        )
        .is_none());
        let title: String = (0..200).map(|_| 'x').collect();
        let entry = shop_navigation_entry(
            "shop-shopee",
            "0123456789abcdef0123456789abcdea",
            "https://shopee.vn/verify/traffic/error?tracking_id=abc",
            &title,
            123,
        )
        .unwrap();
        assert!(entry.starts_with(
            "123 channel=shop-shopee profile=abcdea url=https://shopee.vn/verify/traffic/error?tracking_id=abc title="
        ));
        assert!(!entry.contains("0123456789abcdef"));
        assert_eq!(
            entry.chars().filter(|character| *character == 'x').count(),
            120
        );
    }
}

/// Starts the browser for the account and returns once it reports it is up. Blocking: call it off the async runtime.
/// Discord only renders the channel rows inside its viewport, so its hidden page is made tall enough to hold a long server list.
fn hidden_height(channel: &str) -> u32 {
    if channel.contains("discord") {
        4000
    } else {
        900
    }
}

pub fn start(launch: &Launch, handler: Handler) -> Result<(), String> {
    let key = key_of(launch.channel, launch.slot);
    let dir = profile_dir(launch.channel, launch.slot)?;
    let _claim = StartClaim::new(key.clone())?;
    if is_running(launch.channel, launch.slot) {
        return Err("Trình duyệt của tài khoản này đang chạy.".into());
    }
    std::fs::create_dir_all(&dir).map_err(|_| "Không tạo được thư mục hồ sơ trình duyệt.")?;
    let mut child = Command::new(browser_path()?)
        .arg(&dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| NEED_BROWSER.to_owned())?;
    let (Some(mut stdin), Some(output)) = (child.stdin.take(), child.stdout.take()) else {
        let _ = child.kill();
        let _ = child.wait();
        return Err("Không kết nối được Trình duyệt Lumina.".into());
    };
    let config = json!({ "url": launch.url, "hosts": launch.hosts, "script": launch.script, "mode": launch.mode.name(), "height": hidden_height(launch.channel) });
    if writeln!(stdin, "{config}").is_err() {
        let _ = child.kill();
        let _ = child.wait();
        return Err(NEED_BROWSER.into());
    }
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst);
    RUNNING
        .lock()
        .map_err(|_| "Không quản lý được Trình duyệt Lumina.")?
        .insert(
            key.clone(),
            Running {
                generation,
                mode: launch.mode,
                started: Instant::now(),
                child,
                stdin: Arc::new(Mutex::new(stdin)),
            },
        );
    let (sender, receiver) = mpsc::channel();
    let reader_key = key.clone();
    std::thread::spawn(move || read_output(reader_key, generation, output, sender, handler));
    let Some(failure) = startup_failure(receiver.recv_timeout(READY_TIMEOUT)) else {
        return Ok(());
    };
    if let Some(mut failed) = take_if_current(&key, generation) {
        let _ = failed.child.kill();
        let _ = failed.child.wait();
    }
    Err(failure.into())
}

fn startup_failure(outcome: Result<String, mpsc::RecvTimeoutError>) -> Option<&'static str> {
    match &outcome {
        Ok(line) if line == "ready" => None,
        Ok(line) if line.is_empty() => Some(NEED_BROWSER),
        Ok(line) if line.contains("\"profile\"") => {
            Some("Cần macOS 14 trở lên để dùng hồ sơ riêng.")
        }
        Ok(_) => Some("Không mở được Trình duyệt Lumina. Kiểm tra kết nối mạng."),
        Err(_) => Some("Trình duyệt Lumina không phản hồi. Hãy thử lại."),
    }
}

fn finish(mut running: Running) {
    if let Ok(mut stdin) = running.stdin.lock() {
        let _ = writeln!(stdin, "{}", json!({ "command": "close" }));
    }
    let deadline = Instant::now() + STOP_TIMEOUT;
    while Instant::now() < deadline {
        if matches!(running.child.try_wait(), Ok(Some(_))) {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let _ = running.child.kill();
    let _ = running.child.wait();
}

/// Closes the account's browser and waits for it. Blocking.
pub fn stop(channel: &str, slot: &str) {
    let taken = RUNNING
        .lock()
        .ok()
        .and_then(|mut running| running.remove(&key_of(channel, slot)));
    if let Some(running) = taken {
        finish(running);
    }
}

/// Makes the account's browser run in the requested mode: starts it, or restarts it when it runs in the other one.
pub fn ensure(launch: &Launch, handler: Handler) -> Result<(), String> {
    match mode_of(launch.channel, launch.slot) {
        Some(current) if current == launch.mode => Ok(()),
        // Visible -> background: hide the same window (no restart), so a login that only lives for the session is kept.
        Some(Mode::Headed)
            if launch.mode == Mode::Headless && hide(launch.channel, launch.slot).is_ok() =>
        {
            Ok(())
        }
        Some(_) => {
            stop(launch.channel, launch.slot);
            start(launch, handler)
        }
        None => start(launch, handler),
    }
}

fn send(channel: &str, slot: &str, command: &Value) -> Result<(), String> {
    let stdin = RUNNING
        .lock()
        .map_err(|_| "Không quản lý được Trình duyệt Lumina.")?
        .get(&key_of(channel, slot))
        .map(|running| running.stdin.clone())
        .ok_or("Trình duyệt của tài khoản này chưa chạy.")?;
    let mut input = stdin
        .lock()
        .map_err(|_| "Không quản lý được Trình duyệt Lumina.")?;
    writeln!(input, "{command}").map_err(|_| "Mất kết nối Trình duyệt Lumina.".to_owned())
}

/// Hides the visible browser window and keeps the process (and its page) running in the background.
fn hide(channel: &str, slot: &str) -> Result<(), String> {
    send(channel, slot, &json!({ "command": "hide" }))?;
    if let Ok(mut running) = RUNNING.lock() {
        if let Some(entry) = running.get_mut(&key_of(channel, slot)) {
            entry.mode = Mode::Headless;
        }
    }
    Ok(())
}

/// Brings the account's visible browser window to the front.
pub fn focus(channel: &str, slot: &str) -> Result<(), String> {
    send(channel, slot, &json!({ "command": "focus" }))
}

/// Opens Facebook in a second window owned by the same browser process and profile.
pub fn open_facebook(channel: &str, slot: &str, destination: &str) -> Result<(), String> {
    if !matches!(destination, "profile" | "groups" | "compose") {
        return Err("Trang Facebook không hợp lệ.".into());
    }
    send(
        channel,
        slot,
        &json!({ "command": "open_facebook", "destination": destination }),
    )
}

pub fn diagnose_facebook(
    channel: &str,
    slot: &str,
    owner: &str,
    nonce: &str,
) -> Result<(), String> {
    send(
        channel,
        slot,
        &json!({ "command": "diagnose_facebook", "owner": owner, "nonce": nonce }),
    )
}

pub fn publish_facebook(
    channel: &str,
    slot: &str,
    owner: &str,
    text: &str,
    nonce: &str,
    expires: u64,
    page_name: Option<&str>,
) -> Result<(), String> {
    send(
        channel,
        slot,
        &json!({ "command": "publish_facebook", "pageName": page_name, "owner": owner, "text": text, "nonce": nonce, "expires": expires }),
    )
}

pub fn sync_facebook_groups(channel: &str, slot: &str) -> Result<(), String> {
    send(channel, slot, &json!({ "command": "sync_facebook_groups" }))
}

/// Runs a script Lumina wrote in the account's page. It does not wait for the script: the caller confirms the result from the next page report.
pub fn eval(channel: &str, slot: &str, script: &str) -> Result<(), String> {
    send(
        channel,
        slot,
        &json!({ "command": "eval", "script": script }),
    )
}
