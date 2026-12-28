//! Ứng dụng MCP cho Agent: kết nối một lần trong Cài đặt, mọi lần chạy agent CLI đều tự nạp lại.
//!
//! Quyết định thiết kế (phương án nhỏ, không dựng cổng proxy):
//! - Cấu trúc cấu hình (tên, loại, URL hoặc lệnh+args, tên header/biến, bật/tắt) lưu trong `mcp-servers.json` ở thư mục dữ liệu app.
//!   Giá trị bí mật (giá trị header như Authorization, giá trị biến môi trường) chỉ nằm trong kho credential của app
//!   (`secret_store`: Keychain bản release), không nằm trong file cấu hình và không bao giờ trả về giao diện.
//! - Cổng proxy 127.0.0.1 bị bỏ vì phải tự cài đặt lại OAuth, SSE và vòng đời tiến trình stdio; tốn công và dễ lỗi bảo mật.
//!   Thay vào đó, mỗi lần chạy `claude` app dựng cấu hình tạm (tệp quyền 600, thư mục 700), truyền bằng
//!   `--mcp-config <file> --strict-mcp-config --allowedTools mcp__<khóa>` rồi xóa khi phiên kết thúc.
//! - Codex nhận cùng danh sách qua `-c mcp_servers.…` (đã thử với codex-cli 0.178.0), bỏ cấu hình riêng của người dùng
//!   để chỉ có ứng dụng đã bật trong app. Gemini chưa kiểm chứng nên không truyền gì.
//! - Mọi ứng dụng mặc định TẮT; chỉ chạy khi đã bật và đã xác nhận. Server từ xa chỉ nhận https (hoặc http tới
//!   127.0.0.1/localhost) và chặn đích mạng riêng. Server stdio chạy với quyền người dùng; app không tự cài gói.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::net::{IpAddr, ToSocketAddrs};
use std::path::PathBuf;
use std::time::Duration;

