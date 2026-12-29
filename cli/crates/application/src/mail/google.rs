//! Google sign-in for the Mail channel. OAuth 2.0 in the system browser (loopback redirect + PKCE); IMAP and SMTP then
//! authenticate with XOAUTH2, so no password is typed or stored. Only the refresh token (and the Client ID/secret the user
//! created in Google Cloud) is kept, in the OS keychain; access tokens live in memory for under an hour.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const KEYCHAIN_SERVICE: &str = "lumina-veyra-mail-google";
const SCOPE: &str = "https://mail.google.com/ openid email profile";
pub const WAIT_FOR_USER: Duration = Duration::from_secs(180);

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    client_id: String,
    client_secret: String,
    refresh_token: String,
}

/// Who signed in: the address plus the display name and a small copy of the photo (as a data URL; the webview may not load remote images).
pub struct GoogleProfile {
    pub email: String,
    pub name: String,
    pub picture: String,
}

static CANCEL: Mutex<Option<tokio::sync::oneshot::Sender<()>>> = Mutex::new(None);

/// Stops a sign-in that is waiting for the browser.
pub fn cancel() {
    if let Ok(mut slot) = CANCEL.lock() {
        if let Some(tx) = slot.take() {
            let _ = tx.send(());
        }
    }
}

pub fn claims(token: &str) -> Option<serde_json::Value> {
    let payload = URL_SAFE_NO_PAD.decode(token.split('.').nth(1)?).ok()?;
    serde_json::from_slice(&payload).ok()
}

/// `picture` URLs of Google accounts end in a size option (`=s96-c`); ask for a small square and keep only Google's own image hosts.
fn small_picture_url(url: &str) -> Option<String> {
    let parsed = reqwest::Url::parse(url).ok()?;
    let host = parsed.host_str()?;
    if parsed.scheme() != "https"
        || !(host == "googleusercontent.com" || host.ends_with(".googleusercontent.com"))
    {
        return None;
    }
    let base = url.rsplit_once("=s").map(|(head, _)| head).unwrap_or(url);
    Some(format!("{base}=s96-c"))
}

pub async fn fetch_picture(url: &str) -> String {
    let Some(url) = small_picture_url(url) else {
        return String::new();
    };
    let Ok(client) = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
    else {
        return String::new();
    };
    let Ok(response) = client.get(url).send().await else {
        return String::new();
    };
    if !response.status().is_success() {
        return String::new();
    }
    let kind = response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_owned();
    if !["image/jpeg", "image/png", "image/webp"].contains(&kind.as_str()) {
        return String::new();
    }
    match response.bytes().await {
        Ok(bytes) if !bytes.is_empty() && bytes.len() <= 200 * 1024 => format!(
            "data:{kind};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ),
        _ => String::new(),
    }
}

static TOKENS: Mutex<Option<HashMap<String, (String, Instant)>>> = Mutex::new(None);

pub fn random_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| "Không tạo được mã an toàn.".to_owned())?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

/// Client ID and secret from the environment, when both are set and valid.
pub fn env_client() -> Option<(String, String)> {
    let id = std::env::var("GOOGLE_CLIENT_ID").ok()?;
    let secret = std::env::var("GOOGLE_CLIENT_SECRET").ok()?;
    valid_client(id.trim(), secret.trim())
        .ok()
        .map(|_| (id.trim().to_owned(), secret.trim().to_owned()))
}

pub fn valid_client(id: &str, secret: &str) -> Result<(), String> {
    let ok = |s: &str| !s.is_empty() && s.len() <= 200 && s.bytes().all(|b| b.is_ascii_graphic());
    if !ok(id) || !id.ends_with(".apps.googleusercontent.com") {
        return Err("Client ID không hợp lệ (có dạng …apps.googleusercontent.com).".into());
    }
    if !ok(secret) {
        return Err("Client secret không hợp lệ.".into());
    }
    Ok(())
}

