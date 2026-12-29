//! Google Workspace sign-in, one session per account keyed by the OIDC `sub`. The refresh token (with the client it belongs
//! to) is kept in the OS keychain, access tokens only in memory, and a JSON index without secrets lists the accounts.
//! Nothing here is shared with the Mail channel's or the app's own Google session.
use super::Account;
use crate::{identity, mail::google};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use fs2::FileExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const KEYCHAIN_SERVICE: &str = "lumina-veyra-workspace-google";
const INDEX_FILE: &str = "google-accounts.json";
const SCOPES: [&str; 14] = [
    "openid",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.compose",
    "https://www.googleapis.com/auth/calendar.readonly",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/drive.readonly",
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/documents.readonly",
    "https://www.googleapis.com/auth/spreadsheets.readonly",
    "https://www.googleapis.com/auth/presentations.readonly",
    "https://www.googleapis.com/auth/tasks",
    "https://www.googleapis.com/auth/contacts.readonly",
];
/// Asked for in a second consent, only by an account with full access.
const WRITE_SCOPES: [&str; 6] = [
    "https://www.googleapis.com/auth/gmail.modify",
    "https://www.googleapis.com/auth/gmail.settings.basic",
    "https://www.googleapis.com/auth/drive",
    "https://www.googleapis.com/auth/documents",
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/presentations",
];
const E_KEYCHAIN: &str = "Không truy cập được kho khóa hệ điều hành.";
const E_INDEX: &str = "Không đọc được danh sách tài khoản Google.";
const E_SAVE_INDEX: &str = "Không lưu được danh sách tài khoản Google.";
const E_RECONNECT: &str = "Phiên Google của tài khoản này đã hết hạn hoặc bị thu hồi. Hãy kết nối lại bằng `lumina google connect`.";
const E_REVOKE: &str = "Chưa thu hồi được quyền ở Google nên tài khoản vẫn được giữ. Hãy thử lại.";

/// Access tokens by `sub`. The lock is held across a refresh, so concurrent callers share one request.
static TOKENS: tokio::sync::Mutex<BTreeMap<String, (String, Instant)>> =
    tokio::sync::Mutex::const_new(BTreeMap::new());

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    client_id: String,
    client_secret: String,
    refresh_token: String,
}

fn keychain(sub: &str) -> Result<lumina_auth::keyring::Entry, String> {
    lumina_auth::keyring::Entry::new(KEYCHAIN_SERVICE, sub).map_err(|_| E_KEYCHAIN.to_owned())
}

/// The saved session, or `None` when there is none or the record is damaged (connecting again repairs it).
fn load(sub: &str) -> Result<Option<Stored>, String> {
    match keychain(sub)?.get_password() {
        Ok(raw) => Ok(serde_json::from_str(&raw).ok()),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err(E_KEYCHAIN.into()),
    }
}

fn save(sub: &str, stored: &Stored) -> Result<(), String> {
    let raw = serde_json::to_string(stored).map_err(|_| "Không lưu được phiên.".to_owned())?;
    keychain(sub)?
        .set_password(&raw)
        .map_err(|_| "Không lưu được phiên vào kho khóa hệ điều hành.".to_owned())
}

fn delete(sub: &str) -> Result<(), String> {
    match keychain(sub)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("Không xóa được phiên Google khỏi kho khóa hệ điều hành.".into()),
    }
}

fn index_path() -> Result<PathBuf, String> {
    Ok(lumina_common::host::app_local_data_dir()?.join(INDEX_FILE))
}

fn read_index(path: &Path) -> Result<Vec<Account>, String> {
    match std::fs::read_to_string(path) {
        Ok(raw) => serde_json::from_str(&raw).map_err(|_| E_INDEX.to_owned()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(_) => Err(E_INDEX.into()),
    }
}

/// Changes the index under a file lock (several `lumina` processes may run) and replaces the file in one step.
fn update_index(path: &Path, change: impl FnOnce(&mut Vec<Account>)) -> Result<(), String> {
    let fail = |_: std::io::Error| E_SAVE_INDEX.to_owned();
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(fail)?;
    }
    let lock = std::fs::File::create(path.with_extension("lock")).map_err(fail)?;
    lock.lock_exclusive().map_err(fail)?;
    let mut accounts = read_index(path)?;
    change(&mut accounts);
    let raw = serde_json::to_vec_pretty(&accounts).map_err(|_| E_SAVE_INDEX.to_owned())?;
    let staged = path.with_extension("tmp");
    std::fs::write(&staged, raw).map_err(fail)?;
    std::fs::rename(&staged, path).map_err(fail)
}

