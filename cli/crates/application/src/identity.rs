//! "Sign in with Google" for the desktop app itself. Identity only: the scope is `openid email profile`, no access or
//! refresh token is kept, and nothing here is shared with the Mail channel's Google session. The saved session is just the
//! profile (OS keychain, plus the small photo in the data folder), so it is readable offline at the next launch.
use crate::mail::google;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    path::PathBuf,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

const KEYCHAIN_SERVICE: &str = "lumina-veyra-app-identity";
const KEYCHAIN_USER: &str = "current";
const SCOPE: &str = "openid email profile";
const CLOCK_SKEW_SECS: u64 = 60;

static CANCEL: Mutex<Option<tokio::sync::oneshot::Sender<()>>> = Mutex::new(None);

/// Stored in the keychain. The photo lives in a file: Windows limits a keychain item to 2560 bytes.
#[derive(Serialize, Deserialize, Debug, PartialEq)]
pub(crate) struct Session {
    pub(crate) sub: String,
    pub(crate) email: String,
    name: String,
}

pub async fn dispatch(command: &str, input: Value) -> Result<Value, String> {
    input
        .as_object()
        .filter(|fields| fields.is_empty())
        .ok_or("Yêu cầu đăng nhập không hợp lệ.")?;
    match command {
        "identity_status" => status(),
        "identity_sign_in" => sign_in().await,
        "identity_cancel" => {
            cancel();
            Ok(Value::Null)
        }
        "identity_sign_out" => sign_out().map(|()| Value::Null),
        _ => Err("Command chưa được CLI runtime hỗ trợ.".into()),
    }
}

fn entry() -> Result<lumina_auth::keyring::Entry, String> {
    lumina_auth::keyring::Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_USER)
        .map_err(|_| "Không truy cập được kho khóa hệ điều hành.".to_owned())
}

fn picture_path() -> Option<PathBuf> {
    Some(
        dirs::data_dir()?
            .join("app.luminaveyra.desktop")
            .join("identity-picture"),
    )
}

fn user_json(session: &Session) -> Value {
    let picture = picture_path()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .filter(|data| data.starts_with("data:image/"))
        .unwrap_or_default();
    json!({ "email": session.email, "name": session.name, "picture": picture })
}

pub fn status() -> Result<Value, String> {
    let user = match entry()?.get_password() {
        // A damaged record counts as signed out, so signing in again repairs it.
        Ok(raw) => serde_json::from_str::<Session>(&raw)
            .ok()
            .map(|session| user_json(&session)),
        Err(keyring::Error::NoEntry) => None,
        Err(_) => return Err("Không mở được kho khóa hệ điều hành.".into()),
    };
    Ok(json!({ "user": user, "configured": google::env_client().is_some() }))
}

fn cancel() {
    if let Ok(mut slot) = CANCEL.lock() {
        if let Some(tx) = slot.take() {
            let _ = tx.send(());
        }
    }
}

fn sign_out() -> Result<(), String> {
    cancel();
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => {}
        Err(_) => return Err("Không xóa được phiên đăng nhập khỏi kho khóa hệ điều hành.".into()),
    }
    if let Some(path) = picture_path() {
        match std::fs::remove_file(path) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                return Err("Không xóa được ảnh đại diện đã lưu.".into())
            }
            _ => {}
        }
    }
    Ok(())
}

fn auth_url(client_id: &str, redirect: &str, state: &str, nonce: &str, challenge: &str) -> String {
    let e = google::encode;
    format!("{}?client_id={}&redirect_uri={}&response_type=code&scope={}&state={}&nonce={}&code_challenge={}&code_challenge_method=S256&prompt=select_account",
        lumina_config::urls().google_oauth_authorize.as_str(), e(client_id), e(redirect), e(SCOPE), e(state), e(nonce), e(challenge))
}

/// Checks the claims of an ID token received directly from Google's token endpoint over TLS (OpenID Connect allows that
/// connection to stand in for the signature check). Never use this on a token that arrived any other way.
pub(crate) fn validate_claims(
    claims: &Value,
    client_id: &str,
    nonce: &str,
    now: u64,
) -> Result<Session, String> {
    let fail = |what: &str| Err(format!("Phản hồi đăng nhập Google không hợp lệ ({what})."));
    if !matches!(
        claims["iss"].as_str(),
        Some("https://accounts.google.com" | "accounts.google.com")
    ) {
        return fail("iss");
    }
    if claims["aud"].as_str() != Some(client_id) {
        return fail("aud");
    }
    if !claims["exp"]
        .as_u64()
        .is_some_and(|exp| exp.saturating_add(CLOCK_SKEW_SECS) > now)
    {
        return fail("exp");
    }
    if claims["nonce"].as_str() != Some(nonce) {
        return fail("nonce");
    }
    if claims["email_verified"] != true {
        return fail("email chưa xác minh");
    }
    session_from_claims(claims)
}

fn session_from_claims(claims: &Value) -> Result<Session, String> {
    let fail = |what: &str| Err(format!("Phản hồi đăng nhập Google không hợp lệ ({what})."));
    let text = |key: &str, max: usize| {
        claims[key]
            .as_str()
            .unwrap_or("")
            .chars()
            .filter(|c| !c.is_control())
            .take(max)
            .collect::<String>()
    };
    let (sub, email) = (text("sub", 255), text("email", 254).to_lowercase());
    if sub.is_empty() {
        return fail("sub");
    }
    if !email.contains('@') {
        return fail("email");
    }
    Ok(Session {
        sub,
        email,
        name: text("name", 80),
    })
}

