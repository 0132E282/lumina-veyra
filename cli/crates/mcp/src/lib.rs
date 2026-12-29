//! App-managed read-only shopping tools shared by every AI provider.
use lumina_protocol::response_error;
use lumina_protocol::response_ok;
use lumina_protocol::response_serialized;
use lumina_protocol::Request;
use lumina_protocol::Response;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::{collections::HashMap, fs, path::PathBuf, sync::OnceLock};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout, Command as TokioCommand},
    time::{timeout, Duration},
};

const PLAYWRIGHT_MCP: &str = "@playwright/mcp@0.0.88";
const MAX_RESPONSE_BYTES: usize = 1_000_000;
const MAX_NETWORK_REQUESTS: usize = 30;
const MAX_PRODUCTS: usize = 24;

#[derive(Clone, Copy)]
struct Shop {
    id: &'static str,
    home: &'static str,
    search: &'static str,
    key: &'static str,
    domain: &'static str,
}

fn shops() -> &'static [Shop; 3] {
    static SHOPS: std::sync::OnceLock<[Shop; 3]> = std::sync::OnceLock::new();
    SHOPS.get_or_init(|| {
        [
            Shop {
                id: "shopee",
                home: lumina_config::urls().shopee_home.as_str(),
                search: lumina_config::urls().shopee_search.as_str(),
                key: "keyword",
                domain: "shopee.vn",
            },
            Shop {
                id: "tiktok",
                home: lumina_config::urls().tiktok_home.as_str(),
                search: lumina_config::urls().tiktok_search.as_str(),
                key: "q",
                domain: "tiktok.com",
            },
            Shop {
                id: "tiktokshop",
                home: lumina_config::urls().tiktok_shop_home.as_str(),
                search: lumina_config::urls().tiktok_shop_search.as_str(),
                key: "q",
                domain: "tiktok.com",
            },
        ]
    })
}

const MCP_PROTOCOL: &str = "2025-06-18";
const MCP_TIMEOUT: Duration = Duration::from_secs(90);
const SEARCH_TIMEOUT: Duration = Duration::from_secs(90);
const MAX_MCP_LINE_BYTES: usize = 2_000_000;

struct Client {
    child: Child,
    _profile_lock: fs::File,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next_id: u64,
}

impl Client {
    async fn send(&mut self, message: Value) -> Result<(), String> {
        let mut line = serde_json::to_vec(&message)
            .map_err(|_| "Không tạo được thông điệp MCP.".to_owned())?;
        line.push(b'\n');
        self.stdin
            .write_all(&line)
            .await
            .map_err(|_| "Mất kết nối với MCP Playwright.".to_owned())?;
        self.stdin
            .flush()
            .await
            .map_err(|_| "Mất kết nối với MCP Playwright.".to_owned())
    }

    async fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        if self
            .child
            .try_wait()
            .map_err(|_| "Không kiểm tra được MCP Playwright.".to_owned())?
            .is_some()
        {
            return Err("MCP Playwright đã dừng.".to_owned());
        }
        let id = self.next_id;
        self.next_id = self.next_id.wrapping_add(1).max(1);
        self.send(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))
            .await?;
        loop {
            let mut line = Vec::new();
            let size = timeout(MCP_TIMEOUT, self.stdout.read_until(b'\n', &mut line))
                .await
                .map_err(|_| "MCP Playwright quá thời gian phản hồi.".to_owned())?
                .map_err(|_| "Không đọc được phản hồi từ MCP Playwright.".to_owned())?;
            if size == 0 || size > MAX_MCP_LINE_BYTES {
                return Err("Phản hồi MCP Playwright không hợp lệ.".to_owned());
            }
            let Ok(message) = serde_json::from_slice::<Value>(&line) else {
                return Err("Phản hồi MCP Playwright không hợp lệ.".to_owned());
            };
            if message.get("id").and_then(Value::as_u64) != Some(id) {
                continue;
            }
            if message.get("error").is_some_and(|error| !error.is_null()) {
                return Err("MCP Playwright từ chối thao tác.".to_owned());
            }
            return message
                .get("result")
                .cloned()
                .ok_or_else(|| "MCP Playwright không trả dữ liệu.".to_owned());
        }
    }

    async fn notify(&mut self, method: &str) -> Result<(), String> {
        self.send(json!({ "jsonrpc": "2.0", "method": method }))
            .await
    }

    async fn initialize(&mut self) -> Result<(), String> {
        let result = self
            .request(
                "initialize",
                json!({
                    "protocolVersion": MCP_PROTOCOL,
                    "capabilities": {},
                    "clientInfo": { "name": "Lumina Veyra", "version": env!("CARGO_PKG_VERSION") }
                }),
            )
            .await?;
        if result["protocolVersion"].as_str().is_none() {
            return Err("MCP Playwright không xác nhận phiên bản giao thức.".to_owned());
        }
        self.notify("notifications/initialized").await
    }

    async fn call_tool(&mut self, name: &str, arguments: Value) -> Result<String, String> {
        let result = self
            .request(
                "tools/call",
                json!({ "name": name, "arguments": arguments }),
            )
            .await?;
        if result["isError"] == true {
            return Err("MCP Playwright báo thao tác trình duyệt không thành công.".to_owned());
        }
        let text = result["content"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|item| item["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n");
        Ok(text)
    }
}

