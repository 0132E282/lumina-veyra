//! Development-only Zalo worker boundary. No network listener or session persistence.
use std::{collections::HashMap, io::{BufRead, BufReader, Write}, net::{IpAddr, Ipv4Addr, ToSocketAddrs}, process::{Child, Command, Stdio}, sync::{Arc, Mutex, atomic::{AtomicU64, Ordering}}};
use serde_json::{json, Value};
use base64::{engine::general_purpose::STANDARD, Engine};
use tauri::{AppHandle, Emitter, Manager, State};
use lumina_veyra_store::ZaloCachedMessage;
use crate::zalo_cache::{get_store_at, prepare_authority_dir, parse_groups, parse_message, sanitize_group_history, sanitize_message, snapshot_json, SharedCache};

#[derive(Clone)]
struct ZaloHost {
    data_root: std::path::PathBuf,
    emit: Arc<dyn Fn(Value) + Send + Sync>,
}
impl ZaloHost {
    fn desktop(app: AppHandle) -> Result<Self, String> {
        let data_root = app.path().app_data_dir().map_err(|_| "Không tìm được thư mục dữ liệu.")?;
        Ok(Self { data_root, emit: Arc::new(move |value| { let _ = app.emit("zalo-event", value); }) })
    }
    fn emit(&self, value: Value) { (self.emit)(value); }
}

#[derive(Clone)]
struct IncomingAttachment { url: String, thumb: Option<String>, filename: String, kind: String, size: Option<u64> }
type AttachmentMap = Arc<Mutex<HashMap<(String, bool, String), IncomingAttachment>>>;
/// Videos may be larger than other files so they can be played in the chat; everything else stays at 8 MB.
fn attachment_limit(filename: &str) -> u64 {
    let ext = filename.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    if matches!(ext.as_str(), "mp4" | "mov" | "webm" | "m4v") { 64 * 1024 * 1024 } else { 8_388_608 }
}
fn incoming_attachment(raw: &Value) -> Option<(IncomingAttachment, bool)> {
    let kind = raw.get("kind")?.as_str()?.to_owned();
    if kind != "file" && kind != "image" { return None; }
    let url = raw.get("url")?.as_str()?.to_owned();
    if url.len() > 4096 { return None; }
    let filename = raw.get("filename").and_then(Value::as_str).unwrap_or("").chars().filter(|c| !c.is_control() && *c != '/' && *c != '\\' && !matches!(*c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')).take(180).collect::<String>();
    let filename = filename.trim().trim_start_matches('.').to_owned();
    let filename = if filename.is_empty() { if kind == "image" { "Ảnh Zalo" } else { "Tệp Zalo" }.to_owned() } else { filename };
    let size = raw.get("size").and_then(Value::as_u64);
    let available = allowed_avatar_url(&url).is_some() && size.map_or(true, |size| size <= attachment_limit(&filename));
    let thumb = raw.get("thumb").and_then(Value::as_str).filter(|thumb| thumb.len() <= 4096 && allowed_avatar_url(thumb).is_some()).map(str::to_owned);
    Some((IncomingAttachment { url, thumb, filename, kind, size }, available))
}
fn attachment_public(attachment: &IncomingAttachment, available: bool, attempt: &str, thread: &str, group: bool, id: &str) -> Value {
    json!({"type":"attachment", "attemptId":attempt, "threadId":thread, "group":group, "messageId":id, "kind":attachment.kind, "filename":attachment.filename, "size":attachment.size, "available":available})
}
/// Marker file: this account's groups were synced once. Later connections reuse the saved groups and do not sync again on their own
/// (the "Đồng bộ lại nhóm" button still does it on demand).
fn groups_marker(root: &std::path::Path, account: &str) -> Option<std::path::PathBuf> {
    (!account.is_empty() && account.len() <= 40 && account.bytes().all(|b| b.is_ascii_digit())).then(|| root.join("zalo-private").join(format!("groups-synced-{account}")))
}

#[derive(Default)]
pub struct ZaloWorker(Mutex<Option<Child>>, Arc<Mutex<std::collections::HashSet<(String, bool)>>>, Arc<Mutex<u64>>, Arc<AtomicU64>, Arc<Mutex<Option<String>>>, SharedCache, Arc<Mutex<HashMap<String, ZaloCachedMessage>>>, Mutex<Option<std::fs::File>>, Arc<Mutex<std::collections::HashSet<String>>>, AttachmentMap, Mutex<()>);

impl ZaloWorker {
    fn claim_authority(&self, root: &std::path::Path) -> Result<(), String> {
        use fs2::FileExt;
        let mut guard = self.7.lock().map_err(|_| "Không thể quản lý quyền truy cập Zalo.")?;
        if guard.is_some() { return Ok(()); }
        let private = prepare_authority_dir(root)?;
        let path = private.join("authority.lock");
        if let Ok(meta) = std::fs::symlink_metadata(&path) { if !meta.is_file() || meta.file_type().is_symlink() { return Err("Tệp khóa Zalo không hợp lệ.".into()); } }
        let mut options = std::fs::OpenOptions::new();
        options.read(true).write(true).create(true);
        #[cfg(unix)] { use std::os::unix::fs::OpenOptionsExt; options.mode(0o600); }
        let file = options.open(&path).map_err(|_| "Không mở được khóa Zalo.")?;
        #[cfg(unix)] { use std::os::unix::fs::{MetadataExt, PermissionsExt}; let meta = file.metadata().map_err(|_| "Không kiểm tra được khóa Zalo.")?; if !meta.is_file() || meta.nlink() != 1 || meta.permissions().mode() & 0o077 != 0 { return Err("Quyền tệp khóa Zalo không hợp lệ.".into()); } }
        file.try_lock_exclusive().map_err(|_| "Zalo đang được quản lý bởi tiến trình Lumina khác. Hãy đóng tiến trình đó trước.".to_owned())?;
        *guard = Some(file);
        Ok(())
    }
}

#[tauri::command]
pub fn zalo_cached_load(app: AppHandle, state: State<'_, ZaloWorker>, account: Option<String>) -> Result<Option<Value>, String> {
    zalo_cached_load_impl(ZaloHost::desktop(app)?, &state, account)
}

fn zalo_cached_load_impl(host: ZaloHost, state: &ZaloWorker, requested: Option<String>) -> Result<Option<Value>, String> {
    if requested.as_deref().is_some_and(|id| !valid_account_id(id)) { return Err("Tài khoản Zalo không hợp lệ.".into()); }
    state.claim_authority(&host.data_root)?;
    let generation = *state.2.lock().map_err(|_| "Không thể quản lý phiên.")?;
    let active = state.4.lock().map_err(|_| "Không thể quản lý tài khoản.")?.clone();
    let account = requested.or(active.clone());
    let Some(store) = get_store_at(&host.data_root, &state.5, false)? else { return Ok(None) };
    let snapshot = store.zalo_cache(account.as_deref()).map_err(|_| "Không đọc được dữ liệu Zalo cục bộ.")?;
    if *state.2.lock().map_err(|_| "Không thể quản lý phiên.")? != generation || *state.4.lock().map_err(|_| "Không thể quản lý tài khoản.")? != active { return Err("Phiên tài khoản đã thay đổi.".into()); }
    crate::zalo_quotes::init(&host.data_root);
    Ok(snapshot.map(|snapshot| { let remote = snapshot.remote_account_id.clone(); let mut value = snapshot_json(snapshot); crate::zalo_quotes::mark_quotable(&remote, &mut value); if let Some(object) = value.as_object_mut() { object.insert("accountId".into(), json!(remote)); let saved = crate::chat_db::saved_profile_images_at(&host.data_root, &format!("zalo:{remote}")); object.insert("avatars".into(), json!(saved.into_iter().filter_map(|(subject, image)| { let (kind, id) = subject.split_once(':')?; Some((format!("{}:{id}", if kind == "g" { "group" } else { "user" }), image)) }).collect::<std::collections::HashMap<_, _>>())); } value }))
}

fn public_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(a == 0 || a == 10 || a == 127 || a >= 224 || (a == 100 && (64..=127).contains(&b))
        || (a == 169 && b == 254) || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && (b == 0 || b == 168 || (b == 88 && c == 99)))
        || (a == 198 && (b == 18 || b == 19 || (b == 51 && c == 100)))
        || (a == 203 && b == 0 && c == 113))
}

fn allowed_avatar_url(value: &str) -> Option<reqwest::Url> {
    let url = reqwest::Url::parse(value).ok()?;
    let host = url.host_str()?;
    if url.scheme() != "https" || !(host.ends_with(".zadn.vn") || host.ends_with(".zdn.vn")) || !url.username().is_empty() || url.password().is_some() || url.port().is_some() { return None; }
    Some(url)
}