pub fn encode(value: &str) -> String {
    value
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

pub fn auth_url(client_id: &str, redirect: &str, state: &str, challenge: &str) -> String {
    auth_url_with(client_id, redirect, state, challenge, SCOPE, "consent")
}

/// Offline-access authorization URL with PKCE for the given scope list and prompt.
pub(crate) fn auth_url_with(
    client_id: &str,
    redirect: &str,
    state: &str,
    challenge: &str,
    scope: &str,
    prompt: &str,
) -> String {
    format!("{}?client_id={}&redirect_uri={}&response_type=code&scope={}&state={}&code_challenge={}&code_challenge_method=S256&access_type=offline&prompt={}", lumina_config::urls().google_oauth_authorize.as_str(),
        encode(client_id), encode(redirect), encode(scope), encode(state), encode(challenge), encode(prompt))
}

pub const DENIED: &str = "Bạn đã từ chối quyền truy cập Gmail.";

/// Reads the authorization code out of the browser's redirect request line, checking the state.
pub fn parse_redirect(request_line: &str, state: &str) -> Result<String, String> {
    let target = request_line
        .split_whitespace()
        .nth(1)
        .ok_or_else(|| "Phản hồi đăng nhập không hợp lệ.".to_owned())?;
    let query = target.split_once('?').map(|(_, q)| q).unwrap_or("");
    let get = |key: &str| {
        query.split('&').find_map(|pair| {
            pair.split_once('=')
                .filter(|(k, _)| *k == key)
                .map(|(_, v)| v.to_owned())
        })
    };
    if get("state").as_deref() != Some(state) {
        return Err("Phản hồi đăng nhập không khớp phiên hiện tại.".into());
    }
    if get("error").is_some() {
        return Err(DENIED.into());
    }
    get("code")
        .filter(|c| !c.is_empty() && c.len() < 2048 && c.bytes().all(|b| b.is_ascii_graphic()))
        .ok_or_else(|| "Google không trả mã đăng nhập.".to_owned())
}

/// The address inside Google's id_token (received straight from Google over TLS, so the signature is not re-checked).
pub fn email_from_id_token(token: &str) -> Option<String> {
    let payload = URL_SAFE_NO_PAD.decode(token.split('.').nth(1)?).ok()?;
    let value: serde_json::Value = serde_json::from_slice(&payload).ok()?;
    if value["email_verified"] == false {
        return None;
    }
    value["email"].as_str().map(|e| e.to_lowercase())
}

/// SASL XOAUTH2 initial response.
pub fn xoauth2(user: &str, token: &str) -> String {
    format!("user={user}\x01auth=Bearer {token}\x01\x01")
}

fn keychain(email: &str) -> Result<lumina_auth::keyring::Entry, String> {
    lumina_auth::keyring::Entry::new(KEYCHAIN_SERVICE, email)
        .map_err(|_| "Không truy cập được kho khóa hệ điều hành.".to_owned())
}

#[derive(Deserialize)]
pub struct TokenReply {
    pub(crate) access_token: Option<String>,
    pub(crate) refresh_token: Option<String>,
    pub id_token: Option<String>,
    pub(crate) expires_in: Option<u64>,
    /// Space-separated scopes Google granted.
    pub(crate) scope: Option<String>,
}

const REFUSED: &str =
    "Google từ chối đăng nhập. Kiểm tra Client ID, Client secret và quyền truy cập.";

pub(crate) enum TokenError {
    /// The refresh token or code is no longer accepted.
    InvalidGrant,
    Other(String),
}

fn refusal(body: &serde_json::Value) -> TokenError {
    if body["error"] == "invalid_grant" {
        TokenError::InvalidGrant
    } else {
        TokenError::Other(REFUSED.into())
    }
}

pub async fn token_request(form: &[(&str, &str)]) -> Result<TokenReply, String> {
    token_exchange(form).await.map_err(|error| match error {
        TokenError::InvalidGrant => REFUSED.into(),
        TokenError::Other(message) => message,
    })
}

/// `token_request` that tells a dead grant apart from other failures.
pub(crate) async fn token_exchange(form: &[(&str, &str)]) -> Result<TokenReply, TokenError> {
    let other = |message: &str| TokenError::Other(message.to_owned());
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| other("Không khởi tạo được kết nối."))?;
    let response = client
        .post(lumina_config::urls().google_oauth_token.as_str())
        .form(form)
        .send()
        .await
        .map_err(|_| other("Không kết nối được Google. Hãy kiểm tra mạng."))?;
    if !response.status().is_success() {
        return Err(refusal(&response.json().await.unwrap_or_default()));
    }
    response
        .json::<TokenReply>()
        .await
        .map_err(|_| other("Google trả dữ liệu không hợp lệ."))
}