fn clients() -> &'static tokio::sync::Mutex<HashMap<ProfileKey, Client>> {
    static CLIENTS: OnceLock<tokio::sync::Mutex<HashMap<ProfileKey, Client>>> = OnceLock::new();
    CLIENTS.get_or_init(|| tokio::sync::Mutex::new(HashMap::new()))
}

fn shop(id: &str) -> Result<Shop, String> {
    shops()
        .iter()
        .copied()
        .find(|shop| shop.id == id)
        .ok_or_else(|| "MCP chưa hỗ trợ sàn này.".to_owned())
}

#[derive(Clone, Hash, PartialEq, Eq)]
struct ProfileKey {
    shop: &'static str,
    account: Option<String>,
}

impl ProfileKey {
    fn new(shop: Shop, account: Option<&str>) -> Result<Self, String> {
        if shop.id == "shopee" {
            if account.is_some() {
                return Err("Shopee dùng hồ sơ trình duyệt theo sàn.".into());
            }
            return Ok(Self {
                shop: shop.id,
                account: None,
            });
        }
        let account = account
            .filter(|id| lumina_accounts::account_slot::lowercase_hex_id(id))
            .ok_or("Hãy chọn một hồ sơ tài khoản hợp lệ.")?;
        Ok(Self {
            shop: shop.id,
            account: Some(account.to_owned()),
        })
    }

    fn paths(&self) -> Result<(PathBuf, PathBuf), String> {
        let mut parent = lumina_common::host::app_local_data_dir()?.join("mcp-browser");
        private_dir(&parent)?;
        let name = if let Some(account) = self.account.as_deref() {
            // Keep account profiles outside the old shared Chromium user-data directory.
            parent.push("accounts");
            private_dir(&parent)?;
            parent.push(self.shop);
            private_dir(&parent)?;
            account
        } else {
            self.shop
        };
        Ok((parent.join(name), parent.join(format!("{name}.lock"))))
    }
}

fn private_dir(path: &std::path::Path) -> Result<(), String> {
    fs::create_dir_all(path).map_err(|_| "Không tạo được hồ sơ trình duyệt MCP.")?;
    if !fs::symlink_metadata(path)
        .map_err(|_| "Không kiểm tra được hồ sơ trình duyệt MCP.")?
        .is_dir()
    {
        return Err("Hồ sơ trình duyệt MCP không an toàn.".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))
            .map_err(|_| "Không bảo vệ được hồ sơ trình duyệt MCP.")?;
    }
    Ok(())
}

fn lock_profile(path: &std::path::Path) -> Result<fs::File, String> {
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path)
        .map_err(|_| "Không mở được khóa hồ sơ MCP.")?;
    fs2::FileExt::try_lock_exclusive(&lock)
        .map_err(|_| "Hồ sơ này đang được một tiến trình Lumina khác sử dụng.")?;
    Ok(lock)
}

fn npx_path() -> Result<PathBuf, String> {
    lumina_providers::cli::search_dirs()
        .into_iter()
        .map(|directory| directory.join(if cfg!(windows) { "npx.cmd" } else { "npx" }))
        .find(|path| lumina_providers::cli::is_executable(path))
        .ok_or_else(|| "Cần cài Node.js và npm để chạy MCP Playwright.".to_owned())
}