fn upsert(accounts: &mut Vec<Account>, account: Account) {
    match accounts.iter_mut().find(|a| a.sub == account.sub) {
        Some(existing) => *existing = account,
        None => accounts.push(account),
    }
}

/// A new non-empty refresh token wins; otherwise the saved one stays.
fn pick_refresh(new: Option<String>, saved: Option<String>) -> Option<String> {
    new.filter(|token| !token.is_empty())
        .or(saved.filter(|token| !token.is_empty()))
}

fn auth_url(
    client_id: &str,
    redirect: &str,
    state: &str,
    nonce: &str,
    challenge: &str,
    scope: &str,
) -> String {
    let url = google::auth_url_with(
        client_id,
        redirect,
        state,
        challenge,
        scope,
        "consent select_account",
    );
    format!("{url}&nonce={}", google::encode(nonce))
}

fn expiry(expires_in: Option<u64>) -> Instant {
    Instant::now() + Duration::from_secs(expires_in.unwrap_or(3000).saturating_sub(120))
}

fn unix_now() -> Result<u64, String> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .map_err(|_| "Đồng hồ hệ thống không hợp lệ.".to_owned())
}

/// What one trip through the browser brought back.
struct SignIn {
    reply: google::TokenReply,
    nonce: String,
}

async fn browser_sign_in(
    client_id: &str,
    client_secret: &str,
    scope: &str,
    login_hint: Option<&str>,
) -> Result<SignIn, String> {
    let port_error = |_: std::io::Error| "Không mở được cổng đăng nhập cục bộ.".to_owned();
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(port_error)?;
    let port = listener.local_addr().map_err(port_error)?.port();
    let redirect = format!("http://127.0.0.1:{port}");
    let (state, nonce, verifier) = (
        google::random_token()?,
        google::random_token()?,
        google::random_token()?,
    );
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut url = auth_url(client_id, &redirect, &state, &nonce, &challenge, scope);
    if let Some(email) = login_hint {
        url = format!("{url}&login_hint={}", google::encode(email));
    }
    // stderr only: stdout belongs to the command's own output.
    eprintln!("Mở liên kết này nếu trình duyệt không tự mở:\n{url}");
    if let Err(error) = crate::mail::open_in_browser(&url) {
        eprintln!("{error}");
    }
    // Held until the wait ends: a dropped sender counts as cancelling.
    let (_cancel_tx, cancel_rx) = tokio::sync::oneshot::channel::<()>();
    let code = google::wait_for_code(listener, &state, cancel_rx)
        .await
        .map_err(|error| {
            if error == google::DENIED {
                "Bạn đã từ chối đăng nhập Google.".to_owned()
            } else {
                error
            }
        })?;
    // The desktop app brings itself back to the front once the browser has handed over the code.
    let _ = lumina_common::events::publish("mail-google-redirect", serde_json::json!({}));
    let reply = google::token_request(&[
        ("client_id", client_id),
        ("client_secret", client_secret),
        ("code", &code),
        ("code_verifier", &verifier),
        ("redirect_uri", &redirect),
        ("grant_type", "authorization_code"),
    ])
    .await?;
    Ok(SignIn { reply, nonce })
}

/// What a Gmail sign-in asks for, so one consent also covers Calendar, Drive and the other services.
pub(crate) fn mail_scopes() -> String {
    let saved: Vec<String> = accounts()
        .unwrap_or_default()
        .into_iter()
        .filter(|account| !lumina_config::google_full_access(&account.email))
        .flat_map(|account| account.scopes)
        .collect();
    let mail = ["https://mail.google.com/"];
    union(mail.into_iter().chain(SCOPES).chain(optional_scopes(&saved)))
}