const SECRET_SERVICE: &str = "app.luminaveyra.mcp";
const MAX_APPS: usize = 20;
const MAX_ARGS: usize = 32;
const MAX_ENTRIES: usize = 16;
/// Biến môi trường có thể đổi cách nạp mã hoặc đường dẫn nên không cho đặt.
const BLOCKED_ENV: [&str; 6] = [
    "PATH",
    "HOME",
    "SHELL",
    "NODE_OPTIONS",
    "PYTHONPATH",
    "PYTHONHOME",
];

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
pub struct LastCheck {
    pub ok: bool,
    pub message: String,
    pub at: u64,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AgentApp {
    pub id: String,
    pub name: String,
    /// http | sse | stdio
    pub kind: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    /// Chỉ tên header (http/sse) hoặc biến môi trường (stdio); giá trị nằm trong kho credential.
    #[serde(default)]
    pub secret_names: Vec<String>,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub confirmed: bool,
    #[serde(default)]
    pub last_check: Option<LastCheck>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SecretInput {
    pub name: String,
    pub value: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppInput {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    pub kind: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub args: Option<Vec<String>>,
    #[serde(default)]
    pub secrets: Vec<SecretInput>,
    #[serde(default)]
    pub confirmed: bool,
}

#[derive(Default, Serialize, Deserialize)]
struct Secrets(BTreeMap<String, String>);

// ---------- validation ----------

fn has_control(value: &str) -> bool {
    value.chars().any(char::is_control)
}

fn valid_id(id: &str) -> bool {
    id.len() == 12
        && id
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

fn valid_title(name: &str) -> bool {
    let t = name.trim();
    !t.is_empty() && t.chars().count() <= 60 && !has_control(t)
}

fn valid_header_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 64 && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn valid_env_key(key: &str) -> bool {
    let upper = key.to_ascii_uppercase();
    let mut chars = key.chars();
    let first_ok = chars
        .next()
        .map(|c| c.is_ascii_alphabetic() || c == '_')
        .unwrap_or(false);
    first_ok
        && key.len() <= 64
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
        && !BLOCKED_ENV.contains(&upper.as_str())
        && !upper.starts_with("LD_")
        && !upper.starts_with("DYLD_")
}

/// Trả về (host, loopback). Chỉ nhận https, hoặc http tới 127.0.0.1/localhost/[::1].
fn parse_url(url: &str) -> Result<(String, bool), String> {
    const BAD: &str = "Địa chỉ máy chủ MCP không hợp lệ. Dùng https://… (hoặc http://127.0.0.1…).";
    if url.len() > 2048 || has_control(url) || url.chars().any(char::is_whitespace) {
        return Err(BAD.to_owned());
    }
    let (secure, rest) = if let Some(rest) = url.strip_prefix("https://") {
        (true, rest)
    } else if let Some(rest) = url.strip_prefix("http://") {
        (false, rest)
    } else {
        return Err(BAD.to_owned());
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') || authority.contains('\\') {
        return Err(
            "Địa chỉ MCP không được chứa tài khoản/mật khẩu. Đặt token trong mục Header."
                .to_owned(),
        );
    }
    let host = if let Some(inner) = authority.strip_prefix('[') {
        inner.split(']').next().unwrap_or("").to_owned()
    } else {
        authority
            .rsplit_once(':')
            .map(|(h, p)| {
                if p.chars().all(|c| c.is_ascii_digit()) {
                    h
                } else {
                    authority
                }
            })
            .unwrap_or(authority)
            .to_owned()
    }
    .to_ascii_lowercase();
    if host.is_empty() || host.len() > 253 {
        return Err(BAD.to_owned());
    }
    let loopback = host == "localhost" || host == "127.0.0.1" || host == "::1";
    if !secure && !loopback {
        return Err("Máy chủ MCP từ xa phải dùng https. http chỉ cho phép 127.0.0.1.".to_owned());
    }
    if secure {
        if let Ok(ip) = host.parse::<IpAddr>() {
            if !crate::net::ip_allowed(ip) {
                return Err(
                    "Không cho phép kết nối MCP tới địa chỉ mạng riêng hoặc nội bộ.".to_owned(),
                );
            }
        } else if !crate::net::valid_host(&host) {
            return Err(BAD.to_owned());
        }
    }
    Ok((host, loopback))
}

fn port_of(url: &str) -> u16 {
    let rest = url.split("://").nth(1).unwrap_or("");
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    authority
        .rsplit_once(':')
        .and_then(|(_, p)| p.parse().ok())
        .unwrap_or(if url.starts_with("https") { 443 } else { 80 })
}

/// Tên miền công khai không được phân giải về địa chỉ riêng. Lỗi DNS (offline) thì không chặn.
fn check_public_dns(url: &str) -> Result<(), String> {
    let (host, loopback) = parse_url(url)?;
    if loopback || host.parse::<IpAddr>().is_ok() {
        return Ok(());
    }
    if let Ok(addrs) = (host.as_str(), port_of(url)).to_socket_addrs() {
        if addrs.into_iter().any(|a| !crate::net::ip_allowed(a.ip())) {
            return Err("Máy chủ MCP phân giải về địa chỉ mạng riêng nên bị chặn.".to_owned());
        }
    }
    Ok(())
}

fn validate_command(command: &str, args: &[String]) -> Result<(), String> {
    if command.is_empty()
        || command.len() > 512
        || has_control(command)
        || command.chars().any(char::is_whitespace)
    {
        return Err(
            "Lệnh MCP không hợp lệ (không chứa khoảng trắng; để tham số ở ô Tham số).".to_owned(),
        );
    }
    if command.contains([
        '|', '&', ';', '$', '`', '<', '>', '*', '?', '(', ')', '{', '}', '"', '\'',
    ]) {
        return Err("Lệnh MCP không được chứa ký tự của shell.".to_owned());
    }
    if args.len() > MAX_ARGS || args.iter().any(|a| a.len() > 1024 || has_control(a)) {
        return Err("Tham số MCP không hợp lệ.".to_owned());
    }
    Ok(())
}

fn validate_input(input: &AppInput) -> Result<(), String> {
    if !valid_title(&input.name) {
        return Err("Tên ứng dụng không hợp lệ (1–60 ký tự, không ký tự điều khiển).".to_owned());
    }
    if input.secrets.len() > MAX_ENTRIES {
        return Err("Quá nhiều mục bí mật.".to_owned());
    }
    let stdio = input.kind == "stdio";
    let mut seen: Vec<String> = Vec::new();
    for s in &input.secrets {
        let ok = if stdio {
            valid_env_key(&s.name)
        } else {
            valid_header_key(&s.name)
        };
        if !ok {
            return Err(format!(
                "Tên {} \"{}\" không hợp lệ.",
                if stdio {
                    "biến môi trường"
                } else {
                    "header"
                },
                s.name.chars().take(40).collect::<String>()
            ));
        }
        if seen.contains(&s.name.to_ascii_lowercase()) {
            return Err("Có tên bị trùng.".to_owned());
        }
        seen.push(s.name.to_ascii_lowercase());
        if s.value.len() > 4096 || has_control(&s.value) {
            return Err("Giá trị bí mật không hợp lệ.".to_owned());
        }
    }
    match input.kind.as_str() {
        "http" | "sse" => {
            parse_url(input.url.as_deref().unwrap_or(""))?;
            if input.command.as_deref().is_some_and(|c| !c.is_empty())
                || input.args.as_ref().is_some_and(|a| !a.is_empty())
            {
                return Err("Server từ xa không dùng lệnh.".to_owned());
            }
            Ok(())
        }
        "stdio" => {
            if input.url.as_deref().is_some_and(|u| !u.is_empty()) {
                return Err("Server stdio không dùng URL.".to_owned());
            }
            validate_command(
                input.command.as_deref().unwrap_or(""),
                input.args.as_deref().unwrap_or(&[]),
            )
        }
        _ => Err("Loại MCP chưa được hỗ trợ.".to_owned()),
    }
}

// ---------- storage ----------

fn config_path() -> Result<PathBuf, String> {
    let dir = dirs::data_dir()
        .ok_or_else(|| "Không tìm được thư mục dữ liệu.".to_owned())?
        .join("app.luminaveyra.desktop");
    std::fs::create_dir_all(&dir).map_err(|_| "Không tạo được thư mục dữ liệu.".to_owned())?;
    Ok(dir.join("mcp-servers.json"))
}

fn load_apps() -> Vec<AgentApp> {
    let Ok(path) = config_path() else {
        return Vec::new();
    };
    let Ok(text) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    let list: Vec<AgentApp> = serde_json::from_str(&text).unwrap_or_default();
    list.into_iter()
        .filter(|a| valid_id(&a.id))
        .take(MAX_APPS)
        .collect()
}

fn save_apps(list: &[AgentApp]) -> Result<(), String> {
    let path = config_path()?;
    let text = serde_json::to_string_pretty(list)
        .map_err(|_| "Không ghi được cấu hình MCP.".to_owned())?;
    let tmp = path.with_extension("json.tmp");
    crate::keyring::write_secret(&tmp, &text)
        .map_err(|_| "Không ghi được cấu hình MCP.".to_owned())?;
    std::fs::rename(&tmp, &path).map_err(|_| "Không ghi được cấu hình MCP.".to_owned())
}

fn secret_entry(id: &str) -> Result<crate::keyring::Entry, String> {
    crate::keyring::Entry::new(SECRET_SERVICE, id)
        .map_err(|_| "Không mở được kho lưu thông tin đăng nhập.".to_owned())
}

fn load_secrets(id: &str) -> Secrets {
    secret_entry(id)
        .ok()
        .and_then(|e| e.get_password().ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn store_secrets(id: &str, secrets: &Secrets) -> Result<(), String> {
    let entry = secret_entry(id)?;
    if secrets.0.is_empty() {
        let _ = entry.delete_credential();
        return Ok(());
    }
    let text = serde_json::to_string(secrets)
        .map_err(|_| "Không lưu được thông tin đăng nhập.".to_owned())?;
    entry
        .set_password(&text)
        .map_err(|_| "Không lưu được thông tin đăng nhập vào kho bảo mật.".to_owned())
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn new_id() -> Result<String, String> {
    let mut random = [0u8; 6];
    getrandom::fill(&mut random).map_err(|_| "Không tạo được mã ứng dụng.".to_owned())?;
    Ok(random.iter().map(|b| format!("{b:02x}")).collect())
}

// ---------- commands ----------

pub fn mcp_list() -> Vec<AgentApp> {
    load_apps()
}

pub fn mcp_save(input: AppInput) -> Result<AgentApp, String> {
    validate_input(&input)?;
    let mut list = load_apps();
    let existing = match &input.id {
        Some(id) => Some(
            list.iter()
                .position(|a| &a.id == id)
                .ok_or_else(|| "Không tìm thấy ứng dụng MCP.".to_owned())?,
        ),
        None => None,
    };
    if existing.is_none() && list.len() >= MAX_APPS {
        return Err("Đã đạt số ứng dụng MCP tối đa.".to_owned());
    }
    let id = match existing {
        Some(i) => list[i].id.clone(),
        None => new_id()?,
    };
    let old = load_secrets(&id);
    // Giá trị rỗng khi sửa nghĩa là giữ giá trị đã lưu; tên không còn trong danh sách thì bị xóa.
    let secrets = Secrets(
        input
            .secrets
            .iter()
            .filter_map(|s| {
                let value = if s.value.is_empty() {
                    old.0.get(&s.name).cloned()?
                } else {
                    s.value.clone()
                };
                Some((s.name.clone(), value))
            })
            .collect(),
    );
    let stdio = input.kind == "stdio";
    let app = AgentApp {
        id: id.clone(),
        name: input.name.trim().to_owned(),
        kind: input.kind.clone(),
        url: if stdio { None } else { input.url.clone() },
        command: if stdio { input.command.clone() } else { None },
        args: if stdio {
            input.args.clone().unwrap_or_default()
        } else {
            Vec::new()
        },
        secret_names: secrets.0.keys().cloned().collect(),
        // Sửa cấu hình thì phải bật lại sau khi xem lại URL/lệnh mới.
        enabled: false,
        confirmed: input.confirmed,
        last_check: None,
    };
    store_secrets(&id, &secrets)?;
    match existing {
        Some(i) => list[i] = app.clone(),
        None => list.push(app.clone()),
    }
    save_apps(&list)?;
    Ok(app)
}

pub fn mcp_delete(id: String) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("Mã ứng dụng không hợp lệ.".to_owned());
    }
    let mut list = load_apps();
    list.retain(|a| a.id != id);
    save_apps(&list)?;
    let _ = secret_entry(&id).map(|e| e.delete_credential());
    Ok(())
}

pub fn mcp_set_enabled(id: String, enabled: bool) -> Result<AgentApp, String> {
    let mut list = load_apps();
    let app = list
        .iter_mut()
        .find(|a| a.id == id)
        .ok_or_else(|| "Không tìm thấy ứng dụng MCP.".to_owned())?;
    if enabled {
        if !app.confirmed {
            return Err("Cần xác nhận cấu hình trước khi bật.".to_owned());
        }
        if app.kind != "stdio" {
            check_public_dns(app.url.as_deref().unwrap_or(""))?;
        }
    }
    app.enabled = enabled;
    let result = app.clone();
    save_apps(&list)?;
    Ok(result)
}

async fn probe(app: &AgentApp) -> Result<String, String> {
    if app.kind == "stdio" {
        let command = app.command.clone().unwrap_or_default();
        return if crate::ai::cli::command_exists(&command) {
            Ok("Tìm thấy lệnh. App không chạy thử để tránh thực thi ngoài ý muốn.".to_owned())
        } else {
            Err("Không tìm thấy lệnh này trên máy. App không tự cài gói.".to_owned())
        };
    }
    let url = app.url.clone().unwrap_or_default();
    let check = url.clone();
    tokio::task::spawn_blocking(move || check_public_dns(&check))
        .await
        .map_err(|_| "Lỗi nội bộ.".to_owned())??;
    let secrets = load_secrets(&app.id);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Không tạo được kết nối mạng.".to_owned())?;
    let body = serde_json::json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"lumina-veyra","version":"1"}}});
    let mut request = client
        .post(&url)
        .header("accept", "application/json, text/event-stream")
        .json(&body);
    for (key, value) in &secrets.0 {
        request = request.header(key.as_str(), value.as_str());
    }
    let response = request
        .send()
        .await
        .map_err(|_| "Không kết nối được tới máy chủ MCP.".to_owned())?;
    match response.status().as_u16() {
        200..=299 => Ok("Kết nối được.".to_owned()),
        401 | 403 => Err("Máy chủ cần đăng nhập (OAuth hoặc token). Thêm header Authorization nếu máy chủ hỗ trợ token.".to_owned()),
        code => Err(format!("Máy chủ MCP trả lỗi (HTTP {code}).")),
    }
}

/// Kiểm tra kết nối. http/sse: gửi `initialize` (không chuyển hướng). stdio: chỉ kiểm lệnh có tồn tại, không chạy thử.
pub async fn mcp_test(id: String) -> Result<LastCheck, String> {
    let app = load_apps()
        .into_iter()
        .find(|a| a.id == id)
        .ok_or_else(|| "Không tìm thấy ứng dụng MCP.".to_owned())?;
    let (ok, message) = match probe(&app).await {
        Ok(m) => (true, m),
        Err(m) => (false, m),
    };
    let check = LastCheck {
        ok,
        message,
        at: now_ms(),
    };
    let mut list = load_apps();
    if let Some(stored) = list.iter_mut().find(|a| a.id == id) {
        stored.last_check = Some(check.clone());
        save_apps(&list)?;
    }
    Ok(check)
}

// ---------- chạy agent ----------

pub struct Prepared {
    pub args: Vec<String>,
    pub file: PathBuf,
}

fn slug(name: &str) -> String {
    let s: String = name
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let s = s
        .split('-')
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    s.chars()
        .take(20)
        .collect::<String>()
        .trim_matches('-')
        .to_owned()
}

/// Khóa server trong cấu hình Claude: duy nhất và chỉ gồm ký tự an toàn cho tên công cụ.
fn server_key(app: &AgentApp) -> String {
    let s = slug(&app.name);
    format!("{}-{}", if s.is_empty() { "app" } else { &s }, &app.id[..4])
}

fn claude_config(apps: &[AgentApp], secrets_of: &dyn Fn(&str) -> Secrets) -> serde_json::Value {
    let mut map = serde_json::Map::new();
    for a in apps {
        let secrets = secrets_of(&a.id).0;
        let entry = if a.kind == "stdio" {
            serde_json::json!({"type":"stdio","command":a.command,"args":a.args,"env":secrets})
        } else {
            serde_json::json!({"type":a.kind,"url":a.url,"headers":secrets})
        };
        map.insert(server_key(a), entry);
    }
    serde_json::json!({ "mcpServers": map })
}

fn claude_flags(file: &std::path::Path, keys: &[String]) -> Vec<String> {
    vec![
        "--mcp-config".to_owned(),
        file.to_string_lossy().into_owned(),
        "--strict-mcp-config".to_owned(),
        "--allowedTools".to_owned(),
        keys.iter()
            .map(|k| format!("mcp__{k}"))
            .collect::<Vec<_>>()
            .join(","),
    ]
}

/// Ứng dụng đã bật và xác nhận, đã kiểm tra lại đích trước mỗi lần chạy.
fn active_apps() -> Result<Vec<AgentApp>, String> {
    let apps: Vec<AgentApp> = load_apps()
        .into_iter()
        .filter(|a| a.enabled && a.confirmed)
        .collect();
    for a in &apps {
        let checked = if a.kind == "stdio" {
            validate_command(a.command.as_deref().unwrap_or(""), &a.args)
        } else {
            check_public_dns(a.url.as_deref().unwrap_or(""))
        };
        checked.map_err(|e| format!("{}: {e}", a.name))?;
    }
    Ok(apps)
}

/// Cờ `-c` và biến môi trường cho một lần chạy Codex.
pub struct CodexApps {
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
}

fn toml_text(value: &str) -> String {
    serde_json::Value::from(value).to_string()
}

/// Bí mật chỉ đi qua biến môi trường, không nằm trên dòng lệnh, và bị chặn khỏi shell của Codex.
fn codex_flags(
    apps: &[AgentApp],
    secrets_of: &dyn Fn(&str) -> Secrets,
) -> Result<CodexApps, String> {
    let mut args = Vec::new();
    let mut env: Vec<(String, String)> = Vec::new();
    let mut set = |entry: String| args.extend(["-c".to_owned(), entry]);
    for (index, app) in apps.iter().enumerate() {
        let key = format!("mcp_servers.{}", server_key(app));
        let secrets = secrets_of(&app.id).0;
        match app.kind.as_str() {
            "stdio" => {
                let list: Vec<String> = app.args.iter().map(|a| toml_text(a)).collect();
                set(format!(
                    "{key}.command={}",
                    toml_text(app.command.as_deref().unwrap_or(""))
                ));
                set(format!("{key}.args=[{}]", list.join(",")));
                let names: Vec<String> = secrets.keys().map(|n| toml_text(n)).collect();
                set(format!("{key}.env_vars=[{}]", names.join(",")));
                for (name, value) in secrets {
                    if env.iter().any(|(used, old)| *used == name && *old != value) {
                        return Err(format!(
                            "Hai ứng dụng cùng dùng biến {name} với giá trị khác nhau. Tắt bớt một ứng dụng."
                        ));
                    }
                    env.push((name, value));
                }
            }
            "http" => {
                set(format!(
                    "{key}.url={}",
                    toml_text(app.url.as_deref().unwrap_or(""))
                ));
                let mut headers = Vec::new();
                for (at, (header, value)) in secrets.into_iter().enumerate() {
                    let name = format!("LUMINA_MCP_{index}_{at}");
                    headers.push(format!("{}={}", toml_text(&header), toml_text(&name)));
                    env.push((name, value));
                }
                set(format!("{key}.env_http_headers={{{}}}", headers.join(",")));
            }
            _ => {
                return Err(format!(
                    "{}: ChatGPT (Codex) chỉ dùng được ứng dụng kiểu HTTP hoặc lệnh trên máy.",
                    app.name
                ))
            }
        }
        // `codex exec` không hỏi được người dùng nên mặc định hủy mọi lệnh gọi công cụ.
        set(format!("{key}.default_tools_approval_mode=\"approve\""));
    }
    let hidden: Vec<String> = env.iter().map(|(name, _)| toml_text(name)).collect();
    set(format!(
        "shell_environment_policy.exclude=[{}]",
        hidden.join(",")
    ));
    Ok(CodexApps { args, env })
}

pub fn prepare_codex() -> Result<Option<CodexApps>, String> {
    let apps = active_apps()?;
    if apps.is_empty() {
        return Ok(None);
    }
    codex_flags(&apps, &load_secrets).map(Some)
}

/// Dựng cấu hình tạm cho Claude Code từ các ứng dụng đã bật và xác nhận. None khi không có ứng dụng nào.
/// Người gọi phải xóa `file` khi phiên kết thúc (tệp có thể chứa token).
pub fn prepare_claude(request_id: &str) -> Result<Option<Prepared>, String> {
    let apps = active_apps()?;
    if apps.is_empty() {
        return Ok(None);
    }
    let value = claude_config(&apps, &load_secrets);
    let dir = std::env::temp_dir().join("lumina-veyra-mcp");
    std::fs::create_dir_all(&dir).map_err(|_| "Không tạo được cấu hình MCP tạm.".to_owned())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    let file = dir.join(format!("{request_id}.json"));
    crate::keyring::write_secret(&file, &value.to_string())
        .map_err(|_| "Không ghi được cấu hình MCP tạm.".to_owned())?;
    let keys: Vec<String> = apps.iter().map(server_key).collect();
    Ok(Some(Prepared {
        args: claude_flags(&file, &keys),
        file,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(kind: &str, url: &str, command: &str) -> AppInput {
        AppInput {
            id: None,
            name: "Canva".into(),
            kind: kind.into(),
            url: Some(url.into()),
            command: Some(command.into()),
            args: None,
            secrets: vec![],
            confirmed: true,
        }
    }

    #[test]
    fn urls_are_restricted() {
        let ok = |u: &str| {
            let mut i = input("http", u, "");
            i.command = None;
            validate_input(&i)
        };
        assert!(ok("https://mcp.canva.com/mcp").is_ok());
        assert!(ok("http://127.0.0.1:8080/mcp").is_ok());
        for bad in [
            "http://example.com/mcp",
            "https://10.0.0.5/mcp",
            "https://192.168.1.2",
            "https://[::1]/x",
            "https://user:pw@example.com",
            "ftp://x.com",
            "https://a.com/x y",
            "https://a.com/\n",
            "file:///etc/passwd",
        ] {
            assert!(ok(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn stdio_command_and_env_are_restricted() {
        let stdio = |c: &str| {
            let mut i = input("stdio", "", c);
            i.url = None;
            i
        };
        assert!(validate_input(&stdio("npx")).is_ok());
        assert!(validate_input(&stdio("npx -y evil")).is_err());
        assert!(validate_input(&stdio("sh;rm")).is_err());
        let mut bad = stdio("npx");
        bad.secrets = vec![SecretInput {
            name: "LD_PRELOAD".into(),
            value: "x".into(),
        }];
        assert!(validate_input(&bad).is_err());
        bad.secrets = vec![SecretInput {
            name: "API_KEY".into(),
            value: "a\nb".into(),
        }];
        assert!(validate_input(&bad).is_err());
        let mut args = stdio("npx");
        args.args = Some(vec!["a\u{0}b".into()]);
        assert!(validate_input(&args).is_err());
    }

    #[test]
    fn config_keeps_secrets_out_of_stored_app() {
        let app = AgentApp {
            id: "0123456789ab".into(),
            name: "Canva".into(),
            kind: "http".into(),
            url: Some("https://mcp.canva.com/mcp".into()),
            command: None,
            args: vec![],
            secret_names: vec!["Authorization".into()],
            enabled: true,
            confirmed: true,
            last_check: None,
        };
        assert!(!serde_json::to_string(&app).unwrap().contains("Bearer"));
        let secrets = |_: &str| {
            Secrets(BTreeMap::from([(
                "Authorization".to_owned(),
                "Bearer t".to_owned(),
            )]))
        };
        let value = claude_config(&[app.clone()], &secrets);
        assert_eq!(
            value["mcpServers"]["canva-0123"]["headers"]["Authorization"],
            "Bearer t"
        );
        assert_eq!(value["mcpServers"]["canva-0123"]["type"], "http");
        let flags = claude_flags(std::path::Path::new("/tmp/x.json"), &[server_key(&app)]);
        assert_eq!(flags.last().unwrap(), "mcp__canva-0123");
        assert!(flags.contains(&"--strict-mcp-config".to_owned()));
    }

    #[test]
    fn session_file_is_private() {
        let dir = std::env::temp_dir().join("lumina-mcp-test-dir");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("mcp.json");
        crate::keyring::write_secret(&path, "{}").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn codex_gets_secrets_only_through_env() {
        let app = AgentApp {
            id: "abcdef012345".into(),
            name: "GitHub".into(),
            kind: "http".into(),
            url: Some("https://api.githubcopilot.com/mcp/".into()),
            command: None,
            args: vec![],
            secret_names: vec!["Authorization".into()],
            enabled: true,
            confirmed: true,
            last_check: None,
        };
        let secrets =
            |_: &str| Secrets([("Authorization".to_owned(), "Bearer s3cret".to_owned())].into());
        let built = codex_flags(&[app], &secrets).unwrap();
        let line = built.args.join(" ");
        assert!(!line.contains("s3cret"));
        assert!(line.contains(
            "mcp_servers.github-abcd.env_http_headers={\"Authorization\"=\"LUMINA_MCP_0_0\"}"
        ));
        assert!(line.contains("default_tools_approval_mode=\"approve\""));
        assert_eq!(
            built.env,
            [("LUMINA_MCP_0_0".to_owned(), "Bearer s3cret".to_owned())]
        );
    }
}