async fn start_client(key: &ProfileKey) -> Result<Client, String> {
    let (profile, lock_path) = key.paths()?;
    let lock = lock_profile(&lock_path)?;
    private_dir(&profile)?;
    let npx = npx_path()?;
    let mut command = TokioCommand::new(npx);
    command
        .args([
            "--prefer-offline",
            "--yes",
            PLAYWRIGHT_MCP,
            "--browser",
            "chrome",
            "--codegen",
            "none",
            "--snapshot-mode",
            "none",
        ])
        .args(if key.shop == "shopee" {
            &["--caps", "network"][..]
        } else {
            &[]
        })
        .arg("--user-data-dir")
        .arg(profile)
        .env("PLAYWRIGHT_MCP_HEADLESS", "false")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    let mut child = command
        .spawn()
        .map_err(|_| "Không khởi động được MCP Playwright.".to_owned())?;
    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Không mở được kênh gửi MCP.".to_owned())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Không mở được kênh nhận MCP.".to_owned())?;
    let mut client = Client {
        child,
        _profile_lock: lock,
        stdin,
        stdout: BufReader::new(stdout),
        next_id: 1,
    };
    client.initialize().await?;
    Ok(client)
}

async fn ensure_client<'a>(
    key: &ProfileKey,
    clients: &'a mut HashMap<ProfileKey, Client>,
) -> Result<&'a mut Client, String> {
    let alive = clients
        .get_mut(key)
        .is_some_and(|client| client.child.try_wait().is_ok_and(|status| status.is_none()));
    if !alive {
        clients.remove(key);
        clients.insert(key.clone(), start_client(key).await?);
    }
    clients
        .get_mut(key)
        .ok_or_else(|| "Không mở được phiên MCP.".to_owned())
}

async fn call(client: &mut Client, name: &str, arguments: Value) -> Result<String, String> {
    client.call_tool(name, arguments).await
}

fn search_url(shop: Shop, query: &str) -> Result<String, String> {
    let query: String = query
        .chars()
        .filter(|character| !character.is_control())
        .take(100)
        .collect();
    if query.trim().is_empty() {
        return Err("Nhập tên sản phẩm cần tìm.".to_owned());
    }
    reqwest::Url::parse_with_params(shop.search, [(shop.key, query)])
        .map(String::from)
        .map_err(|_| "Từ khóa tìm sản phẩm không hợp lệ.".to_owned())
}

fn safe_url(shop: Shop, candidate: &str) -> Option<String> {
    let url = reqwest::Url::parse(candidate).ok()?;
    let host = url.host_str()?.to_ascii_lowercase();
    if !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.scheme() != "https"
        || !(host == shop.domain || host.ends_with(&format!(".{}", shop.domain)))
    {
        return None;
    }
    Some(url.to_string())
}

fn request_rows(text: &str, shop: Shop) -> Vec<(u64, String)> {
    let mut rows = Vec::new();
    for line in text.lines().take(1000) {
        let mut parts = line.split_whitespace();
        let Some(index) = parts
            .next()
            .and_then(|part| part.trim_end_matches('.').parse().ok())
        else {
            continue;
        };
        let Some(url) = parts
            .find(|part| part.starts_with("https://"))
            .and_then(|url| safe_url(shop, url))
        else {
            continue;
        };
        let lower = url.to_ascii_lowercase();
        if [".js", ".css", ".png", ".jpg", ".webp", ".woff", ".svg"]
            .iter()
            .any(|ext| lower.contains(ext))
        {
            continue;
        }
        rows.push((index, url));
        if rows.len() == MAX_NETWORK_REQUESTS {
            break;
        }
    }
    rows
}

