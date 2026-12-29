//! Member posting through LinkedIn's official Posts API. The user creates the access token in LinkedIn's developer token
//! generator (scopes `openid profile w_member_social`, about 60 days); it lives in the OS vault and never reaches the webview again.
use reqwest::{Client, RequestBuilder, Response, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

const SERVICE: &str = "lumina-veyra-linkedin-api";
const ACCOUNT: &str = "member";
/// Posts API version month; LinkedIn retires old ones, so bump it about once a year.
const VERSION: &str = "202611";
const LIFETIME: i64 = 60 * 86400;
pub const MAX_IMAGES: usize = 20;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    token: String,
    id: String,
    name: String,
    expires_at: i64,
}

pub enum Failure {
    Failed(String),
    Unknown(String),
}

fn entry() -> Result<lumina_auth::keyring::Entry, String> {
    lumina_auth::keyring::Entry::new(SERVICE, ACCOUNT)
        .map_err(|_| "Không truy cập được kho khóa hệ điều hành.".into())
}

fn load() -> Result<Option<Stored>, String> {
    match entry()?.get_password() {
        Ok(raw) => Ok(serde_json::from_str(&raw).ok()),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("Không mở được kho khóa hệ điều hành.".into()),
    }
}

/// What the UI may know about the connected member: never the token.
fn public(stored: &Stored) -> Value {
    json!({ "id": stored.id, "name": stored.name, "expiresAt": stored.expires_at })
}

pub fn account(now: i64) -> Result<Value, String> {
    Ok(load()?
        .filter(|stored| stored.expires_at > now)
        .map(|stored| public(&stored))
        .unwrap_or(Value::Null))
}

pub fn ready(owner: &str, now: i64) -> bool {
    load()
        .ok()
        .flatten()
        .is_some_and(|stored| stored.id == owner && stored.expires_at > now)
}

pub fn disconnect() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("Không xóa được mã truy cập trong kho khóa hệ điều hành.".into()),
    }
}

fn client() -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Không khởi tạo được kết nối LinkedIn.".into())
}

pub async fn connect(token: &str, now: i64) -> Result<Value, String> {
    let token = token.trim();
    if token.len() < 20 || token.len() > 4096 || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("Mã truy cập không hợp lệ.".into());
    }
    let response = client()?
        .get(format!(
            "{}/v2/userinfo",
            lumina_config::urls().linked_in_api.as_str()
        ))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| "Không kết nối được LinkedIn.".to_owned())?;
    if !response.status().is_success() {
        return Err(
            "LinkedIn từ chối mã này. Cần quyền openid, profile và w_member_social.".into(),
        );
    }
    let info: Value = serde_json::from_slice(
        &response
            .bytes()
            .await
            .map_err(|_| "Không đọc được phản hồi LinkedIn.")?,
    )
    .map_err(|_| "Không đọc được phản hồi LinkedIn.")?;
    let id = info["sub"]
        .as_str()
        .filter(|id| {
            !id.is_empty()
                && id.len() <= 64
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        })
        .ok_or("LinkedIn không trả về mã thành viên.")?;
    let name = info["name"]
        .as_str()
        .unwrap_or("LinkedIn")
        .chars()
        .take(100)
        .collect();
    let stored = Stored {
        token: token.to_owned(),
        id: id.to_owned(),
        name,
        expires_at: now + LIFETIME,
    };
    let raw = serde_json::to_string(&stored).map_err(|_| "Không lưu được mã truy cập.")?;
    entry()?
        .set_password(&raw)
        .map_err(|_| "Không lưu được mã truy cập vào kho khóa hệ điều hành.".to_owned())?;
    Ok(public(&stored))
}