async fn media_bytes(value: &str, limit: usize) -> Option<Vec<u8>> {
    let url = allowed_avatar_url(value)?;
    let host = url.host_str()?.to_owned();
    let lookup_host = host.clone();
    let addresses: Vec<_> = tauri::async_runtime::spawn_blocking(move || {
        (lookup_host.as_str(), 443).to_socket_addrs().ok().map(|addresses| addresses.filter(|address| matches!(address.ip(), IpAddr::V4(ip) if public_ipv4(ip))).collect())
    }).await.ok()??;
    if addresses.is_empty() { return None; }
    let client = reqwest::Client::builder().no_proxy().resolve_to_addrs(&host, &addresses).redirect(reqwest::redirect::Policy::none()).timeout(std::time::Duration::from_secs(8)).build().ok()?;
    let mut response = client.get(url).send().await.ok()?.error_for_status().ok()?;
    if response.content_length().is_some_and(|n| n > limit as u64) { return None; }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len().saturating_add(chunk.len()) > limit { return None; }
        bytes.extend_from_slice(&chunk);
    }
    Some(bytes)
}
async fn sticker_preview(raw: &Value) -> Option<String> {
    let frames = u32::try_from(raw.get("frames")?.as_u64()?).ok()?;
    let duration = raw.get("duration").and_then(Value::as_u64).unwrap_or(0).min(60000) as u32;
    let sprite = media_bytes(raw.get("sprite")?.as_str()?, 2_097_152).await?;
    let png = tauri::async_runtime::spawn_blocking(move || crate::sticker::animate(&sprite, frames, duration)).await.ok()??;
    Some(format!("data:image/png;base64,{}", STANDARD.encode(png)))
}