/// Lists the account of a Gmail sign-in as a Workspace account too. A full-access account is left alone:
/// its write scopes are only granted by `connect`.
pub(crate) async fn adopt(
    client_id: &str,
    client_secret: &str,
    reply: google::TokenReply,
) -> Result<(), String> {
    let claims = reply.id_token.as_deref().and_then(google::claims);
    let (Some(sub), Some(email)) = (
        claims.as_ref().and_then(|claims| claims["sub"].as_str()),
        claims.as_ref().and_then(|claims| claims["email"].as_str()),
    ) else {
        return Err("Google không trả thông tin đăng nhập.".to_owned());
    };
    if lumina_config::google_full_access(email) {
        return Ok(());
    }
    let account = Account {
        sub: sub.to_owned(),
        email: email.to_owned(),
        scopes: reply
            .scope
            .as_deref()
            .unwrap_or_default()
            .split_whitespace()
            .map(str::to_owned)
            .collect(),
    };
    let client = Client {
        id: client_id.to_owned(),
        secret: client_secret.to_owned(),
    };
    store(client, account, reply).await.map(|_| ())
}

/// One trip through the browser, down to a validated account.
async fn authorize(
    client_id: &str,
    client_secret: &str,
    scope: &str,
    login_hint: Option<&str>,
) -> Result<(Account, google::TokenReply), String> {
    let SignIn { mut reply, nonce } =
        browser_sign_in(client_id, client_secret, scope, login_hint).await?;
    let claims = reply
        .id_token
        .as_deref()
        .and_then(google::claims)
        .ok_or_else(|| "Google không trả thông tin đăng nhập.".to_owned())?;
    let session = identity::validate_claims(&claims, client_id, &nonce, unix_now()?)?;
    let account = Account {
        sub: session.sub,
        email: session.email,
        scopes: reply
            .scope
            .take()
            .unwrap_or_default()
            .split_whitespace()
            .map(str::to_owned)
            .collect(),
    };
    Ok((account, reply))
}

fn union<'a>(scopes: impl IntoIterator<Item = &'a str>) -> String {
    let mut all: Vec<&str> = Vec::new();
    for scope in scopes {
        if !all.contains(&scope) {
            all.push(scope);
        }
    }
    all.join(" ")
}

/// Scopes of optional services among `granted`; a new sign-in has to ask for them again to keep them.
fn optional_scopes(granted: &[String]) -> Vec<&str> {
    let known: Vec<&String> = lumina_config::google_optional_services()
        .values()
        .flat_map(|service| service.scopes.iter().chain(&service.write_scopes))
        .collect();
    granted
        .iter()
        .filter(|scope| known.contains(scope))
        .map(String::as_str)
        .collect()
}

/// The wider scope list for a second consent: write scopes of a full-access account and optional services it had.
fn second_consent(full_access: bool, before: &[String], granted: &[String]) -> Option<String> {
    let write: &[&str] = if full_access { &WRITE_SCOPES } else { &[] };
    let extra = [write, &optional_scopes(before)[..]].concat();
    let missing = extra
        .iter()
        .any(|scope| !granted.iter().any(|g| g == scope));
    missing.then(|| union(SCOPES.iter().copied().chain(extra)))
}

struct Client {
    id: String,
    secret: String,
}

fn env_client() -> Result<Client, String> {
    let (id, secret) = google::env_client()
        .ok_or_else(|| "Chưa cấu hình GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET.".to_owned())?;
    Ok(Client { id, secret })
}

/// A second consent for one known account.
async fn consent_again(
    client: &Client,
    scope: &str,
    account: &Account,
) -> Result<(Account, google::TokenReply), String> {
    let (again, reply) = authorize(&client.id, &client.secret, scope, Some(&account.email)).await?;
    if again.sub != account.sub {
        return Err("Hãy chọn đúng tài khoản Google vừa đăng nhập.".to_owned());
    }
    Ok((again, reply))
}

/// Keeps the refresh token in the keychain and lists the account.
async fn store(
    client: Client,
    account: Account,
    reply: google::TokenReply,
) -> Result<Account, String> {
    let mut tokens = TOKENS.lock().await;
    let saved = load(&account.sub)?.map(|stored| stored.refresh_token);
    let refresh_token = pick_refresh(reply.refresh_token, saved).ok_or_else(|| {
        "Google không cấp quyền truy cập lâu dài. Hãy thử lại và chọn đồng ý.".to_owned()
    })?;
    save(
        &account.sub,
        &Stored {
            client_id: client.id,
            client_secret: client.secret,
            refresh_token,
        },
    )?;
    update_index(&index_path()?, |accounts| upsert(accounts, account.clone()))?;
    match reply.access_token {
        Some(token) => tokens.insert(account.sub.clone(), (token, expiry(reply.expires_in))),
        None => tokens.remove(&account.sub),
    };
    Ok(account)
}