/// "Little text" reserves these characters; unescaped ones cut or reshape the post. A `#` starting a word stays a hashtag.
fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        let hashtag = c == '#' && chars.peek().is_some_and(|next| next.is_alphanumeric());
        if "|{}@[]()<>#\\*_~".contains(c) && !hashtag {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

fn versioned(request: RequestBuilder, token: &str) -> RequestBuilder {
    request
        .bearer_auth(token)
        .header("Linkedin-Version", VERSION)
        .header("X-Restli-Protocol-Version", "2.0.0")
}

fn rejected(status: StatusCode) -> String {
    match status.as_u16() {
        401 => "Mã truy cập LinkedIn đã hết hạn hoặc bị thu hồi. Hãy kết nối lại.".into(),
        403 => "Mã truy cập thiếu quyền w_member_social.".into(),
        429 => "LinkedIn đang giới hạn số lượt. Hãy thử lại sau.".into(),
        code => format!("LinkedIn từ chối yêu cầu (HTTP {code})."),
    }
}

async fn send_json(
    http: &Client,
    token: &str,
    url: String,
    body: &Value,
) -> Result<Response, reqwest::Error> {
    versioned(http.post(url), token)
        .header("Content-Type", "application/json")
        .body(body.to_string())
        .send()
        .await
}

/// Nothing is public while images upload, so every failure here is a definite "not posted".
async fn upload(
    http: &Client,
    token: &str,
    owner: &str,
    bytes: Vec<u8>,
) -> Result<String, Failure> {
    let failed = || Failure::Failed("Không tải được ảnh lên LinkedIn. Bài chưa được đăng.".into());
    let body = json!({ "initializeUploadRequest": { "owner": owner } });
    let response = send_json(
        http,
        token,
        format!(
            "{}/rest/images?action=initializeUpload",
            lumina_config::urls().linked_in_api.as_str()
        ),
        &body,
    )
    .await
    .map_err(|_| failed())?;
    if !response.status().is_success() {
        return Err(Failure::Failed(rejected(response.status())));
    }
    let value: Value = serde_json::from_slice(&response.bytes().await.map_err(|_| failed())?)
        .map_err(|_| failed())?;
    let (Some(url), Some(image)) = (
        value["value"]["uploadUrl"].as_str(),
        value["value"]["image"].as_str(),
    ) else {
        return Err(failed());
    };
    // The token only ever goes to LinkedIn's own hosts.
    let host = reqwest::Url::parse(url)
        .ok()
        .filter(|u| u.scheme() == "https")
        .and_then(|u| u.host_str().map(str::to_owned));
    if !host.is_some_and(|h| h == "linkedin.com" || h.ends_with(".linkedin.com")) {
        return Err(failed());
    }
    let sent = http
        .put(url)
        .bearer_auth(token)
        .body(bytes)
        .send()
        .await
        .map_err(|_| failed())?;
    if !sent.status().is_success() {
        return Err(failed());
    }
    Ok(image.to_owned())
}

/// Publishes once; never retried. Returns the post URN.
pub async fn publish(
    owner: &str,
    text: &str,
    images: Vec<Vec<u8>>,
    now: i64,
) -> Result<String, Failure> {
    let stored = load()
        .map_err(Failure::Failed)?
        .filter(|s| s.id == owner && s.expires_at > now)
        .ok_or_else(|| {
            Failure::Failed(
                "Chưa kết nối đúng tài khoản LinkedIn hoặc mã đã hết hạn. Bài chưa được gửi."
                    .into(),
            )
        })?;
    let http = client().map_err(Failure::Failed)?;
    let author = format!("urn:li:person:{}", stored.id);
    let mut ids = Vec::with_capacity(images.len());
    for bytes in images {
        ids.push(upload(&http, &stored.token, &author, bytes).await?);
    }
    let mut body = json!({
        "author": author, "commentary": escape(text), "visibility": "PUBLIC",
        "distribution": { "feedDistribution": "MAIN_FEED", "targetEntities": [], "thirdPartyDistributionChannels": [] },
        "lifecycleState": "PUBLISHED", "isReshareDisabledByAuthor": false,
    });
    match ids.as_slice() {
        [] => {}
        [one] => body["content"] = json!({ "media": { "id": one } }),
        many => {
            body["content"] = json!({ "multiImage": { "images": many.iter().map(|id| json!({ "id": id })).collect::<Vec<_>>() } })
        }
    }
    let unknown = || {
        Failure::Unknown(
            "Chưa xác định được bài đã đăng hay chưa. Hãy kiểm tra LinkedIn trước khi thử lại."
                .into(),
        )
    };
    let response = send_json(
        &http,
        &stored.token,
        format!(
            "{}/rest/posts",
            lumina_config::urls().linked_in_api.as_str()
        ),
        &body,
    )
    .await
    .map_err(|_| unknown())?;
    let status = response.status();
    if status.is_server_error() {
        return Err(unknown());
    }
    if !status.is_success() {
        return Err(Failure::Failed(rejected(status)));
    }
    Ok(response
        .headers()
        .get("x-restli-id")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_owned())
}

#[cfg(test)]
mod tests {
    use super::escape;
    #[test]
    fn reserved_characters_are_escaped_but_hashtags_stay() {
        assert_eq!(escape("a (b) #tag # x_y"), "a \\(b\\) #tag \\# x\\_y");
    }
}