async fn avatar_data(value: &str) -> Option<String> {
    let bytes = media_bytes(value, 1_048_576).await?;
    let mime = if bytes.starts_with(b"GIF89a") || bytes.starts_with(b"GIF87a") { "image/gif" } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") { "image/png" } else if bytes.starts_with(b"\xff\xd8\xff") { "image/jpeg" } else if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" { "image/webp" } else { return None };
    Some(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

#[tauri::command]
pub fn zalo_start(app: AppHandle, state: State<'_, ZaloWorker>, attempt_id: String) -> Result<(), String> {
    zalo_start_impl(ZaloHost::desktop(app)?, &state, attempt_id)
}

fn zalo_start_impl(host: ZaloHost, state: &ZaloWorker, attempt_id: String) -> Result<(), String> {
    state.claim_authority(&host.data_root)?;
    start_worker(host, state, attempt_id, None, None)
}

#[tauri::command]
pub fn zalo_restore(app: AppHandle, state: State<'_, ZaloWorker>, attempt_id: String, account: Option<String>) -> Result<bool, String> {
    zalo_restore_impl(ZaloHost::desktop(app)?, &state, attempt_id, account)
}

#[tauri::command]
pub fn zalo_accounts(app: AppHandle, state: State<'_, ZaloWorker>) -> Result<Value, String> {
    zalo_accounts_impl(ZaloHost::desktop(app)?, &state)
}

/// Accounts known locally (never reads the OS keychain). `connected` marks the one the worker is signed in to.
fn zalo_accounts_impl(host: ZaloHost, state: &ZaloWorker) -> Result<Value, String> {
    state.claim_authority(&host.data_root)?;
    let active = state.4.lock().map_err(|_| "Không thể quản lý tài khoản.")?.clone();
    let Some(store) = get_store_at(&host.data_root, &state.5, false)? else { return Ok(json!([])) };
    let rows = store.zalo_account_names().map_err(|_| "Không đọc được danh sách tài khoản.")?;
    let accounts = rows.into_iter().map(|(id, name)| {
        json!({"id": id, "name": name, "connected": active.as_deref() == Some(id.as_str())})
    }).collect::<Vec<_>>();
    Ok(json!(accounts))
}

fn valid_account_id(id: &str) -> bool { !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_digit()) }

fn zalo_restore_impl(host: ZaloHost, state: &ZaloWorker, attempt_id: String, requested: Option<String>) -> Result<bool, String> {
    if requested.as_deref().is_some_and(|id| !valid_account_id(id)) { return Err("Tài khoản Zalo không hợp lệ.".into()); }
    state.claim_authority(&host.data_root)?;
    if !cfg!(debug_assertions) { return Ok(false); }
    let generation = *state.2.lock().map_err(|_| "Không thể quản lý phiên.")?;
    let stored_account = crate::zalo_vault::current()?;
    let cached_account = match get_store_at(&host.data_root, &state.5, false)? { Some(store) => store.zalo_cache(None).map_err(|_| "Không đọc được tài khoản Zalo đã lưu.")?.map(|s| s.remote_account_id), None => None };
    if requested.is_none() && stored_account.is_some() && cached_account.is_some() && stored_account != cached_account { return Err("Tài khoản trong cache và kho khóa không khớp. Hãy kết nối lại bằng mã QR.".into()); }
    let switching = requested.is_some();
    let Some(account) = requested.or(stored_account).or(cached_account) else { return Ok(false) };
    let Some(credentials) = crate::zalo_vault::load(&account)? else { return Ok(false) };
    if switching { let _ = crate::zalo_vault::set_current(&account); }
    start_worker(host, state, attempt_id, Some((account, credentials)), Some(generation))?;
    Ok(true)
}

#[tauri::command]
pub fn zalo_forget_session(app: AppHandle, state: State<'_, ZaloWorker>, account: Option<String>) -> Result<bool, String> {
    zalo_forget_session_impl(ZaloHost::desktop(app)?, &state, account)
}

// Only invalidate the running worker when it belongs to the selected account.
fn zalo_forget_session_impl(host: ZaloHost, state: &ZaloWorker, account: Option<String>) -> Result<bool, String> {
    state.claim_authority(&host.data_root)?;
    let mut generation = state.2.lock().map_err(|_| "Không thể quản lý phiên.")?;
    let active = state.4.lock().map_err(|_| "Không thể quản lý tài khoản.")?.clone();
    let current = crate::zalo_vault::current()?;
    let target = account.or_else(|| active.clone()).ok_or("Không xác định được tài khoản Zalo.")?;
    if !valid_account_id(&target) { return Err("Tài khoản Zalo không hợp lệ.".into()); }
    let running = active.as_ref() == Some(&target);
    if running { *generation += 1; }
    if current.as_ref() == Some(&target) {
        crate::zalo_vault::remove_known_current(&target)?;
    } else {
        crate::zalo_vault::remove_noncurrent(&target)?;
    }
    crate::zalo_quotes::forget(&target);
    Ok(running)
}

fn remove_other_sessions(accounts: &[String], current: Option<&str>, mut remove: impl FnMut(&str) -> Result<(), String>) -> Result<(), String> {
    let mut failed = false;
    for account in accounts { if Some(account.as_str()) != current && remove(account).is_err() { failed = true; } }
    if failed { Err("Không xóa được một số phiên Zalo cũ khỏi kho khóa.".into()) } else { Ok(()) }
}

#[tauri::command]
pub fn zalo_cleanup_sessions(app: AppHandle, state: State<'_, ZaloWorker>) -> Result<(), String> {
    zalo_cleanup_sessions_impl(ZaloHost::desktop(app)?, &state)
}

fn zalo_cleanup_sessions_impl(host: ZaloHost, state: &ZaloWorker) -> Result<(), String> {
    state.claim_authority(&host.data_root)?;
    let _generation = state.2.lock().map_err(|_| "Không thể quản lý phiên.")?;
    let store = get_store_at(&host.data_root, &state.5, false)?.ok_or("Không đọc được danh sách phiên cũ.")?;
    let active = state.4.lock().map_err(|_| "Không thể quản lý tài khoản.")?.clone();
    let current = crate::zalo_vault::current()?;
    if active.is_some() && current.is_some() && active != current { return Err("Tài khoản đang kết nối không khớp phiên trong kho khóa; không thể dọn phiên cũ.".into()); }
    let protected = active.or(current);
    let accounts = store.zalo_account_ids().map_err(|_| "Không đọc được danh sách phiên cũ.")?;
    remove_other_sessions(&accounts, protected.as_deref(), crate::zalo_vault::remove_noncurrent)
}

/// GUI launches often miss the shell PATH, so look in the usual Node install locations before falling back to `node`.
pub(crate) fn find_node() -> std::path::PathBuf {
    let executable = |path: &std::path::Path| path.is_file();
    if let Some(paths) = std::env::var_os("PATH") {
        if let Some(found) = std::env::split_paths(&paths).map(|dir| dir.join("node")).find(|path| executable(path)) { return found; }
    }
    let mut candidates: Vec<std::path::PathBuf> = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"].iter().map(std::path::PathBuf::from).collect();
    if let Some(home) = std::env::var_os("HOME").map(std::path::PathBuf::from) {
        candidates.push(home.join(".volta/bin/node"));
        candidates.push(home.join(".local/share/fnm/aliases/default/bin/node"));
        if let Ok(versions) = std::fs::read_dir(home.join(".nvm/versions/node")) {
            let mut dirs: Vec<(Vec<u32>, std::path::PathBuf)> = versions.flatten().map(|entry| {
                let name = entry.file_name().to_string_lossy().trim_start_matches('v').to_owned();
                (name.split('.').map(|part| part.parse().unwrap_or(0)).collect(), entry.path().join("bin/node"))
            }).collect();
            dirs.sort_by(|a, b| b.0.cmp(&a.0));
            candidates.extend(dirs.into_iter().map(|(_, path)| path));
        }
    }
    candidates.into_iter().find(|path| executable(path)).unwrap_or_else(|| std::path::PathBuf::from("node"))
}

fn start_worker(host: ZaloHost, state: &ZaloWorker, attempt_id: String, restore: Option<(String, Value)>, expected_generation: Option<u64>) -> Result<(), String> {
    if attempt_id.is_empty() || attempt_id.len() > 80 || !attempt_id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') { return Err("Phiên kết nối không hợp lệ.".into()); }
    if !cfg!(debug_assertions) { return Err("Zalo thử nghiệm chưa được đóng gói trong bản phát hành.".into()); }
    crate::zalo_quotes::init(&host.data_root);
    let mut worker = state.0.lock().map_err(|_| "Không thể quản lý worker.")?;
    if let Some(child) = worker.as_mut() {
        if child.try_wait().map_err(|_| "Không kiểm tra được worker.")?.is_none() { return Err("Zalo đang chạy.".into()); }
    }
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../workers/personal/zalo/worker.mjs");
    let mut child = Command::new(find_node()).arg(path).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()
        .map_err(|_| "Không tìm thấy Node.js. Cài Node và dependency của worker Zalo để dùng bản phát triển.")?;
    let generation = { let mut current = state.2.lock().map_err(|_| "Không thể quản lý phiên.")?; if expected_generation.is_some_and(|expected| expected != *current) { let _ = child.kill(); let _ = child.wait(); return Err("Phiên đã thay đổi; hãy thử lại.".into()); } *current += 1; *current };
    state.3.fetch_add(1, Ordering::SeqCst);
    *state.4.lock().map_err(|_| "Không thể quản lý tài khoản.")? = None;
    state.6.lock().map_err(|_| "Không thể quản lý yêu cầu gửi.")?.clear();
    state.8.lock().map_err(|_| "Không thể quản lý xác minh hội thoại.")?.clear();
    state.9.lock().map_err(|_| "Không thể quản lý tệp đính kèm.")?.clear();
    state.1.lock().map_err(|_| "Không thể quản lý hội thoại.")?.clear();
    let threads = Arc::clone(&state.1);
    let active_generation = Arc::clone(&state.2);
    let avatar_epoch = Arc::clone(&state.3);
    let active_account = Arc::clone(&state.4);
    let cache = Arc::clone(&state.5);
    let pending = Arc::clone(&state.6);
    let pending_direct = Arc::clone(&state.8);
    let attachments = Arc::clone(&state.9);
    let mut member_profiles = std::collections::HashSet::<String>::new();
    let profile_seen = Arc::new(Mutex::new(std::collections::HashSet::<(String, bool)>::new()));
    let avatar_slots = Arc::new(tokio::sync::Semaphore::new(4));
    let preview_seen = Arc::new(Mutex::new(std::collections::HashSet::<(String, bool, String)>::new()));
    let stdout = child.stdout.take().ok_or("Không thể mở kênh worker.")?;
    let stdin = child.stdin.as_mut().ok_or("Không thể mở kênh worker.")?;
    let expected_account = restore.as_ref().map(|(account, _)| account.clone());
    let request = match restore { Some((account, credentials)) => { let skip_groups = groups_marker(&host.data_root, &account).is_some_and(|marker| marker.exists()); json!({"action":"restore", "accountId":account, "credentials":credentials, "skipGroups":skip_groups}) }, None => json!({"action":"connect"}) };
    writeln!(stdin, "{}", request).map_err(|_| "Không thể khởi động kết nối.")?;
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(current) = active_generation.lock() else { return };
            if *current != generation { return; }
            let Ok(line) = line else { break };
            if line.len() > 2_000_000 { break; }
            let Ok(mut value) = serde_json::from_str::<Value>(&line) else { continue };
            if matches!(value.get("type").and_then(Value::as_str), Some("disconnected" | "error")) {
                avatar_epoch.fetch_add(1, Ordering::SeqCst);
                member_profiles.clear();
                if let Ok(mut known) = threads.lock() { known.clear(); }
                if let Ok(mut account) = active_account.lock() { *account = None; }
                if let Ok(mut requests) = pending.lock() { requests.clear(); }
                if let Ok(mut requests) = pending_direct.lock() { requests.clear(); }
                if let Ok(mut items) = attachments.lock() { items.clear(); }
            }
            if value.get("type").and_then(Value::as_str) == Some("connected") {
                let account = value.get("accountId").and_then(Value::as_str).filter(|id| !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_digit())).map(str::to_owned);
                if expected_account.as_ref().is_some_and(|expected| account.as_ref() != Some(expected)) {
                    host.emit(json!({"type":"error", "attemptId":attempt_id, "message":"Phiên đã lưu không khớp tài khoản. Hãy kết nối lại bằng mã QR."}));
                    break;
                }
                if let Ok(mut current_account) = active_account.lock() { *current_account = account.clone(); }
                host.emit(json!({"type":"connected", "attemptId":attempt_id}));
                if let Some(account) = account {
                    let store = get_store_at(&host.data_root, &cache, true).and_then(|s| s.ok_or("Không mở được cache.".to_owned()));
                    if expected_account.is_none() {
                        let saved = value.get("credentials").filter(|value| !value.is_null()).is_some_and(|credentials| crate::zalo_vault::save(&account, credentials).and_then(|_| crate::zalo_vault::set_current(&account)).is_ok());
                        if !saved { host.emit(json!({"type":"session_warning", "attemptId":attempt_id})); }
                        // Other accounts keep their saved sessions so the user can switch between them.
                        host.emit(json!({"type":"session_cleanup_ok", "attemptId":attempt_id}));
                    }
                    else {
                        host.emit(json!({"type":"session_cleanup_ok", "attemptId":attempt_id}));
                    }
                    let saved = store.and_then(|store| {
                        let snapshot = store.zalo_cache(Some(&account)).map_err(|_| "Không đọc được cache.".to_owned())?;
                        store.upsert_zalo_cache(&account, None, &[], &[], false).map_err(|_| "Không lưu được cache.".to_owned())?;
                        Ok(snapshot)
                    });
                    match saved {
                        Ok(Some(snapshot)) => {
                            host.emit(json!({"type":"cache", "attemptId":attempt_id, "cache":snapshot_json(snapshot)}));
                        },
                        Ok(None) => { host.emit(json!({"type":"cache", "attemptId":attempt_id, "cache":{"accountName":null,"groups":[],"messages":[]}})); },
                        Err(_) => { host.emit(json!({"type":"cache_error", "attemptId":attempt_id})); },
                    }
                } else {
                    host.emit(json!({"type":"cache_error", "attemptId":attempt_id}));
                    host.emit(json!({"type":"session_warning", "attemptId":attempt_id}));
                }
                continue;
            }
            if value.get("type").and_then(Value::as_str) == Some("profile") {
                let avatar = value.get("profile").and_then(|p| p.get("avatarUrl")).and_then(Value::as_str).filter(|u| allowed_avatar_url(u).is_some()).map(str::to_owned);
                let name = value.get("profile").and_then(|p| p.get("name")).and_then(Value::as_str).filter(|n| !n.is_empty() && n.chars().count() <= 120).map(str::to_owned);
                let display_name = value.get("profile").and_then(|p| p.get("displayName")).and_then(Value::as_str).filter(|n| n.len() <= 480).map(str::to_owned);
                let zalo_name = value.get("profile").and_then(|p| p.get("zaloName")).and_then(Value::as_str).filter(|n| n.len() <= 480).map(str::to_owned);
                let status_text = value.get("profile").and_then(|p| p.get("statusText")).and_then(|v| if v.is_null() { Some(None) } else { v.as_str().filter(|n| n.len() <= 1200).map(|s| Some(s.to_owned())) });
                if display_name.is_some() || zalo_name.is_some() || status_text.is_some() {
                    if let Ok(account) = active_account.lock() { if let Some(account) = account.as_ref() { if let Ok(Some(store)) = get_store_at(&host.data_root, &cache, true) { if store.upsert_zalo_profile(account, display_name.as_deref(), zalo_name.as_deref(), status_text.as_ref().map(|v| v.as_deref())).is_err() { host.emit(json!({"type":"cache_error", "attemptId":attempt_id})); } } } }
                }
                value = json!({"type": "profile", "profile": {"name": name}});
                if let Some(status) = status_text { value["profile"]["statusText"] = json!(status); }
                if let Some(avatar) = avatar {
                    let avatar_host = host.clone();
                    let avatar_attempt = attempt_id.clone();
                    let avatar_generation = Arc::clone(&active_generation);
                    let profile_epoch = avatar_epoch.fetch_add(1, Ordering::SeqCst) + 1;
                    let current_epoch = Arc::clone(&avatar_epoch);
                    tauri::async_runtime::spawn(async move {
                        if let Some(data) = avatar_data(&avatar).await {
                            if let Ok(current) = avatar_generation.lock() {
                                if *current == generation && current_epoch.load(Ordering::SeqCst) == profile_epoch { avatar_host.emit(json!({"type":"avatar", "attemptId":avatar_attempt, "image":data})); }
                            }
                        }
                    });
                }
            }
            if value.get("type").and_then(Value::as_str) == Some("message") {
                if let Some(message) = value.get("message") {
                    if let (Some(id), Some(group)) = (message.get("threadId").and_then(Value::as_str), message.get("group").and_then(Value::as_bool)) {
                        if group && message["self"] == false && member_profiles.len() < 1000 {
                            if let Some(peer) = message["senderId"].as_str().filter(|p| !p.is_empty() && p.len() <= 128 && p.bytes().all(|b| b.is_ascii_digit())) {
                                member_profiles.insert(peer.to_owned());
                            }
                        }
                        if !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_digit()) { if let Ok(mut known) = threads.lock() { known.insert((id.to_owned(), group)); } }
                    }
                }
            }
            if value.get("type").and_then(Value::as_str) == Some("message") {
                if let Some(quote) = value.get_mut("message").and_then(Value::as_object_mut).and_then(|message| message.remove("quote")) {
                    if let (Some(account), Some(message)) = (active_account.lock().ok().and_then(|a| a.clone()), value.get("message")) {
                        if let (Some(thread), Some(group), Some(id)) = (message.get("threadId").and_then(Value::as_str), message.get("group").and_then(Value::as_bool), message.get("id").and_then(Value::as_str)) {
                            if thread.bytes().all(|b| b.is_ascii_digit()) && id.bytes().all(|b| b.is_ascii_digit()) { crate::zalo_quotes::put(&account, crate::zalo_quotes::key(group, thread, id), quote); }
                        }
                    }
                }
                let raw = value.get_mut("message").and_then(Value::as_object_mut).and_then(|message| message.remove("attachment"));
                if let Some((attachment, allowed)) = raw.as_ref().and_then(incoming_attachment) {
                    let message = value.get("message");
                    let id = message.and_then(|m| m.get("id")).and_then(Value::as_str).filter(|id| !id.is_empty() && id.len() <= 128 && id.bytes().all(|c| c.is_ascii_digit()));
                    let thread = message.and_then(|m| m.get("threadId")).and_then(Value::as_str).filter(|id| !id.is_empty() && id.len() <= 128 && id.bytes().all(|c| c.is_ascii_digit()));
                    let group = message.and_then(|m| m.get("group")).and_then(Value::as_bool);
                    if let (Some(id), Some(thread), Some(group), Some(account)) = (id, thread, group, active_account.lock().ok().and_then(|a| a.clone())) {
                        let key = (thread.to_owned(), group, id.to_owned());
                        let available = allowed && attachments.lock().map(|mut items| { if items.len() >= 100 && !items.contains_key(&key) { false } else { items.insert(key.clone(), attachment.clone()); true } }).unwrap_or(false);
                        host.emit(attachment_public(&attachment, available, &attempt_id, thread, group, id));
                        let voice = available && attachment.kind == "file" && attachment.filename == "voice.m4a";
                        let first_preview = (voice || ((available || attachment.thumb.is_some()) && attachment.kind == "image")) && preview_seen.lock().map(|mut seen| seen.insert(key.clone())).unwrap_or(false);
                        if first_preview {
                            let sprite = raw.as_ref().and_then(|a| a.get("animation")).cloned();
                            let preview_host = host.clone(); let preview_attempt = attempt_id.clone(); let preview_generation = Arc::clone(&active_generation); let preview_account = Arc::clone(&active_account); let preview_key = key.clone(); let slots = Arc::clone(&avatar_slots);
                            tauri::async_runtime::spawn(async move {
                                let Ok(_permit) = slots.acquire_owned().await else { return };
                                let animated = match sprite { Some(raw) => sticker_preview(&raw).await, None => None };
                                let image = if voice {
                                    media_bytes(&attachment.url, 1_048_576).await
                                        .filter(|data| data.len() >= 12 && &data[4..8] == b"ftyp")
                                        .map(|data| format!("data:audio/mp4;base64,{}", STANDARD.encode(data)))
                                } else { match animated {
                                    Some(image) => Some(image),
                                    None => avatar_data(attachment.thumb.as_deref().unwrap_or(&attachment.url)).await.filter(|data| data.len() <= 1_398_200),
                                }};
                                if let Ok(current) = preview_generation.lock() { if *current == generation { if let Ok(active) = preview_account.lock() { if active.as_deref() == Some(account.as_str()) {
                                    let event = if let Some(image) = image { json!({"type":"attachment_preview", "attemptId":preview_attempt, "threadId":preview_key.0, "group":preview_key.1, "messageId":preview_key.2, "image":image}) } else { json!({"type":"attachment_preview_error", "attemptId":preview_attempt, "threadId":preview_key.0, "group":preview_key.1, "messageId":preview_key.2}) };
                                    preview_host.emit(event);
                                } } } }
                            });
                        }
                    }
                }
            }
            if value.get("type").and_then(Value::as_str) == Some("message") {
                let Some(message) = value.get("message").and_then(sanitize_message) else { continue };
                value = json!({"type":"message", "message":message});
            }
            if matches!(value.get("type").and_then(Value::as_str), Some("direct_verified" | "direct_verify_error")) {
                let Some(id) = value.get("threadId").and_then(Value::as_str).filter(|id| !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_digit())).map(str::to_owned) else { continue };
                let was_pending = pending_direct.lock().map(|mut requests| requests.remove(&id)).unwrap_or(false);
                if !was_pending || active_account.lock().map(|a| a.is_none() || a.as_deref() == Some(id.as_str())).unwrap_or(true) { continue; }
                let event_type = value.get("type").and_then(Value::as_str).unwrap_or("");
                if event_type == "direct_verified" {
                    if let Ok(mut known) = threads.lock() { known.insert((id.clone(), false)); } else { continue; }
                    value = json!({"type":"direct_verified", "threadId":id});
                } else {
                    let code = value.get("code").and_then(Value::as_str).filter(|code| matches!(*code, "DIRECT_REQUEST" | "DIRECT_SESSION" | "DIRECT_FORMAT" | "DIRECT_IDENTITY" | "DIRECT_INCOMPLETE" | "DIRECT_UNAVAILABLE" | "DIRECT_BLOCKED" | "DIRECT_TIMEOUT")).unwrap_or("DIRECT_REQUEST");
                    value = json!({"type":"direct_verify_error", "threadId":id, "code":code});
                }
            }
            if value.get("type").and_then(Value::as_str) == Some("thread_profiles") {
                let Some(profiles) = value.get("profiles").and_then(Value::as_array).filter(|p| p.len() <= 100) else { continue };
                let account = active_account.lock().ok().and_then(|a| a.clone());
                let Some(account) = account else { continue };
                for profile in profiles {
                    let (Some(id), Some(group)) = (profile.get("id").and_then(Value::as_str).filter(|id| !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_digit())), profile.get("group").and_then(Value::as_bool)) else { continue };
                    if (group || !member_profiles.contains(id)) && !threads.lock().map(|known| known.contains(&(id.to_owned(), group))).unwrap_or(false) { continue; }
                    let name = profile.get("name").and_then(Value::as_str).filter(|n| !n.is_empty() && n.chars().count() <= 120);
                    let gender = profile["gender"].as_str().filter(|g| !group && matches!(*g, "male" | "female"));
                    if name.is_some() || gender.is_some() {
                        host.emit(json!({"type":"thread_profile", "attemptId":attempt_id, "threadId":id,
                            "group":group, "name":name, "gender":gender}));
                    }
                    let Some(url) = profile.get("avatarUrl").and_then(Value::as_str).filter(|u| allowed_avatar_url(u).is_some()).map(str::to_owned) else { continue };
                    let key = (id.to_owned(), group);
                    let should_fetch = profile_seen.lock().map(|mut seen| { if seen.len() >= 100 { false } else { seen.insert(key.clone()) } }).unwrap_or(false);
                    if !should_fetch { continue; }
                    let avatar_host = host.clone(); let avatar_attempt = attempt_id.clone(); let avatar_generation = Arc::clone(&active_generation);
                    let avatar_account = Arc::clone(&active_account); let expected_account = account.clone(); let avatar_key = key.clone();
                    let slots = Arc::clone(&avatar_slots); let seen = Arc::clone(&profile_seen);
                    tauri::async_runtime::spawn(async move {
                        let Ok(_permit) = slots.acquire_owned().await else { return };
                        let data = avatar_data(&url).await.filter(|data| data.len() <= 180_000);
                        if data.is_none() { if let Ok(mut seen) = seen.lock() { seen.remove(&avatar_key); } }
                        if let Some(data) = data {
                            if let Ok(current) = avatar_generation.lock() { if *current == generation {
                                if let Ok(account) = avatar_account.lock() { if account.as_deref() == Some(expected_account.as_str()) {
                                    crate::chat_db::save_profile_image_at(&avatar_host.data_root, &format!("zalo:{expected_account}"), &format!("{}:{}", if avatar_key.1 { "g" } else { "u" }, avatar_key.0), &data);
                                    avatar_host.emit(json!({"type":"thread_avatar", "attemptId":avatar_attempt, "threadId":avatar_key.0, "group":avatar_key.1, "image":data}));
                                } }
                            } }
                        }
                    });
                }
                continue;
            }
            if value.get("type").and_then(Value::as_str) == Some("friends") {
                let Some(ids) = value.get("ids").and_then(Value::as_array).filter(|ids| ids.len() <= 5000) else { continue };
                let ids = ids.iter().filter_map(Value::as_str).filter(|id| valid_account_id(id)).map(str::to_owned).collect::<Vec<_>>();
                value = json!({"type":"friends", "ids":ids});
            }
            if value.get("type").and_then(Value::as_str) == Some("groups") {
                let Some(groups) = value.get("groups").and_then(Value::as_array) else { continue };
                if groups.len() > 500 { continue; }
                let mut cleaned = Vec::new();
                let Ok(mut known) = threads.lock() else { continue };
                for group in groups {
                    let Some(id) = group.get("id").and_then(Value::as_str).filter(|id| !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_digit())) else { continue };
                    let name = group.get("name").and_then(Value::as_str).filter(|name| !name.is_empty() && name.chars().count() <= 120);
                    cleaned.push(json!({"id": id, "name": name}));
                }
                // A list is a point-in-time snapshot: live messages can arrive while
                // group metadata is loading. Never revoke live evidence from it.
                let partial = true;
                for group in &cleaned { if let Some(id) = group.get("id").and_then(Value::as_str) { known.insert((id.to_owned(), true)); } }
                let empty = value.get("empty").and_then(Value::as_bool) == Some(true) && cleaned.is_empty() && partial;
                let complete = value.get("complete").and_then(Value::as_bool).unwrap_or(true);
                value = json!({"type":"groups", "groups":cleaned, "partial":partial, "empty":empty, "complete":complete});
            }
            if matches!(value.get("type").and_then(Value::as_str), Some("group_history" | "group_history_error")) {
                let Some(id) = value.get("threadId").and_then(Value::as_str) else { continue };
                if !threads.lock().map(|known| known.contains(&(id.to_owned(), true))).unwrap_or(false) { continue; }
                if value.get("type").and_then(Value::as_str) == Some("group_history") {
                    let Some(messages) = value.get("messages").and_then(Value::as_array).filter(|messages| messages.len() <= 50) else { continue };
                    let id = id.to_owned();
                    if let Some(account) = active_account.lock().ok().and_then(|a| a.clone()) {
                        for message in messages { if let (Some(quote), Some(message_id)) = (message.get("quote"), message.get("id").and_then(Value::as_str)) { if message_id.bytes().all(|b| b.is_ascii_digit()) { crate::zalo_quotes::put(&account, crate::zalo_quotes::key(true, &id, message_id), quote.clone()); } } }
                    }
                    let messages = sanitize_group_history(&id, messages);
                    value = json!({"type":"group_history", "threadId":id, "messages":messages});
                }
            }
            let acknowledged = if matches!(value.get("type").and_then(Value::as_str), Some("sent" | "send_error")) {
                if let (Some(request), Ok(mut requests)) = (value.get("requestId").and_then(Value::as_str), pending.lock()) {
                    let stored = requests.remove(request);
                    match (stored, value.get("messageId").and_then(Value::as_str)) { (Some(mut message), Some(id)) if value.get("type").and_then(Value::as_str) == Some("sent") => { message.id = id.to_owned(); Some(message) }, _ => None }
                } else { None }
            } else { None };
            let cache_result = if let Ok(account) = active_account.lock() {
                if let Some(account) = account.as_ref() {
                    let groups = if value.get("type").and_then(Value::as_str) == Some("groups") { parse_groups(&value) } else { Vec::new() };
                    // A finished sync is remembered even when the account has no groups, so a restart does not load them again ("Đang tải nhóm…").
                    if value.get("type").and_then(Value::as_str) == Some("groups") && value.get("complete").and_then(Value::as_bool) == Some(true) { if let Some(marker) = groups_marker(&host.data_root, account) { let _ = std::fs::write(marker, b"1"); } }
                    let mut messages = match value.get("type").and_then(Value::as_str) {
                        Some("message") => value.get("message").and_then(parse_message).into_iter().collect::<Vec<_>>(),
                        Some("group_history") => value.get("messages").and_then(Value::as_array).map(|items| items.iter().filter_map(parse_message).collect()).unwrap_or_default(),
                        _ => Vec::new(),
                    };
                    if let Some(message) = acknowledged { messages.push(message); }
                    if !groups.is_empty() || !messages.is_empty() || value.get("type").and_then(Value::as_str) == Some("groups") { get_store_at(&host.data_root, &cache, true).and_then(|s| s.ok_or("Không mở được cache.".to_owned())).and_then(|s| s.upsert_zalo_cache(account, None, &groups, &messages, value.get("type").and_then(Value::as_str) == Some("groups") && value.get("partial").and_then(Value::as_bool) == Some(false)).map_err(|_| "Không lưu được cache.".to_owned())) } else { Ok(()) }
                } else { Ok(()) }
            } else { Err("Không quản lý được cache.".to_owned()) };
            if cache_result.is_err() { host.emit(json!({"type":"cache_error", "attemptId":attempt_id})); }
            if matches!(value.get("type").and_then(Value::as_str), Some("reaction" | "reaction_error" | "delivery" | "login" | "message" | "connected" | "friends" | "friends_error" | "disconnected" | "profile" | "error" | "sent" | "send_error" | "groups_loading" | "groups" | "groups_error" | "group_history" | "group_history_error" | "direct_verified" | "direct_verify_error")) {
                if let Some(object) = value.as_object_mut() { object.insert("attemptId".into(), json!(attempt_id)); }
                host.emit(value);
            }
        }
        if let Ok(current) = active_generation.lock() { if *current == generation { avatar_epoch.fetch_add(1, Ordering::SeqCst); if let Ok(mut known) = threads.lock() { known.clear(); } if let Ok(mut account) = active_account.lock() { *account = None; } if let Ok(mut requests) = pending.lock() { requests.clear(); } if let Ok(mut requests) = pending_direct.lock() { requests.clear(); } if let Ok(mut items) = attachments.lock() { items.clear(); } host.emit(json!({"type":"stopped", "attemptId":attempt_id})); } }
    });
    *worker = Some(child);
    Ok(())
}