fn saved_scopes(sub: &str) -> Result<Vec<String>, String> {
    let known = accounts()?.into_iter().find(|account| account.sub == sub);
    Ok(known.map(|account| account.scopes).unwrap_or_default())
}

/// Opens the system browser, runs OAuth (PKCE + loopback) and stores the refresh token in the OS keychain.
/// A full-access account, or one with optional services, is asked a second time for those scopes.
pub async fn connect() -> Result<Account, String> {
    let client = env_client()?;
    let (mut account, mut reply) =
        authorize(&client.id, &client.secret, &SCOPES.join(" "), None).await?;
    let full_access = lumina_config::google_full_access(&account.email);
    let before = saved_scopes(&account.sub)?;
    if let Some(scope) = second_consent(full_access, &before, &account.scopes) {
        match consent_again(&client, &scope, &account).await {
            Ok(again) => (account, reply) = again,
            Err(error) if full_access => return Err(error),
            // The basic sign-in still works; `check` reports the services to turn on again.
            Err(error) => eprintln!("{error}"),
        }
    }
    store(client, account, reply).await
}

fn service_scopes(names: &[String], full_access: bool) -> Result<Vec<&'static str>, String> {
    let services = lumina_config::google_optional_services();
    let mut scopes = Vec::new();
    for name in names {
        let service = services
            .get(name)
            .ok_or_else(|| format!("Không có dịch vụ Google tùy chọn: {name}."))?;
        scopes.extend(service.scopes.iter().map(String::as_str));
        if full_access {
            scopes.extend(service.write_scopes.iter().map(String::as_str));
        }
    }
    if scopes.is_empty() {
        return Err("Chưa chọn dịch vụ Google nào.".to_owned());
    }
    Ok(scopes)
}

/// Adds optional services to a connected account. A refusal leaves the saved session as it was.
pub async fn enable(sub: &str, services: &[String]) -> Result<Account, String> {
    let account = accounts()?
        .into_iter()
        .find(|account| account.sub == sub)
        .ok_or_else(|| "Không có tài khoản Google này.".to_owned())?;
    let added = service_scopes(services, lumina_config::google_full_access(&account.email))?;
    let client = env_client()?;
    let had = account.scopes.iter().map(String::as_str);
    let scope = union(SCOPES.iter().copied().chain(had).chain(added));
    let (again, reply) = consent_again(&client, &scope, &account).await?;
    store(client, again, reply).await
}

pub fn accounts() -> Result<Vec<Account>, String> {
    read_index(&index_path()?)
}

fn refresh_error(error: google::TokenError) -> String {
    match error {
        google::TokenError::InvalidGrant => E_RECONNECT.into(),
        google::TokenError::Other(message) => message,
    }
}

/// A valid access token, refreshed when needed.
pub async fn access_token(sub: &str) -> Result<String, String> {
    let mut tokens = TOKENS.lock().await;
    if let Some((token, until)) = tokens.get(sub) {
        if Instant::now() < *until {
            return Ok(token.clone());
        }
    }
    let mut stored = load(sub)?.ok_or_else(|| E_RECONNECT.to_owned())?;
    let reply = google::token_exchange(&[
        ("client_id", &stored.client_id),
        ("client_secret", &stored.client_secret),
        ("refresh_token", &stored.refresh_token),
        ("grant_type", "refresh_token"),
    ])
    .await
    .map_err(refresh_error)?;
    let token = reply
        .access_token
        .ok_or_else(|| "Google không cấp mã truy cập. Hãy kết nối lại.".to_owned())?;
    if let Some(rotated) = reply.refresh_token.filter(|new| !new.is_empty()) {
        stored.refresh_token = rotated;
        save(sub, &stored)?;
    }
    tokens.insert(sub.to_owned(), (token.clone(), expiry(reply.expires_in)));
    Ok(token)
}

/// Google answers 400 for a token that is already dead, which leaves nothing to revoke.
fn revoke_done(status: reqwest::StatusCode) -> bool {
    status.is_success() || status == reqwest::StatusCode::BAD_REQUEST
}

async fn revoke(token: &str) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| E_REVOKE.to_owned())?;
    let response = client
        .post(lumina_config::urls().google_oauth_revoke.as_str())
        .form(&[("token", token)])
        .send()
        .await
        .map_err(|_| E_REVOKE.to_owned())?;
    revoke_done(response.status())
        .then_some(())
        .ok_or_else(|| E_REVOKE.to_owned())
}

