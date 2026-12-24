//! Messenger Page access tokens live in the OS vault and never reach the webview.
const SERVICE: &str = "lumina-veyra-messenger";

pub fn valid_page_id(id: &str) -> bool { !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_digit()) }

fn entry(page_id: &str) -> Result<crate::storage::keyring::Entry, String> {
    if !valid_page_id(page_id) { return Err("ID Page không hợp lệ.".into()); }
    crate::storage::keyring::Entry::new(SERVICE, page_id).map_err(|_| "Không truy cập được kho khóa hệ điều hành.".into())
}

pub fn save(page_id: &str, token: &str) -> Result<(), String> {
    entry(page_id)?.set_password(token).map_err(|_| "Không lưu được token vào kho khóa hệ điều hành.".into())
}

pub fn load(page_id: &str) -> Result<Option<String>, String> {
    match entry(page_id)?.get_password() {
        Ok(token) if !token.is_empty() && token.len() <= 4096 => Ok(Some(token)),
        Ok(_) => Err("Token Page đã lưu không hợp lệ.".into()),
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
    match exists() {
        Ok(false) | Err(keyring::Error::NoEntry) => Ok(()),
        Ok(true) => Err("Kho khóa chưa xóa mục đã yêu cầu.".into()),
        Err(_) => Err("Không xác nhận được mục đã được xóa khỏi kho khóa.".into()),
    }
}

pub fn remove(page_id: &str) -> Result<(), String> {
    let item = entry(page_id)?;
    delete_verified(|| item.delete_credential(), || item.get_password().map(|_| true))
}

#[cfg(test)]
mod tests {
    use super::{delete_verified, valid_page_id};
    #[test]
    fn page_ids_are_digits_only() {
        assert!(valid_page_id("123456"));
        assert!(!valid_page_id(""));
        assert!(!valid_page_id("12/../3"));
        assert!(!valid_page_id(&"1".repeat(129)));
    }
    #[test]
    fn deletion_requires_absence_confirmation() {
        assert!(delete_verified(|| Err(keyring::Error::NoEntry), || panic!("no lookup")).is_ok());
        assert!(delete_verified(|| Ok(()), || Ok(true)).is_err());
        assert!(delete_verified(|| Ok(()), || Err(keyring::Error::NoEntry)).is_ok());
    }
}