#[tauri::command]
pub fn zalo_download_attachment(state: State<'_, ZaloWorker>, thread_id: String, group: bool, message_id: String) -> Result<Value, String> {
    zalo_download_attachment_impl(&state, thread_id, group, message_id)
}
fn zalo_download_attachment_impl(state: &ZaloWorker, thread_id: String, group: bool, message_id: String) -> Result<Value, String> {
    let _download = state.10.try_lock().map_err(|_| "Một tệp khác đang được tải.".to_owned())?;
    let valid = |id: &str| !id.is_empty() && id.len() <= 128 && id.bytes().all(|c| c.is_ascii_digit());
    if !valid(&thread_id) || !valid(&message_id) { return Err("Tệp không hợp lệ.".into()); }
    let generation = *state.2.lock().map_err(|_| "Không thể quản lý phiên.")?;
    let account = state.4.lock().map_err(|_| "Không thể quản lý tài khoản.")?.clone().ok_or("Zalo chưa kết nối.")?;
    if !state.1.lock().map_err(|_| "Không thể quản lý hội thoại.")?.contains(&(thread_id.clone(), group)) { return Err("Hội thoại chưa được xác minh trong phiên.".into()); }
    let attachment = state.9.lock().map_err(|_| "Không thể quản lý tệp.")?.get(&(thread_id, group, message_id)).cloned().ok_or("Tệp không còn khả dụng trong phiên này.")?;
    let url = attachment.url.clone();
    let limit = attachment_limit(&attachment.filename) as usize;
    let data = std::thread::spawn(move || tauri::async_runtime::block_on(media_bytes(&url, limit))).join().map_err(|_| "Không thể tải tệp.")?.ok_or("Không thể tải tệp an toàn hoặc tệp vượt giới hạn dung lượng.")?;
    if *state.2.lock().map_err(|_| "Không thể quản lý phiên.")? != generation || state.4.lock().map_err(|_| "Không thể quản lý tài khoản.")?.as_deref() != Some(account.as_str()) { return Err("Phiên Zalo đã thay đổi khi tải tệp.".into()); }
    Ok(json!({"filename":attachment.filename, "data":STANDARD.encode(&data), "size":data.len()}))
}