fn json_body(text: &str) -> Option<Value> {
    let trimmed = text.trim();
    if trimmed.len() > MAX_RESPONSE_BYTES {
        return None;
    }
    if let Ok(value) = serde_json::from_str(trimmed) {
        return Some(value);
    }
    let start = trimmed.find(['{', '['])?;
    let end = trimmed.rfind(['}', ']'])?;
    serde_json::from_str(trimmed.get(start..=end)?).ok()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Product {
    name: String,
    price: Option<String>,
    link: String,
    shop: &'static str,
    source: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    account_id: Option<String>,
    observed_at: u64,
    shop: &'static str,
    query: String,
    source: &'static str,
    fallback_url: String,
    products: Vec<Product>,
}

fn key_matches(key: &str, aliases: &[&str]) -> bool {
    let normalized: String = key
        .chars()
        .filter(|character| character.is_ascii_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect();
    aliases.iter().any(|alias| normalized == *alias)
}

fn string_field(object: &Map<String, Value>, aliases: &[&str]) -> Option<String> {
    object.iter().find_map(|(key, value)| {
        if !key_matches(key, aliases) {
            return None;
        }
        match value {
            Value::String(text) if !text.trim().is_empty() && text.chars().count() <= 500 => {
                Some(text.trim().to_owned())
            }
            Value::Number(number) => Some(number.to_string()),
            _ => None,
        }
    })
}

fn collect_product(object: &Map<String, Value>, shop: Shop, output: &mut Vec<Product>) {
    let name = string_field(
        object,
        &[
            "name",
            "title",
            "productname",
            "itemname",
            "producttitle",
            "goodsname",
        ],
    );
    let price = string_field(
        object,
        &[
            "price",
            "saleprice",
            "finalprice",
            "currentprice",
            "discountprice",
        ],
    );
    let link = string_field(
        object,
        &[
            "url",
            "producturl",
            "product_url",
            "shareurl",
            "link",
            "href",
        ],
    )
    .and_then(|link| safe_url(shop, &link));
    if let (Some(name), Some(link)) = (name, link) {
        if !output.iter().any(|product| product.link == link) {
            output.push(Product {
                name,
                price,
                link,
                shop: shop.id,
                source: "Network API",
            });
        }
    }
}

fn products_in(value: &Value, shop: Shop, output: &mut Vec<Product>, depth: usize) {
    if depth > 24 || output.len() >= MAX_PRODUCTS {
        return;
    }
    match value {
        Value::Object(object) => {
            collect_product(object, shop, output);
            for nested in object.values() {
                products_in(nested, shop, output, depth + 1);
            }
        }
        Value::Array(items) => {
            for item in items.iter().take(500) {
                products_in(item, shop, output, depth + 1);
            }
        }
        _ => {}
    }
}

fn parse_request_indices(text: &str, shop: Shop) -> Vec<(u64, String)> {
    request_rows(text, shop)
}

fn valid_product_path<'a>(host: &str, parts: impl Iterator<Item = &'a str>) -> bool {
    let parts: Vec<_> = parts.collect();
    let numeric =
        |id: &str| !id.is_empty() && id.len() <= 24 && id.bytes().all(|b| b.is_ascii_digit());
    match (host, parts.as_slice()) {
        ("shop.tiktok.com", ["view", "product", id]) => numeric(id),
        ("shop.tiktok.com", [region, "pdp", slug, id]) => {
            region.len() == 2
                && region.bytes().all(|b| b.is_ascii_lowercase())
                && !slug.is_empty()
                && numeric(id)
        }
        ("www.tiktok.com", ["shop", "pdp", slug, id]) => !slug.is_empty() && numeric(id),
        ("www.tiktok.com", ["shop", "pdp", id]) => numeric(id),
        _ => false,
    }
}

fn product_link(candidate: &str) -> Option<String> {
    let mut url = reqwest::Url::parse(candidate).ok()?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return None;
    }
    if !valid_product_path(url.host_str()?, url.path_segments()?) {
        return None;
    }
    url.set_query(None);
    url.set_fragment(None);
    Some(url.into())
}

fn open_url(shop: Shop, target: Option<&str>) -> Result<String, String> {
    let Some(target) = target else {
        return Ok(shop.home.to_owned());
    };
    if shop.id != "shopee" {
        if let Some(link) = product_link(target) {
            return Ok(link);
        }
    }
    if let Ok(url) = reqwest::Url::parse(target) {
        if url.origin().ascii_serialization() + url.path() == shop.search
            && url.username().is_empty()
            && url.password().is_none()
        {
            if let Some((_, query)) = url.query_pairs().find(|(key, _)| key == shop.key) {
                return search_url(shop, &query);
            }
        }
    }
    Err("Liên kết không phải trang tìm kiếm hoặc sản phẩm được hỗ trợ.".into())
}

pub async fn open(
    shop_id: &str,
    account: Option<&str>,
    target: Option<&str>,
) -> Result<Value, String> {
    let shop = shop(shop_id)?;
    let key = ProfileKey::new(shop, account)?;
    let url = open_url(shop, target)?;
    let mut clients = clients().lock().await;
    let client = ensure_client(&key, &mut clients).await?;
    call(client, "browser_navigate", json!({ "url": url })).await?;
    Ok(json!({ "shop": shop.id, "accountId": key.account, "opened": true }))
}