/// Serves the loopback redirect until the browser brings back a code carrying our state, the user cancels, or time runs out.
pub async fn wait_for_code(
    listener: tokio::net::TcpListener,
    state: &str,
    cancel_rx: tokio::sync::oneshot::Receiver<()>,
) -> Result<String, String> {
    let wait = tokio::time::timeout(WAIT_FOR_USER, async {
        loop {
            let (mut stream, _) = listener
                .accept()
                .await
                .map_err(|_| "Không nhận được phản hồi đăng nhập.".to_owned())?;
            let mut buf = vec![0u8; 4096];
            let n = tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buf))
                .await
                .ok()
                .and_then(Result::ok)
                .unwrap_or(0);
            let line = String::from_utf8_lossy(&buf[..n])
                .lines()
                .next()
                .unwrap_or("")
                .to_owned();
            let parsed = parse_redirect(&line, state);
            let page = if parsed.is_ok() {
                "Đã đăng nhập xong. Bạn có thể đóng tab này và quay lại Lumina Veyra."
            } else {
                "Đăng nhập chưa hoàn tất. Hãy quay lại Lumina Veyra."
            };
            let body = format!("<!doctype html><meta charset=\"utf-8\"><title>Lumina Veyra</title><p style=\"font:16px system-ui;margin:3em\">{page}</p><script>setTimeout(function () {{ window.close(); }}, 400);</script>");
            let reply = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            let _ = stream.write_all(reply.as_bytes()).await;
            let _ = stream.shutdown().await;
            // Browsers also ask for /favicon.ico: only a request that carries our state ends the wait.
            match parsed {
                Ok(code) => return Ok::<String, String>(code),
                Err(e) if line.contains("state=") || line.contains("error=") => return Err(e),
                Err(_) => continue,
            }
        }
    });
    tokio::select! {
        result = wait => result.map_err(|_| "Hết thời gian chờ đăng nhập Google.".to_owned())?,
        _ = cancel_rx => Err("Đã hủy đăng nhập Google.".into()),
    }
}

/// Opens the browser, waits for the redirect, trades the code for tokens and stores them. Returns the signed-in address.
pub async fn authorize(
    client_id: &str,
    client_secret: &str,
    open_browser: impl FnOnce(&str) -> Result<(), String>,
    back_to_app: impl FnOnce(),
) -> Result<GoogleProfile, String> {
    valid_client(client_id, client_secret)?;
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|_| "Không mở được cổng đăng nhập cục bộ.".to_owned())?;
    let port = listener
        .local_addr()
        .map_err(|_| "Không mở được cổng đăng nhập cục bộ.".to_owned())?
        .port();
    let redirect = format!("http://127.0.0.1:{port}");
    let (state, verifier) = (random_token()?, random_token()?);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let (cancel_tx, cancel_rx) = tokio::sync::oneshot::channel::<()>();
    if let Ok(mut slot) = CANCEL.lock() {
        *slot = Some(cancel_tx);
    }
    let scope = crate::google::auth::mail_scopes();
    open_browser(&auth_url_with(
        client_id, &redirect, &state, &challenge, &scope, "consent",
    ))?;
    let outcome = wait_for_code(listener, &state, cancel_rx).await;
    if let Ok(mut slot) = CANCEL.lock() {
        slot.take();
    }
    let code = outcome?;
    back_to_app();
    let reply = token_request(&[
        ("client_id", client_id),
        ("client_secret", client_secret),
        ("code", &code),
        ("code_verifier", &verifier),
        ("redirect_uri", &redirect),
        ("grant_type", "authorization_code"),
    ])
    .await?;
    let refresh = reply.refresh_token.clone().ok_or_else(|| {
        "Google không cấp quyền truy cập lâu dài. Hãy thử lại và chọn đồng ý.".to_owned()
    })?;
    let email = reply
        .id_token
        .as_deref()
        .and_then(email_from_id_token)
        .ok_or_else(|| "Không đọc được địa chỉ email từ Google.".to_owned())?;
    let info = reply.id_token.as_deref().and_then(claims);
    let name: String = info
        .as_ref()
        .and_then(|c| c["name"].as_str())
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .take(80)
        .collect();
    let picture = match info.as_ref().and_then(|c| c["picture"].as_str()) {
        Some(url) => fetch_picture(url).await,
        None => String::new(),
    };
    let stored = Stored {
        client_id: client_id.to_owned(),
        client_secret: client_secret.to_owned(),
        refresh_token: refresh,
    };
    keychain(&email)?
        .set_password(
            &serde_json::to_string(&stored).map_err(|_| "Không lưu được phiên.".to_owned())?,
        )
        .map_err(|_| "Không lưu được phiên vào kho khóa hệ điều hành.".to_owned())?;
    if let (Some(token), Ok(mut cache)) = (reply.access_token.clone(), TOKENS.lock()) {
        cache.get_or_insert_with(HashMap::new).insert(
            email.clone(),
            (
                token,
                Instant::now()
                    + Duration::from_secs(reply.expires_in.unwrap_or(3000).saturating_sub(120)),
            ),
        );
    }
    // Mail already works without this, so a failure here does not undo the sign-in.
    if let Err(error) = crate::google::auth::adopt(client_id, client_secret, reply).await {
        eprintln!("{error}");
    }
    Ok(GoogleProfile {
        email,
        name,
        picture,
    })
}

fn cached_access_token(email: &str) -> Option<String> {
    let cache = TOKENS.lock().ok()?;
    let (token, until) = cache.as_ref()?.get(email)?;
    (Instant::now() < *until).then(|| token.clone())
}