#[tauri::command]
pub fn zalo_verify_direct(app: AppHandle, state: State<'_, ZaloWorker>, thread_id: String) -> Result<bool, String> {
    zalo_verify_direct_impl(ZaloHost::desktop(app)?, &state, thread_id)
}
fn zalo_verify_direct_impl(host: ZaloHost, state: &ZaloWorker, thread_id: String) -> Result<bool, String> {
    state.claim_authority(&host.data_root)?;
    if thread_id.is_empty() || thread_id.len() > 128 || !thread_id.bytes().all(|b| b.is_ascii_digit()) { return Err("Hội thoại không hợp lệ.".into()); }
    let mut worker = state.0.lock().map_err(|_| "Không thể quản lý worker.")?;
    let _generation = state.2.lock().map_err(|_| "Không thể quản lý phiên.")?;
    let account = state.4.lock().map_err(|_| "Không thể quản lý tài khoản.")?.clone().ok_or("Zalo chưa kết nối.")?;
    if account == thread_id { return Err("Không thể xác minh hội thoại với chính tài khoản này.".into()); }
    if state.1.lock().map_err(|_| "Không thể quản lý hội thoại.")?.contains(&(thread_id.clone(), false)) { return Ok(true); }
    let store = get_store_at(&host.data_root, &state.5, false)?.ok_or("Không tìm thấy dữ liệu hội thoại.")?;
    if !store.zalo_has_direct_thread(&account, &thread_id).map_err(|_| "Không đọc được hội thoại đã lưu.")?
        && !store.zalo_has_group_sender(&account, &thread_id).map_err(|_| "Không xác minh được thành viên nhóm.")? { return Err("Hội thoại không thuộc tài khoản hiện tại.".into()); }
    let stdin = worker.as_mut().and_then(|child| child.stdin.as_mut()).ok_or("Zalo chưa kết nối.")?;
    { let mut pending = state.8.lock().map_err(|_| "Không thể quản lý xác minh hội thoại.")?; if pending.len() >= 100 || !pending.insert(thread_id.clone()) { return Err("Đang xác minh hội thoại này.".to_owned()); } }
    if writeln!(stdin, "{}", json!({"action":"verify_direct", "threadId":thread_id})).is_err() { if let Ok(mut pending) = state.8.lock() { pending.remove(&thread_id); } return Err("Không thể yêu cầu xác minh hội thoại.".into()); }
    Ok(false)
}