async fn sign_in() -> Result<Value, String> {
    let (client_id, client_secret) = google::env_client()
        .ok_or_else(|| "Chưa cấu hình GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET.".to_owned())?;
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|_| "Không mở được cổng đăng nhập cục bộ.".to_owned())?;
    let port = listener
        .local_addr()
        .map_err(|_| "Không mở được cổng đăng nhập cục bộ.".to_owned())?
        .port();
    let redirect = format!("http://127.0.0.1:{port}");
    let (state, nonce, verifier) = (
        google::random_token()?,
        google::random_token()?,
        google::random_token()?,
    );
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let (cancel_tx, cancel_rx) = tokio::sync::oneshot::channel::<()>();
    if let Ok(mut slot) = CANCEL.lock() {
        *slot = Some(cancel_tx);
    }
    crate::mail::open_in_browser(&auth_url(&client_id, &redirect, &state, &nonce, &challenge))?;
    let code = google::wait_for_code(listener, &state, cancel_rx)
        .await
        .map_err(|error| {
            if error == google::DENIED {
                "Bạn đã từ chối đăng nhập Google.".to_owned()
            } else {
                error
            }
        })?;
    let reply = google::token_request(&[
        ("client_id", &client_id),
        ("client_secret", &client_secret),
        ("code", &code),
        ("code_verifier", &verifier),
        ("redirect_uri", &redirect),
        ("grant_type", "authorization_code"),
    ])
    .await?;
    let claims = reply
        .id_token
        .as_deref()
        .and_then(google::claims)
        .ok_or_else(|| "Google không trả thông tin đăng nhập.".to_owned())?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "Đồng hồ hệ thống không hợp lệ.".to_owned())?
        .as_secs();
    let session = validate_claims(&claims, &client_id, &nonce, now)?;
    let picture = match claims["picture"].as_str() {
        Some(url) => google::fetch_picture(url).await,
        None => String::new(),
    };
    let raw = serde_json::to_string(&session).map_err(|_| "Không lưu được phiên.".to_owned())?;
    entry()?
        .set_password(&raw)
        .map_err(|_| "Không lưu được phiên vào kho khóa hệ điều hành.".to_owned())?;
    if let Some(path) = picture_path() {
        // The photo is decoration: a failed write only leaves the initial letter, and an old account's photo must not remain.
        let written = path
            .parent()
            .is_some_and(|dir| std::fs::create_dir_all(dir).is_ok())
            && std::fs::write(&path, &picture).is_ok();
        if !written {
            let _ = std::fs::remove_file(&path);
            eprintln!("lumina: không lưu được ảnh đại diện đăng nhập");
        }
    }
    Ok(user_json(&session))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CLIENT: &str = "1-a.apps.googleusercontent.com";

    fn good() -> Value {
        json!({ "iss": "https://accounts.google.com", "aud": CLIENT, "exp": 2000, "nonce": "n1", "sub": "42", "email": "Me@Example.com", "email_verified": true, "name": "Me\n" })
    }

    #[test]
    fn valid_claims_become_a_session() {
        let session = validate_claims(&good(), CLIENT, "n1", 1000).unwrap();
        assert_eq!(
            session,
            Session {
                sub: "42".into(),
                email: "me@example.com".into(),
                name: "Me".into()
            }
        );
    }

    #[test]
    fn each_wrong_or_missing_claim_is_rejected() {
        for (key, bad) in [
            ("iss", json!("https://evil.example")),
            ("aud", json!("other")),
            ("aud", json!([CLIENT, "other"])),
            ("exp", json!(900)),
            ("nonce", json!("n2")),
            ("email_verified", json!(false)),
            ("sub", json!("")),
            ("email", json!("nope")),
        ] {
            let mut claims = good();
            claims[key] = bad.clone();
            assert!(
                validate_claims(&claims, CLIENT, "n1", 1000).is_err(),
                "{key}={bad}"
            );
            claims.as_object_mut().unwrap().remove(key);
            assert!(
                validate_claims(&claims, CLIENT, "n1", 1000).is_err(),
                "missing {key}"
            );
        }
    }

    #[test]
    fn auth_url_asks_only_for_identity_with_pkce_state_and_nonce() {
        let url = auth_url(CLIENT, "http://127.0.0.1:5000", "st", "no", "ch");
        assert!(url.contains("scope=openid%20email%20profile&"));
        assert!(url.contains("&state=st&nonce=no&code_challenge=ch&code_challenge_method=S256"));
        assert!(!url.contains("mail.google.com") && !url.contains("access_type=offline"));
    }

    #[tokio::test]
    async fn loopback_wait_ignores_stray_requests_and_checks_state() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        for (target, expected) in [
            ("/?code=abc&state=s1", Ok("abc")),
            ("/?code=abc&state=forged", Err(())),
        ] {
            let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
                .await
                .unwrap();
            let address = listener.local_addr().unwrap();
            let (_keep, cancel_rx) = tokio::sync::oneshot::channel::<()>();
            let browser = tokio::spawn(async move {
                for path in ["/favicon.ico", target] {
                    let mut stream = tokio::net::TcpStream::connect(address).await.unwrap();
                    stream
                        .write_all(format!("GET {path} HTTP/1.1\r\n\r\n").as_bytes())
                        .await
                        .unwrap();
                    let _ = stream.read_to_end(&mut Vec::new()).await;
                }
            });
            let got = google::wait_for_code(listener, "s1", cancel_rx).await;
            assert_eq!(got.as_deref().map_err(|_| ()), expected);
            browser.await.unwrap();
        }
    }

    #[tokio::test]
    async fn cancelling_stops_the_wait() {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let (cancel_tx, cancel_rx) = tokio::sync::oneshot::channel::<()>();
        cancel_tx.send(()).unwrap();
        assert!(google::wait_for_code(listener, "s1", cancel_rx)
            .await
            .is_err());
    }
}