fn remove_closed_profile(profile: &std::path::Path) -> Result<(), String> {
    if fs::symlink_metadata(profile.join("SingletonLock")).is_ok() {
        return Err("Hãy đóng trình duyệt đang sử dụng hồ sơ này trước khi đăng xuất.".into());
    }
    match fs::remove_dir_all(profile) {
        Ok(()) => (),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
        Err(_) => return Err("Không xóa được phiên đăng nhập của hồ sơ này.".into()),
    }
    Ok(())
}

pub async fn logout(shop_id: &str, account: &str) -> Result<Value, String> {
    let shop = shop(shop_id)?;
    let key = ProfileKey::new(shop, Some(account))?;
    let (profile, lock_path) = key.paths()?;
    let mut clients = clients().lock().await;
    let _lock = if let Some(client) = clients.get_mut(&key) {
        if client
            .child
            .try_wait()
            .map_err(|_| "Không kiểm tra được MCP Playwright.")?
            .is_none()
        {
            call(client, "browser_close", json!({})).await?;
        }
        let Client {
            mut child,
            stdin,
            _profile_lock: lock,
            ..
        } = clients.remove(&key).ok_or("Không tìm thấy phiên MCP.")?;
        drop(stdin);
        timeout(Duration::from_secs(10), child.wait())
            .await
            .map_err(|_| "Trình duyệt chưa đóng.")?
            .map_err(|_| "Không đóng được trình duyệt.")?;
        lock
    } else {
        lock_profile(&lock_path)?
    };
    remove_closed_profile(&profile)?;
    Ok(json!({ "shop": shop.id, "accountId": account, "loggedOut": true }))
}

pub async fn search(
    shop_id: &str,
    account: Option<&str>,
    query: &str,
) -> Result<SearchResult, String> {
    let shop = shop(shop_id)?;
    let key = ProfileKey::new(shop, account)?;
    let fallback_url = search_url(shop, query)?;
    let mut products = Vec::new();
    if shop.id == "shopee" {
        let mut clients = clients().lock().await;
        let client = ensure_client(&key, &mut clients).await?;
        products = timeout(SEARCH_TIMEOUT, shopee_products(client, shop, &fallback_url))
            .await
            .map_err(|_| "Tìm sản phẩm quá thời gian cho phép.".to_owned())??;
    }
    Ok(SearchResult {
        account_id: key.account,
        observed_at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| "Thời gian hệ thống không hợp lệ.")?
            .as_millis() as u64,
        shop: shop.id,
        query: query.chars().take(100).collect(),
        source: if products.is_empty() {
            "search-link"
        } else {
            "network-api"
        },
        fallback_url,
        products,
    })
}

async fn shopee_products(
    client: &mut Client,
    shop: Shop,
    url: &str,
) -> Result<Vec<Product>, String> {
    call(client, "browser_navigate", json!({ "url": url })).await?;
    call(client, "browser_wait_for", json!({ "time": 2 })).await?;
    let mut products = Vec::new();
    let requests = call(
        client,
        "browser_network_requests",
        json!({ "static": false, "filter": "api|search|product|item|goods" }),
    )
    .await?;

    for (index, _url) in parse_request_indices(&requests, shop) {
        let body = call(
            client,
            "browser_network_request",
            json!({ "index": index, "part": "response-body" }),
        )
        .await?;
        let Some(payload) = json_body(&body) else {
            continue;
        };
        products_in(&payload, shop, &mut products, 0);
        if products.len() >= MAX_PRODUCTS {
            break;
        }
    }
    Ok(products)
}

pub async fn handle_shop_mcp_logout(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let (Some(shop), Some(account)) = (input["shop"].as_str(), input["accountId"].as_str()) else {
        return response_error(
            request_id,
            "INVALID_INPUT",
            "Yêu cầu đăng xuất không hợp lệ.",
        );
    };
    match logout(shop, account).await {
        Ok(data) => response_ok(request_id, data),
        Err(message) => response_error(request_id, "CAPABILITY_UNAVAILABLE", message),
    }
}