#[tauri::command]
pub fn zalo_group_history(state: State<'_, ZaloWorker>, thread_id: String) -> Result<(), String> {
    zalo_group_history_impl(&state, thread_id)
}

fn zalo_group_history_impl(state: &ZaloWorker, thread_id: String) -> Result<(), String> {
    if thread_id.is_empty() || thread_id.len() > 128 || !thread_id.bytes().all(|b| b.is_ascii_digit()) { return Err("Nhóm không hợp lệ.".into()); }
    if !state.1.lock().map_err(|_| "Không thể quản lý hội thoại.")?.contains(&(thread_id.clone(), true)) { return Err("Nhóm không có trong phiên này.".into()); }
    let mut worker = state.0.lock().map_err(|_| "Không thể quản lý worker.")?;
    let stdin = worker.as_mut().and_then(|child| child.stdin.as_mut()).ok_or("Zalo chưa kết nối.")?;
    writeln!(stdin, "{}", json!({"action":"group_history", "threadId":thread_id})).map_err(|_| "Không thể tải lịch sử nhóm.".into())
}

#[tauri::command]
pub fn zalo_groups_sync(state: State<'_, ZaloWorker>) -> Result<(), String> {
    zalo_groups_sync_impl(&state)
}

fn zalo_groups_sync_impl(state: &ZaloWorker) -> Result<(), String> {
    let mut worker = state.0.lock().map_err(|_| "Không thể quản lý worker.")?;
    let child = worker.as_mut().ok_or("Zalo chưa kết nối.")?;
    if child.try_wait().map_err(|_| "Không kiểm tra được worker.")?.is_some() { return Err("Zalo đã ngắt kết nối.".into()); }
    let stdin = child.stdin.as_mut().ok_or("Zalo chưa kết nối.")?;
    writeln!(stdin, "{}", json!({"action":"groups_sync"})).map_err(|_| "Không thể bắt đầu đồng bộ nhóm.".into())
}

#[tauri::command]
pub fn zalo_typing(state: State<'_, ZaloWorker>, account: String, thread_id: String, group: bool) -> Result<(), String> {
    typing_impl(&state, account, thread_id, group)
}

fn typing_impl(state: &ZaloWorker, account: String, thread: String, group: bool) -> Result<(), String> {
    let mut worker = state.0.lock().map_err(|_| "Không thể truy cập Zalo.")?;
    if state.4.lock().ok().and_then(|v| v.clone()).as_ref() != Some(&account)
        || !state.1.lock().is_ok_and(|v| v.contains(&(thread.clone(), group))) {
        return Err("Hội thoại chưa được xác minh.".into());
    }
    let stdin = worker.as_mut().and_then(|child| child.stdin.as_mut()).ok_or("Zalo chưa kết nối.")?;
    writeln!(stdin, "{}", json!({"action":"typing","threadId":thread,"group":group})).map_err(|_| "Không báo được trạng thái gõ.".into())
}

#[tauri::command]
pub fn zalo_react(state: State<'_, ZaloWorker>, account: String, thread_id: String, group: bool, message_id: String, emoji: String, request_id: String) -> Result<(), String> {
    react_impl(&state, account, thread_id, group, message_id, emoji, request_id)
}

fn react_impl(state: &ZaloWorker, account: String, thread: String, group: bool, message: String, emoji: String, request: String) -> Result<(), String> {
    if ![&thread, &message, &account].iter().all(|id| !id.is_empty() && id.len() <= 128 && id.bytes().all(|c| c.is_ascii_digit()))
        || !crate::messenger::valid_reaction(&emoji, &request) {
        return Err("Cảm xúc không hợp lệ.".into());
    }
    let mut worker = state.0.lock().map_err(|_| "Không thể truy cập Zalo.")?;
    if state.4.lock().ok().and_then(|v| v.clone()).as_ref() != Some(&account)
        || !state.1.lock().is_ok_and(|v| v.contains(&(thread.clone(), group))) {
        return Err("Hội thoại chưa được xác minh.".into());
    }
    let stdin = worker.as_mut().and_then(|child| child.stdin.as_mut()).ok_or("Zalo chưa kết nối.")?;
    let quote = crate::zalo_quotes::get(&account, &crate::zalo_quotes::key(group, &thread, &message));
    writeln!(stdin, "{}", json!({"action":"react","threadId":thread,"group":group,"messageId":message,
        "emoji":emoji,"requestId":request,"quote":quote})).map_err(|_| "Không thể gửi cảm xúc.".into())
}

