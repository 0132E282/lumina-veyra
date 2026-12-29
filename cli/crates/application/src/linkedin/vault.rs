//! LinkedIn session cookies (li_at + JSESSIONID) live in the OS vault and never reach the webview.
//! UNOFFICIAL: these are the user's own browser-session cookies, not an API credential.
use serde_json::{json, Value};
const SERVICE: &str = "lumina-veyra-linkedin";
const MAX_SECRET: usize = 4096;

/// Account ids are member ids (`ACoAA...`) or public identifiers: URL-safe charset only.
pub fn valid_account_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub fn valid_li_at(value: &str) -> bool {
    (20..=1000).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Strips surrounding quotes and requires the `ajax:<digits>` shape.
pub fn normalise_jsessionid(value: &str) -> Option<String> {
    let v = value.trim().trim_matches('"');
    let digits = v.strip_prefix("ajax:")?;
    (v.len() <= 128 && !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()))
        .then(|| v.to_owned())
}

fn entry(account: &str) -> Result<lumina_auth::keyring::Entry, String> {
    if !valid_account_id(account) {
        return Err("ID tài khoản LinkedIn không hợp lệ.".into());
    }
    lumina_auth::keyring::Entry::new(SERVICE, account)
        .map_err(|_| "Không truy cập được kho khóa hệ điều hành.".into())
}

pub fn encode(li_at: &str, jsessionid: &str) -> String {
    json!({"li_at": li_at, "jsessionid": jsessionid}).to_string()
}

pub fn decode(raw: &str) -> Option<(String, String)> {
    let v: Value = serde_json::from_str(raw).ok()?;
    let li_at = v.get("li_at")?.as_str()?;
    let js = normalise_jsessionid(v.get("jsessionid")?.as_str()?)?;
    valid_li_at(li_at).then(|| (li_at.to_owned(), js))
}

pub fn save(account: &str, li_at: &str, jsessionid: &str) -> Result<(), String> {
    entry(account)?
        .set_password(&encode(li_at, jsessionid))
        .map_err(|_| "Không lưu được phiên vào kho khóa hệ điều hành.".into())
}

pub fn load(account: &str) -> Result<Option<(String, String)>, String> {
    match entry(account)?.get_password() {
        Ok(raw) if raw.len() <= MAX_SECRET => decode(&raw)
            .map(Some)
            .ok_or_else(|| "Phiên LinkedIn đã lưu không hợp lệ.".to_owned()),
        Ok(_) => Err("Phiên LinkedIn đã lưu không hợp lệ.".into()),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("Không mở được kho khóa hệ điều hành.".into()),
    }
}

fn delete_verified(
    mut delete: impl FnMut() -> keyring::Result<()>,
    mut exists: impl FnMut() -> keyring::Result<bool>,
) -> Result<(), String> {
    match delete() {
        Ok(()) => {}
        Err(keyring::Error::NoEntry) => return Ok(()),
        Err(_) => return Err("Không xóa được mục trong kho khóa hệ điều hành.".into()),
    }
    confirm_deleted(exists())
}

fn confirm_deleted(exists: keyring::Result<bool>) -> Result<(), String> {
    match exists {
        Ok(false) | Err(keyring::Error::NoEntry) => Ok(()),
        Ok(true) => Err("Kho khóa chưa xóa mục đã yêu cầu.".into()),
        Err(_) => Err("Không xác nhận được mục đã được xóa khỏi kho khóa.".into()),
    }
}

pub fn remove(account: &str) -> Result<(), String> {
    let item = entry(account)?;
    delete_verified(
        || item.delete_credential(),
        || item.get_password().map(|_| true),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cookie_shapes() {
        assert!(valid_li_at(&"A".repeat(20)));
        assert!(!valid_li_at(&"A".repeat(19)));
        assert!(!valid_li_at(&format!("{}; x=1", "A".repeat(20))));
        assert!(!valid_li_at(&"A".repeat(1001)));
        assert_eq!(
            normalise_jsessionid("\"ajax:123456\"").as_deref(),
            Some("ajax:123456")
        );
        assert_eq!(normalise_jsessionid("ajax:1").as_deref(), Some("ajax:1"));
        assert!(normalise_jsessionid("ajax:").is_none());
        assert!(normalise_jsessionid("ajax:12x").is_none());
        assert!(normalise_jsessionid("abc").is_none());
        assert!(normalise_jsessionid("ajax:1\r\nX: y").is_none());
    }
    #[test]
    fn account_ids() {
        assert!(valid_account_id("ACoAAB-_x1"));
        assert!(!valid_account_id("a/b"));
        assert!(!valid_account_id(""));
    }
    #[test]
    fn secret_roundtrip() {
        let li = "A".repeat(30);
        assert_eq!(
            decode(&encode(&li, "ajax:42")),
            Some((li, "ajax:42".to_owned()))
        );
        assert!(decode("{}").is_none());
        assert!(decode("nope").is_none());
    }
    #[test]
    fn deletion_requires_absence_confirmation() {
        assert!(delete_verified(|| Err(keyring::Error::NoEntry), || panic!("no lookup")).is_ok());
        assert!(delete_verified(|| Ok(()), || Ok(true)).is_err());
        assert!(delete_verified(|| Ok(()), || Err(keyring::Error::NoEntry)).is_ok());
    }
}
