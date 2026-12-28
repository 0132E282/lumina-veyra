//! Zalo credentials are kept in the OS vault and never returned to the webview.
use serde_json::Value;
const SERVICE: &str = "lumina-veyra-zalo";
fn entry(account: &str) -> Result<crate::keyring::Entry, String> {
    if account.is_empty() || account.len() > 128 || !account.bytes().all(|b| b.is_ascii_digit()) {
        return Err("Tài khoản Zalo không hợp lệ.".into());
    }
    crate::keyring::Entry::new(SERVICE, account)
        .map_err(|_| "Không truy cập được kho khóa hệ điều hành.".into())
}
fn current_entry() -> Result<crate::keyring::Entry, String> {
    crate::keyring::Entry::new(SERVICE, "current-account")
        .map_err(|_| "Không truy cập được kho khóa hệ điều hành.".into())
}
pub fn current() -> Result<Option<String>, String> {
    match current_entry()?.get_password() {
        Ok(value)
            if !value.is_empty()
                && value.len() <= 128
                && value.bytes().all(|b| b.is_ascii_digit()) =>
        {
            Ok(Some(value))
        }
        Ok(_) => Err("Định danh phiên Zalo đã lưu không hợp lệ.".into()),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("Không mở được kho khóa hệ điều hành.".into()),
    }
}
pub fn set_current(account: &str) -> Result<(), String> {
    let _ = entry(account)?;
    current_entry()?
        .set_password(account)
        .map_err(|_| "Không lưu được thông tin phiên Zalo.".into())
}
fn valid(value: &Value) -> bool {
    let text = |key: &str| {
        value
            .get(key)
            .and_then(Value::as_str)
            .is_some_and(|s| !s.is_empty() && s.len() <= 4096 && !s.chars().any(char::is_control))
    };
    value.is_object()
        && text("imei")
        && text("userAgent")
        && value
            .get("cookie")
            .and_then(Value::as_array)
            .is_some_and(|cookies| !cookies.is_empty() && cookies.len() <= 256)
        && serde_json::to_vec(value).is_ok_and(|bytes| bytes.len() <= 131_072)
}
pub fn save(account: &str, credentials: &Value) -> Result<(), String> {
    if !valid(credentials) {
        return Err("Phiên Zalo không hợp lệ.".into());
    }
    let value = serde_json::to_string(credentials).map_err(|_| "Không lưu được phiên Zalo.")?;
    entry(account)?
        .set_password(&value)
        .map_err(|_| "Không lưu được phiên vào kho khóa hệ điều hành.".into())
}
pub fn load(account: &str) -> Result<Option<Value>, String> {
    let text = match entry(account)?.get_password() {
        Ok(value) => value,
        Err(keyring::Error::NoEntry) => return Ok(None),
        Err(_) => return Err("Không mở được kho khóa hệ điều hành.".into()),
    };
    if text.len() > 131_072 {
        return Err("Phiên Zalo đã lưu không hợp lệ.".into());
    }
    let value: Value =
        serde_json::from_str(&text).map_err(|_| "Phiên Zalo đã lưu không hợp lệ.")?;
    if !valid(&value) {
        return Err("Phiên Zalo đã lưu không hợp lệ.".into());
    }
    Ok(Some(value))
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
    match exists() {
        Ok(false) | Err(keyring::Error::NoEntry) => Ok(()),
        Ok(true) => Err("Kho khóa chưa xóa mục đã yêu cầu.".into()),
        Err(_) => Err("Không xác nhận được mục đã được xóa khỏi kho khóa.".into()),
    }
}
fn remove_entry(item: &crate::keyring::Entry) -> Result<(), String> {
    delete_verified(
        || item.delete_credential(),
        || item.get_password().map(|_| true),
    )
}
/// Caller must have already established that this is not the current account.
pub fn remove_noncurrent(account: &str) -> Result<(), String> {
    remove_entry(&entry(account)?)
}
/// Caller must hold the session lifecycle lock and have read the current account.
pub fn remove_known_current(account: &str) -> Result<(), String> {
    remove_entry(&entry(account)?)?;
    remove_entry(&current_entry()?)
}

#[cfg(test)]
mod tests {
    use super::valid;
    use serde_json::json;
    #[test]
    fn deletion_requires_absence_confirmation() {
        use super::delete_verified;
        assert!(delete_verified(
            || Err(keyring::Error::NoEntry),
            || Err(keyring::Error::NoEntry)
        )
        .is_ok());
        assert!(delete_verified(
            || Err(keyring::Error::NoEntry),
            || panic!("missing entries need no second lookup")
        )
        .is_ok());
        assert!(delete_verified(|| Ok(()), || Ok(true)).is_err());
        assert!(delete_verified(|| Ok(()), || Err(keyring::Error::NoEntry)).is_ok());
        assert!(delete_verified(
            || Err(keyring::Error::NoStorageAccess(Box::new(
                std::io::Error::other("locked")
            ))),
            || Ok(false)
        )
        .is_err());
    }
    #[test]
    fn credential_shape_validation_is_pure() {
        assert!(valid(
            &json!({"cookie":[{"key":"dummy","value":"dummy"}],"imei":"dummy","userAgent":"dummy"})
        ));
        assert!(!valid(
            &json!({"cookie":[],"imei":"dummy","userAgent":"dummy"})
        ));
        assert!(!valid(
            &json!({"cookie":[{}],"imei":"\n","userAgent":"dummy"})
        ));
    }
}
