//! App-managed read-only shopping tools shared by every AI provider.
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

const SHOPS: [Shop; 2] = [
    Shop {
        id: "shopee",
        home: "https://shopee.vn/",
        search: "https://shopee.vn/search",
        key: "keyword",
        domain: "shopee.vn",
    },
    Shop {
        id: "tiktokshop",
        home: "https://www.tiktok.com/shop",
        search: "https://www.tiktok.com/search",
        key: "q",
        domain: "tiktok.com",
    },
];

const MCP_PROTOCOL: &str = "2025-06-18";
const MCP_TIMEOUT: Duration = Duration::from_secs(90);
const SEARCH_TIMEOUT: Duration = Duration::from_secs(90);
const MAX_MCP_LINE_BYTES: usize = 2_000_000;

struct Client {
    child: Child,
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

fn clients() -> &'static tokio::sync::Mutex<HashMap<&'static str, Client>> {
    static CLIENTS: OnceLock<tokio::sync::Mutex<HashMap<&'static str, Client>>> = OnceLock::new();
    CLIENTS.get_or_init(|| tokio::sync::Mutex::new(HashMap::new()))
}

fn shop(id: &str) -> Result<Shop, String> {
    SHOPS
        .iter()
        .copied()
        .find(|shop| shop.id == id)
        .ok_or_else(|| "MCP chưa hỗ trợ sàn này.".to_owned())
}

fn profile_dir(shop: Shop) -> Result<PathBuf, String> {
    let path = crate::host::app_local_data_dir()?
        .join("mcp-browser")
        .join(shop.id);
    fs::create_dir_all(&path).map_err(|_| "Không tạo được hồ sơ trình duyệt MCP.".to_owned())?;
    let metadata = fs::symlink_metadata(&path)
        .map_err(|_| "Không kiểm tra được hồ sơ trình duyệt MCP.".to_owned())?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("Hồ sơ trình duyệt MCP không an toàn.".to_owned());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700))
            .map_err(|_| "Không bảo vệ được hồ sơ trình duyệt MCP.".to_owned())?;
    }
    Ok(path)
}

fn npx_path() -> Result<PathBuf, String> {
    crate::ai::cli::search_dirs()
        .into_iter()
        .map(|directory| directory.join(if cfg!(windows) { "npx.cmd" } else { "npx" }))
        .find(|path| crate::ai::cli::is_executable(path))
        .ok_or_else(|| "Cần cài Node.js và npm để chạy MCP Playwright.".to_owned())
}

async fn start_client(shop: Shop) -> Result<Client, String> {
    let profile = profile_dir(shop)?;
    let npx = npx_path()?;
    let mut command = TokioCommand::new(npx);
    command
        .args([
            "--yes",
            PLAYWRIGHT_MCP,
            "--browser",
            "chrome",
            "--caps",
            "network",
        ])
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
        stdin,
        stdout: BufReader::new(stdout),
        next_id: 1,
    };
    client.initialize().await?;
    Ok(client)
}

async fn ensure_client<'a>(
    shop: Shop,
    clients: &'a mut HashMap<&'static str, Client>,
) -> Result<&'a mut Client, String> {
    let alive = clients
        .get_mut(shop.id)
        .is_some_and(|client| client.child.try_wait().is_ok_and(|status| status.is_none()));
    if !alive {
        clients.remove(shop.id);
        clients.insert(shop.id, start_client(shop).await?);
    }
    clients
        .get_mut(shop.id)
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
    if url.scheme() != "https"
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

fn products_in(value: &Value, shop: Shop, output: &mut Vec<Product>, depth: usize) {
    if depth > 24 || output.len() >= MAX_PRODUCTS {
        return;
    }
    match value {
        Value::Object(object) => {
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
            if let (Some(name), Some(link)) = (name.clone(), link) {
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

pub async fn open(shop_id: &str) -> Result<Value, String> {
    let shop = shop(shop_id)?;
    let mut clients = clients().lock().await;
    let client = ensure_client(shop, &mut clients).await?;
    call(client, "browser_navigate", json!({ "url": shop.home })).await?;
    Ok(json!({ "shop": shop.id, "opened": true }))
}

pub async fn search(shop_id: &str, query: &str) -> Result<SearchResult, String> {
    let shop = shop(shop_id)?;
    let fallback_url = search_url(shop, query)?;
    let mut clients = clients().lock().await;
    let client = ensure_client(shop, &mut clients).await?;
    timeout(
        SEARCH_TIMEOUT,
        search_with_client(client, shop, query, fallback_url),
    )
    .await
    .map_err(|_| "Tìm sản phẩm quá thời gian cho phép.".to_owned())?
}

async fn search_with_client(
    client: &mut Client,
    shop: Shop,
    query: &str,
    fallback_url: String,
) -> Result<SearchResult, String> {
    call(client, "browser_navigate", json!({ "url": &fallback_url })).await?;
    call(client, "browser_wait_for", json!({ "time": 2 })).await?;
    let requests = call(
        client,
        "browser_network_requests",
        json!({ "static": false, "filter": "api|search|product|item|goods" }),
    )
    .await?;
    let mut products = Vec::new();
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
    products.truncate(MAX_PRODUCTS);
    Ok(SearchResult {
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

#[cfg(test)]
mod tests {
    use super::*;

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