pub async fn handle_shop_mcp_open(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let Some(shop) = input.get("shop").and_then(Value::as_str) else {
        return response_error(request_id, "INVALID_INPUT", "Sàn mua sắm không hợp lệ.");
    };
    match open(shop, input["accountId"].as_str(), input["url"].as_str()).await {
        Ok(data) => response_ok(request_id, data),
        Err(message) => response_error(request_id, "CAPABILITY_UNAVAILABLE", message),
    }
}

pub async fn handle_shop_products_search(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let (Some(shop), Some(query)) = (
        input.get("shop").and_then(Value::as_str),
        input.get("query").and_then(Value::as_str),
    ) else {
        return response_error(
            request_id,
            "INVALID_INPUT",
            "Yêu cầu tìm sản phẩm không hợp lệ.",
        );
    };
    match search(shop, input["accountId"].as_str(), query).await {
        Ok(data) => response_serialized(request_id, data),
        Err(message) => response_error(request_id, "CAPABILITY_UNAVAILABLE", message),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tiktok_profiles_require_separate_stable_account_keys() {
        let account = "0123456789abcdef0123456789abcdef";
        let shop_account = ProfileKey::new(shop("tiktokshop").unwrap(), Some(account)).unwrap();
        let social = shop("tiktok").unwrap();
        let social_account = ProfileKey::new(social, Some(account)).unwrap();
        assert!(shop_account != social_account);
        assert!(ProfileKey::new(social, Some("../other")).is_err());
        assert!(ProfileKey::new(social, None).is_err());
        assert!(ProfileKey::new(shop("shopee").unwrap(), None).is_ok());
    }

    #[tokio::test]
    async fn unverified_tiktok_discovery_returns_only_a_scoped_search_link() {
        let account = "0123456789abcdef0123456789abcdef";
        for (platform, expected_url) in [
            ("tiktok", "https://www.tiktok.com/search?q=tai+nghe"),
            ("tiktokshop", "https://shop.tiktok.com/vn/s?q=tai+nghe"),
        ] {
            let result = search(platform, Some(account), "tai nghe").await.unwrap();
            assert_eq!(result.source, "search-link");
            assert_eq!(result.fallback_url, expected_url);
            assert_eq!(result.shop, platform);
            assert_eq!(result.account_id.as_deref(), Some(account));
            assert!(result.products.is_empty());
            assert!(search(platform, None, "tai nghe").await.is_err());
        }
        assert!(logout("shopee", account).await.is_err());
    }

    #[test]
    fn tiktok_handoff_only_opens_product_or_current_platform_search() {
        let shop = shop("tiktokshop").unwrap();
        let target = "https://shop.tiktok.com/view/product/123";
        assert_eq!(
            open_url(shop, Some(&format!("{target}?track=abc#x"))).unwrap(),
            target
        );
        assert_eq!(
            open_url(
                shop,
                Some("https://shop.tiktok.com/vn/s?q=tai+nghe&token=x")
            )
            .unwrap(),
            "https://shop.tiktok.com/vn/s?q=tai+nghe"
        );
        for target in [
            "https://shop.tiktok.com/checkout",
            "https://example.org/view/product/123",
            "https://user@shop.tiktok.com/view/product/123",
            "https://www.tiktok.com/search?q=x",
        ] {
            assert!(open_url(shop, Some(target)).is_err());
        }
    }

    #[test]
    fn only_shop_product_urls_are_accepted() {
        let shopee = shop("shopee").unwrap();
        assert!(safe_url(shopee, "https://shopee.vn/product/1").is_some());
        assert!(safe_url(shopee, "http://shopee.vn/product/1").is_none());
        assert!(safe_url(shopee, "https://evil.example/product/1").is_none());
    }

    #[test]
    fn normalizes_only_explicit_product_fields_from_json() {
        let payload = json!({ "data": { "products": [{
            "productName": "Tai nghe", "price": 259000, "productUrl": "https://shopee.vn/product/1"
        }] } });
        let mut found = Vec::new();
        products_in(&payload, shop("shopee").unwrap(), &mut found, 0);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "Tai nghe");
        assert_eq!(found[0].price.as_deref(), Some("259000"));
    }

    #[test]
    fn ignores_network_rows_outside_shop_domain() {
        let rows = request_rows(
            "1. GET https://ads.example/api/product\n2. GET https://shopee.vn/api/v4/search",
            shop("shopee").unwrap(),
        );
        assert_eq!(rows.len(), 1);
        assert!(rows[0].1.starts_with("https://shopee.vn/"));
    }
}