#[tauri::command]
pub fn zalo_send(state: State<'_, ZaloWorker>, thread_id: String, group: bool, text: String, request_id: String, quote_id: Option<String>) -> Result<(), String> {
    zalo_send_impl(&state, thread_id, group, text, request_id, quote_id)
}

fn zalo_send_impl(state: &ZaloWorker, thread_id: String, group: bool, text: String, request_id: String, quote_id: Option<String>) -> Result<(), String> {
    if quote_id.as_deref().is_some_and(|id| id.is_empty() || id.len() > 128 || !id.bytes().all(|b| b.is_ascii_digit())) { return Err("Tin nhắn trả lời không hợp lệ.".into()); }
    if thread_id.is_empty() || thread_id.len() > 128 || !thread_id.bytes().all(|b| b.is_ascii_digit()) || text.trim().is_empty() || text.len() > 10000 || request_id.len() > 80 || !request_id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') { return Err("Nội dung hoặc hội thoại không hợp lệ.".into()); }
    if !state.1.lock().map_err(|_| "Không thể quản lý hội thoại.")?.contains(&(thread_id.clone(), group)) { return Err("Hội thoại chưa được nhận trong phiên này.".into()); }
    let stored_quote = match (&quote_id, state.4.lock().map_err(|_| "Không thể quản lý tài khoản.")?.clone()) { (Some(id), Some(account)) => crate::zalo_quotes::get(&account, &crate::zalo_quotes::key(group, &thread_id, id)), _ => None };
    let mut worker = state.0.lock().map_err(|_| "Không thể quản lý worker.")?;
    let child = worker.as_mut().ok_or("Zalo chưa kết nối.")?;
    let stdin = child.stdin.as_mut().ok_or("Zalo chưa kết nối.")?;
    let message = ZaloCachedMessage { thread_id: thread_id.clone(), group, id: request_id.clone(), sender: "Bạn".into(), sender_id: None, unsupported: false, text: text.clone(), timestamp: now_ms().to_string(), own: true, kind: None };
    { let mut requests = state.6.lock().map_err(|_| "Không thể quản lý yêu cầu gửi.")?; if requests.len() >= 100 || requests.contains_key(&request_id) { return Err("Quá nhiều yêu cầu gửi đang chờ.".into()); } requests.insert(request_id.clone(), message); }
    if writeln!(stdin, "{}", json!({"action":"send", "threadId":thread_id, "group":group, "text":text, "requestId":request_id, "quoteId":quote_id, "quote":stored_quote})).is_err() { if let Ok(mut requests) = state.6.lock() { requests.remove(&request_id); } return Err("Không rõ kết quả gửi; kiểm tra Zalo trước khi thử lại.".into()); }
    Ok(())
}

fn now_ms() -> u128 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0) }

fn validate_file(filename: &str, encoded: &str, width: Option<u32>, height: Option<u32>) -> Result<(), String> {
    let invalid = || "Tệp không hợp lệ hoặc không được hỗ trợ.".to_owned();
    let limit: usize = if filename.to_ascii_lowercase().ends_with(".mp4") { 5 * 1_048_576 } else { 1_048_576 };
    if filename.is_empty() || filename.len() > 180 || filename.chars().any(|c| c.is_control() || c == '/' || c == '\\') || encoded.len() > limit.div_ceil(3) * 4 { return Err(invalid()); }
    let bytes = STANDARD.decode(encoded).map_err(|_| invalid())?;
    if bytes.is_empty() || bytes.len() > limit { return Err(invalid()); }
    let ext = filename.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let image = match ext.as_str() {
        "gif" if bytes.len() >= 13 && (bytes.starts_with(b"GIF89a") || bytes.starts_with(b"GIF87a"))
            && width == Some(u16::from_le_bytes([bytes[6],bytes[7]]) as u32)
            && height == Some(u16::from_le_bytes([bytes[8],bytes[9]]) as u32) => true,
        "png" if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => true,
        "jpg" | "jpeg" if bytes.starts_with(b"\xff\xd8\xff") => true,
        "m4a" | "mp4" if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" => false,
        "pdf" if bytes.starts_with(b"%PDF-") => false,
        "txt" if std::str::from_utf8(&bytes).is_ok() => false,
        _ => return Err(invalid()),
    };
    if image && !(width.is_some_and(|v| (1..=20000).contains(&v)) && height.is_some_and(|v| (1..=20000).contains(&v))) { return Err(invalid()); }
    Ok(())
}

#[tauri::command]
pub fn zalo_send_file(state: State<'_, ZaloWorker>, thread_id: String, group: bool, filename: String, data: String, width: Option<u32>, height: Option<u32>, request_id: String) -> Result<(), String> {
    zalo_send_file_impl(&state, thread_id, group, filename, data, width, height, request_id)
}

fn zalo_send_file_impl(state: &ZaloWorker, thread_id: String, group: bool, filename: String, data: String, width: Option<u32>, height: Option<u32>, request_id: String) -> Result<(), String> {
    if thread_id.is_empty() || thread_id.len() > 128 || !thread_id.bytes().all(|b| b.is_ascii_digit()) || request_id.is_empty() || request_id.len() > 80 || !request_id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') { return Err("Hội thoại hoặc yêu cầu không hợp lệ.".into()); }
    validate_file(&filename, &data, width, height)?;
    if !state.1.lock().map_err(|_| "Không thể quản lý hội thoại.")?.contains(&(thread_id.clone(), group)) { return Err("Hội thoại chưa được nhận trong phiên này.".into()); }
    let mut worker = state.0.lock().map_err(|_| "Không thể quản lý worker.")?;
    let child = worker.as_mut().ok_or("Zalo chưa kết nối.")?;
    let stdin = child.stdin.as_mut().ok_or("Zalo chưa kết nối.")?;
    let extension = filename.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let message = ZaloCachedMessage { thread_id: thread_id.clone(), group, id: request_id.clone(), sender: "Bạn".into(), sender_id: None, unsupported: false, text: filename.clone(), timestamp: now_ms().to_string(), own: true, kind: Some(if matches!(extension.as_str(), "png" | "jpg" | "jpeg" | "gif") { "image" } else { "file" }.into()) };
    { let mut requests = state.6.lock().map_err(|_| "Không thể quản lý yêu cầu gửi.")?; if requests.len() >= 100 || requests.contains_key(&request_id) { return Err("Quá nhiều yêu cầu gửi đang chờ.".into()); } requests.insert(request_id.clone(), message); }
    if writeln!(stdin, "{}", json!({"action":"send_file", "threadId":thread_id, "group":group, "filename":filename, "data":data, "width":width, "height":height, "requestId":request_id})).is_err() { if let Ok(mut requests) = state.6.lock() { requests.remove(&request_id); } return Err("Không rõ kết quả gửi; kiểm tra Zalo trước khi thử lại.".into()); }
    Ok(())
}

#[cfg(test)]
mod file_tests {
    use super::*;
    #[test]
    fn rejects_invalid_names_types_and_content() {
        let text = STANDARD.encode(b"hello");
        assert!(validate_file("hello.txt", &text, None, None).is_ok());
        assert!(validate_file("../hello.txt", &text, None, None).is_err());
        assert!(validate_file("hello.exe", &text, None, None).is_err());
        assert!(validate_file("hello.png", &text, Some(1), Some(1)).is_err());
        let gif = STANDARD.encode(b"GIF89a\x01\x00\x02\x00\x00\x00\x00");
        assert!(validate_file("hello.gif", &gif, Some(1), Some(2)).is_ok());
        assert!(validate_file("hello.gif", &gif, Some(1), Some(1)).is_err());
        let png = STANDARD.encode(b"\x89PNG\r\n\x1a\ncontent");
        assert!(validate_file("hello.png", &png, Some(1), Some(1)).is_ok());
        assert!(validate_file("hello.png", &png, None, Some(1)).is_err());
        assert!(validate_file("voice.m4a", &STANDARD.encode(b"0000ftypM4A "), None, None).is_ok());
        assert!(validate_file("voice.m4a", &STANDARD.encode(b"0000fakeisom"), None, None).is_err());
        assert!(validate_file("video.mp4", &STANDARD.encode(b"0000ftypisom"), None, None).is_ok());
        assert!(validate_file("video.mp4", &STANDARD.encode(b"0000fakeisom"), None, None).is_err());
        assert!(validate_file("hello.pdf", &STANDARD.encode(b"%PDF-1.4"), None, None).is_ok());
        assert!(validate_file("hello.txt", &STANDARD.encode(vec![b'a'; 1_048_577]), None, None).is_err());
    }