/// A valid access token for the account (refreshed when needed). Blocking: call from a worker thread.
pub fn access_token(email: &str) -> Result<String, String> {
    if let Some(token) = cached_access_token(email) {
        return Ok(token);
    }
    let raw = match keychain(email)?.get_password() {
        Ok(raw) => raw,
        Err(keyring::Error::NoEntry) => {
            return Err("Chưa có phiên Google cho tài khoản này. Hãy kết nối lại.".into())
        }
        Err(_) => return Err("Không mở được kho khóa hệ điều hành.".into()),
    };
    let stored: Stored = serde_json::from_str(&raw)
        .map_err(|_| "Phiên Google đã lưu không hợp lệ. Hãy kết nối lại.".to_owned())?;
    let reply = tokio::runtime::Handle::current().block_on(token_request(&[
        ("client_id", &stored.client_id),
        ("client_secret", &stored.client_secret),
        ("refresh_token", &stored.refresh_token),
        ("grant_type", "refresh_token"),
    ]))?;
    let token = reply
        .access_token
        .ok_or_else(|| "Google không cấp mã truy cập. Hãy kết nối lại.".to_owned())?;
    if let Ok(mut cache) = TOKENS.lock() {
        cache.get_or_insert_with(HashMap::new).insert(
            email.to_owned(),
            (
                token.clone(),
                Instant::now()
                    + Duration::from_secs(reply.expires_in.unwrap_or(3000).saturating_sub(120)),
            ),
        );
    }
    Ok(token)
}

pub fn forget(email: &str) -> Result<(), String> {
    if let Ok(mut cache) = TOKENS.lock() {
        if let Some(map) = cache.as_mut() {
            map.remove(email);
        }
    }
    match keychain(email)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("Không xóa được phiên Google khỏi kho khóa hệ điều hành.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn picture_urls_stay_on_google_hosts_and_ask_for_a_small_size() {
        assert_eq!(
            small_picture_url("https://lh3.googleusercontent.com/a/abc=s96-c").as_deref(),
            Some("https://lh3.googleusercontent.com/a/abc=s96-c")
        );
        assert_eq!(
            small_picture_url("https://lh3.googleusercontent.com/a/abc").as_deref(),
            Some("https://lh3.googleusercontent.com/a/abc=s96-c")
        );
        assert!(small_picture_url("https://evil.example/a.png").is_none());
        assert!(small_picture_url("http://lh3.googleusercontent.com/a").is_none());
    }
    #[test]
    fn redirect_needs_matching_state_and_a_code() {
        assert_eq!(
            parse_redirect("GET /?code=4%2Fabc&state=s1 HTTP/1.1", "s1").unwrap(),
            "4%2Fabc"
        );
        assert!(parse_redirect("GET /?code=x&state=other HTTP/1.1", "s1").is_err());
        assert!(parse_redirect("GET /?error=access_denied&state=s1 HTTP/1.1", "s1").is_err());
        assert!(parse_redirect("GET /favicon.ico HTTP/1.1", "s1").is_err());
    }
    #[test]
    fn auth_url_is_encoded_and_uses_pkce() {
        let url = auth_url(
            "id.apps.googleusercontent.com",
            "http://127.0.0.1:5000",
            "st",
            "ch",
        );
        assert!(
            url.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A5000")
                && url.contains("code_challenge_method=S256")
                && url.contains("scope=https%3A%2F%2Fmail.google.com%2F%20openid%20email")
        );
    }
    #[test]
    fn id_token_email_and_xoauth2_format() {
        let payload = URL_SAFE_NO_PAD.encode(br#"{"email":"Me@Gmail.com","email_verified":true}"#);
        assert_eq!(
            email_from_id_token(&format!("h.{payload}.s")).as_deref(),
            Some("me@gmail.com")
        );
        assert_eq!(email_from_id_token("garbage"), None);
        assert_eq!(
            xoauth2("a@b.c", "tok"),
            "user=a@b.c\x01auth=Bearer tok\x01\x01"
        );
    }
    #[test]
    fn only_invalid_grant_counts_as_a_dead_grant() {
        let dead = |error: &str| {
            matches!(
                refusal(&serde_json::json!({ "error": error })),
                TokenError::InvalidGrant
            )
        };
        assert!(dead("invalid_grant"));
        assert!(!dead("invalid_client"));
    }
    #[test]
    fn client_credentials_are_checked() {
        assert!(valid_client("123-abc.apps.googleusercontent.com", "GOCSPX-secret").is_ok());
        assert!(valid_client("nope", "GOCSPX-secret").is_err());
        assert!(valid_client("123-abc.apps.googleusercontent.com", "").is_err());
    }
}