/// Revokes and removes one account only.
pub async fn disconnect(sub: &str) -> Result<(), String> {
    let mut tokens = TOKENS.lock().await;
    if let Some(stored) = load(sub)? {
        revoke(&stored.refresh_token).await?;
    }
    delete(sub)?;
    tokens.remove(sub);
    update_index(&index_path()?, |accounts| {
        accounts.retain(|account| account.sub != sub)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(sub: &str, email: &str) -> Account {
        Account {
            sub: sub.into(),
            email: email.into(),
            scopes: vec!["openid".into()],
        }
    }

    #[test]
    fn auth_url_asks_exactly_the_listed_scopes_with_pkce_state_and_nonce() {
        let asked = SCOPES.join(" ");
        let url = auth_url("id", "http://127.0.0.1:5000", "st", "no", "ch", &asked);
        let scope = url.split("&scope=").nth(1).unwrap().split('&').next();
        assert_eq!(scope.unwrap(), google::encode(&SCOPES.join(" ")));
        assert!(url.contains("&state=st&code_challenge=ch&code_challenge_method=S256"));
        assert!(url.contains("&access_type=offline&prompt=consent%20select_account&nonce=no"));
        assert!(!url.contains("mail.google.com"));
    }

    #[test]
    fn a_second_consent_asks_only_for_what_the_account_should_have() {
        assert_eq!(second_consent(false, &[], &[]), None);
        let asked = second_consent(true, &[], &[]).unwrap();
        assert!(asked.contains("auth/gmail.modify") && asked.starts_with("openid "));
        let granted = WRITE_SCOPES.map(str::to_owned);
        assert_eq!(second_consent(true, &[], &granted), None);
        assert!(!SCOPES.iter().any(|scope| WRITE_SCOPES.contains(scope)));

        let youtube = "https://www.googleapis.com/auth/youtube.readonly".to_owned();
        let before = [youtube.clone(), WRITE_SCOPES[0].to_owned()];
        let again = second_consent(false, &before, &[]).unwrap();
        assert!(again.contains(&youtube) && !again.contains("gmail.modify"));
        assert_eq!(second_consent(false, &before, &[youtube]), None);
        assert!(service_scopes(&["nope".to_owned()], true).is_err());
        assert!(service_scopes(&[], true).is_err());
    }

    #[test]
    fn index_replaces_by_sub_and_removes_only_one_account() {
        let dir =
            std::env::temp_dir().join(format!("lumina-google-{}", google::random_token().unwrap()));
        let path = dir.join(INDEX_FILE);
        assert!(read_index(&path).unwrap().is_empty());
        for (sub, email) in [("1", "a@x.com"), ("2", "b@x.com"), ("1", "new@x.com")] {
            update_index(&path, |all| upsert(all, account(sub, email))).unwrap();
        }
        let emails = |all: Vec<Account>| all.into_iter().map(|a| a.email).collect::<Vec<_>>();
        assert_eq!(emails(read_index(&path).unwrap()), ["new@x.com", "b@x.com"]);
        update_index(&path, |all| all.retain(|a| a.sub != "1")).unwrap();
        assert_eq!(emails(read_index(&path).unwrap()), ["b@x.com"]);
        std::fs::write(&path, "broken").unwrap();
        assert!(update_index(&path, |all| all.clear()).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "broken");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_empty_refresh_token_never_replaces_the_saved_one() {
        let pick = |new: Option<&str>, saved: Option<&str>| {
            pick_refresh(new.map(str::to_owned), saved.map(str::to_owned))
        };
        assert_eq!(pick(Some("new"), Some("old")).as_deref(), Some("new"));
        assert_eq!(pick(Some(""), Some("old")).as_deref(), Some("old"));
        assert_eq!(pick(None, Some("old")).as_deref(), Some("old"));
        assert_eq!(pick(Some(""), None), None);
    }

    #[test]
    fn a_dead_grant_asks_to_reconnect_and_counts_as_revoked() {
        assert_eq!(refresh_error(google::TokenError::InvalidGrant), E_RECONNECT);
        assert!(revoke_done(reqwest::StatusCode::OK));
        assert!(revoke_done(reqwest::StatusCode::BAD_REQUEST));
        assert!(!revoke_done(reqwest::StatusCode::SERVICE_UNAVAILABLE));
    }
}