    #[test]
    fn attachment_metadata_never_exposes_url_and_blocks_untrusted_hosts() {
        let raw = json!({"kind":"file", "url":"https://files.zadn.vn/a?token=private", "filename":"../test.pdf", "size":42});
        let (item, allowed) = incoming_attachment(&raw).unwrap();
        assert!(allowed); assert!(!item.filename.contains('/'));
        let output = attachment_public(&item, allowed, "a", "123", false, "456").to_string();
        assert!(!output.contains("private") && !output.contains("zadn.vn"));
        let other = json!({"kind":"file", "url":"https://evil.invalid/a", "filename":"x", "size":42});
        assert!(!incoming_attachment(&other).unwrap().1);
        let huge = json!({"kind":"file", "url":"https://files.zadn.vn/a", "size":8388609});
        assert!(!incoming_attachment(&huge).unwrap().1);
    }
    #[test]
    fn avatar_urls_are_confined_to_https_zalo_cdn() {
        assert!(allowed_avatar_url("https://s120-ava-talk.zadn.vn/example.png").is_some());
        assert!(allowed_avatar_url("https://f21-zpc.zdn.vn/photo.jpg").is_some());
        assert!(allowed_avatar_url("https://evilzdn.vn/a").is_none());
        assert!(allowed_avatar_url("http://s120-ava-talk.zadn.vn/a").is_none());
        assert!(allowed_avatar_url("https://evil-zadn.vn/a").is_none());
        assert!(allowed_avatar_url("https://a.zadn.vn.evil.invalid/a").is_none());
        assert!(allowed_avatar_url("https://user@a.zadn.vn/a").is_none());
        assert!(allowed_avatar_url("https://a.zadn.vn:444/a").is_none());
    }

    #[test]
    fn avatar_addresses_exclude_private_and_reserved_ipv4() {
        for address in ["127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.1.1", "100.64.0.1", "198.51.100.1", "224.0.0.1"] {
            assert!(!public_ipv4(address.parse().unwrap()), "{address}");
        }
        assert!(public_ipv4("8.8.8.8".parse().unwrap()));
    }
    #[test]
    fn authority_lock_rejects_another_owner_until_drop() {
        let path = std::env::temp_dir().join(format!("lumina-authority-{}-{}", std::process::id(), now_ms()));
        let first = ZaloWorker::default();
        let second = ZaloWorker::default();
        first.claim_authority(&path).unwrap();
        assert!(second.claim_authority(&path).is_err());
        drop(first);
        second.claim_authority(&path).unwrap();
        drop(second);
        std::fs::remove_dir_all(path).unwrap();
    }
    #[test]
    fn cleanup_with_no_current_session_does_not_skip_cached_accounts() {
        let accounts = vec!["101".to_owned(), "202".to_owned()];
        let mut removed = Vec::new();
        remove_other_sessions(&accounts, None, |id| { removed.push(id.to_owned()); Ok(()) }).unwrap();
        assert_eq!(removed, accounts);
    }
    #[test]
    fn cleanup_keeps_current_account_even_when_old_removal_fails() {
        let accounts = vec!["101".to_owned(), "202".to_owned(), "303".to_owned()];
        let mut seen = Vec::new();
        let result = remove_other_sessions(&accounts, Some("202"), |id| { seen.push(id.to_owned()); if id == "101" { Err("locked".into()) } else { Ok(()) } });
        assert!(result.is_err());
        assert_eq!(seen, ["101", "303"]);
    }
}

#[tauri::command]
pub fn zalo_stop(state: State<'_, ZaloWorker>) -> Result<(), String> {
    zalo_stop_impl(&state)
}

fn zalo_stop_impl(state: &ZaloWorker) -> Result<(), String> {
    let mut worker = state.0.lock().map_err(|_| "Không thể quản lý worker.")?;
    *state.2.lock().map_err(|_| "Không thể quản lý phiên.")? += 1;
    state.3.fetch_add(1, Ordering::SeqCst);
    *state.4.lock().map_err(|_| "Không thể quản lý tài khoản.")? = None;
    state.6.lock().map_err(|_| "Không thể quản lý yêu cầu gửi.")?.clear();
    state.8.lock().map_err(|_| "Không thể quản lý xác minh hội thoại.")?.clear();
    state.9.lock().map_err(|_| "Không thể quản lý tệp đính kèm.")?.clear();
    state.1.lock().map_err(|_| "Không thể quản lý hội thoại.")?.clear();
    if let Some(mut child) = worker.take() { let _ = child.kill(); let _ = child.wait(); }
    Ok(())
}
impl Drop for ZaloWorker { fn drop(&mut self) { if let Ok(worker) = self.0.get_mut() { if let Some(child) = worker.as_mut() { let _ = child.kill(); let _ = child.wait(); } } } }

// Shared command entry point for a future authenticated local transport. Validation
// stays in the same implementation used by Tauri commands.
#[allow(dead_code)]
pub(crate) struct LocalZaloService { host: ZaloHost, worker: ZaloWorker }
#[allow(dead_code)]
impl LocalZaloService {
    pub(crate) fn new(data_root: std::path::PathBuf, emit: Arc<dyn Fn(Value) + Send + Sync>) -> Result<Self, String> {
        let worker = ZaloWorker::default();
        worker.claim_authority(&data_root)?;
        Ok(Self { host: ZaloHost { data_root, emit }, worker })
    }
    pub(crate) fn has_pending_sends(&self) -> bool {
        self.worker.6.lock().map(|pending| !pending.is_empty()).unwrap_or(true)
    }
    pub(crate) fn command(&self, command: &str, args: &Value) -> Result<Value, String> {
        let invalid = || "Yêu cầu Zalo không hợp lệ.".to_owned();
        let text = |key: &str| args.get(key).and_then(Value::as_str).map(str::to_owned).ok_or_else(invalid);
        let boolean = |key: &str| args.get(key).and_then(Value::as_bool).ok_or_else(invalid);
        let optional_u32 = |key: &str| -> Result<Option<u32>, String> { match args.get(key) { None | Some(Value::Null) => Ok(None), Some(v) => v.as_u64().and_then(|n| u32::try_from(n).ok()).map(Some).ok_or_else(invalid) } };
        match command {
            "zalo_cached_load" => Ok(zalo_cached_load_impl(self.host.clone(), &self.worker, text("account").ok())?.unwrap_or(Value::Null)),
            "zalo_accounts" => Ok(zalo_accounts_impl(self.host.clone(), &self.worker)?),
            "zalo_start" => { zalo_start_impl(self.host.clone(), &self.worker, text("attemptId")?)?; Ok(Value::Null) },
            "zalo_restore" => Ok(json!(zalo_restore_impl(self.host.clone(), &self.worker, text("attemptId")?, text("account").ok())?)),
            "zalo_forget_session" => Ok(json!(zalo_forget_session_impl(self.host.clone(), &self.worker, text("account").ok())?)),
            "zalo_cleanup_sessions" => { zalo_cleanup_sessions_impl(self.host.clone(), &self.worker)?; Ok(Value::Null) },
            "zalo_stop" => { zalo_stop_impl(&self.worker)?; Ok(Value::Null) },
            "zalo_download_attachment" => Ok(zalo_download_attachment_impl(&self.worker, text("threadId")?, boolean("group")?, text("messageId")?)?),
            "zalo_verify_direct" => Ok(json!(zalo_verify_direct_impl(self.host.clone(), &self.worker, text("threadId")?)?)),
            "zalo_groups_sync" => { zalo_groups_sync_impl(&self.worker)?; Ok(Value::Null) },
            "zalo_group_history" => { zalo_group_history_impl(&self.worker, text("threadId")?)?; Ok(Value::Null) },
            "zalo_typing" => { typing_impl(&self.worker, text("account")?, text("threadId")?, boolean("group")?)?; Ok(Value::Null) },
            "zalo_react" => { react_impl(&self.worker, text("account")?, text("threadId")?, boolean("group")?, text("messageId")?, text("emoji")?, text("requestId")?)?; Ok(Value::Null) },
            "zalo_send" => { zalo_send_impl(&self.worker, text("threadId")?, boolean("group")?, text("text")?, text("requestId")?, match args.get("quoteId") { None | Some(Value::Null) => None, Some(v) => Some(v.as_str().map(str::to_owned).ok_or_else(invalid)?) })?; Ok(Value::Null) },
            "zalo_send_file" => { zalo_send_file_impl(&self.worker, text("threadId")?, boolean("group")?, text("filename")?, text("data")?, optional_u32("width")?, optional_u32("height")?, text("requestId")?)?; Ok(Value::Null) },
            _ => Err(invalid()),
        }
    }
}
