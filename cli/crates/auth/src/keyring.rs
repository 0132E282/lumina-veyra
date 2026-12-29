//! Where the app keeps its secrets (Zalo session, mail tokens, page tokens, API keys).
//!
//! Release builds use the operating system's keychain. Development builds (`cargo run`, `tauri dev`) get a new binary
//! signature on every compile, so macOS asks for the keychain password again each time. To keep development smooth they use a
//! private file instead (owner-only permissions, plain text, never in a release). Set `LUMINA_USE_KEYCHAIN=1` to use the
//! keychain in development as well. Items that already live in the keychain are copied to the file the first time they are read
//! (one last prompt per item).
//!
//! The API mirrors `keyring::Entry` and returns `keyring::Error`, so callers did not have to change how they handle errors.
use std::path::PathBuf;

use sha2::{Digest, Sha256};

pub fn delete_verified(
    mut delete: impl FnMut() -> keyring::Result<()>,
    mut exists: impl FnMut() -> keyring::Result<bool>,
) -> Result<(), String> {
    match delete() {
        Ok(()) => {}
        Err(keyring::Error::NoEntry) => return Ok(()),
        Err(_) => return Err("Không xóa được mục trong kho khóa hệ điều hành.".into()),
    }
    verify_absence(exists())
}

fn verify_absence(result: keyring::Result<bool>) -> Result<(), String> {
    match result {
        Ok(false) | Err(keyring::Error::NoEntry) => Ok(()),
        Ok(true) => Err("Kho khóa chưa xóa mục đã yêu cầu.".into()),
        Err(_) => Err("Không xác nhận được mục đã được xóa khỏi kho khóa.".into()),
    }
}

pub struct Entry {
    inner: Inner,
}

#[cfg(not(debug_assertions))]
type Inner = keyring::Entry;
#[cfg(debug_assertions)]
type Inner = Dev;

impl Entry {
    pub fn new(service: &str, user: &str) -> keyring::Result<Self> {
        #[cfg(not(debug_assertions))]
        {
            Ok(Self {
                inner: keyring::Entry::new(service, user)?,
            })
        }
        #[cfg(debug_assertions)]
        {
            Ok(Self {
                inner: Dev::new(service, user),
            })
        }
    }
    pub fn get_password(&self) -> keyring::Result<String> {
        self.inner.get_password()
    }
    pub fn set_password(&self, value: &str) -> keyring::Result<()> {
        self.inner.set_password(value)
    }
    pub fn delete_credential(&self) -> keyring::Result<()> {
        self.inner.delete_credential()
    }
}

#[cfg(debug_assertions)]
pub struct Dev {
    service: String,
    user: String,
    path: PathBuf,
}

#[cfg(debug_assertions)]
fn io_error(e: std::io::Error) -> keyring::Error {
    keyring::Error::PlatformFailure(Box::new(e))
}

/// File of one secret under `dir`: names are hashes, so no address or id appears in a file name.
#[cfg_attr(not(debug_assertions), allow(dead_code))]
pub fn secret_path(dir: &std::path::Path, service: &str, user: &str) -> PathBuf {
    let service_hash = format!("{:x}", Sha256::digest(service.as_bytes()));
    let user_hash = format!("{:x}", Sha256::digest(user.as_bytes()));
    dir.join(&service_hash[..16]).join(user_hash)
}

#[cfg_attr(not(debug_assertions), allow(dead_code))]
fn default_dir() -> PathBuf {
    dirs::data_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("app.luminaveyra.desktop")
        .join("dev-secrets")
}

#[cfg_attr(not(debug_assertions), allow(dead_code))]
pub fn write_secret(path: &std::path::Path, value: &str) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(parent, std::fs::Permissions::from_mode(0o700));
        }
    }
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        return std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)
            .and_then(|mut f| f.write_all(value.as_bytes()));
    }
    #[cfg(not(unix))]
    {
        std::fs::write(path, value)
    }
}

#[cfg(debug_assertions)]
impl Dev {
    fn new(service: &str, user: &str) -> Self {
        Dev {
            service: service.to_owned(),
            user: user.to_owned(),
            path: secret_path(&default_dir(), service, user),
        }
    }
    fn use_keychain() -> bool {
        std::env::var_os("LUMINA_USE_KEYCHAIN").is_some()
    }
    fn keychain(&self) -> keyring::Result<keyring::Entry> {
        keyring::Entry::new(&self.service, &self.user)
    }

    fn get_password(&self) -> keyring::Result<String> {
        if Self::use_keychain() {
            return self.keychain()?.get_password();
        }
        match std::fs::read_to_string(&self.path) {
            Ok(value) => Ok(value),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                // Not copied yet: an older build may have stored it in the keychain.
                let value = self.keychain()?.get_password()?;
                let _ = write_secret(&self.path, &value);
                Ok(value)
            }
            Err(e) => Err(io_error(e)),
        }
    }
    fn set_password(&self, value: &str) -> keyring::Result<()> {
        if Self::use_keychain() {
            return self.keychain()?.set_password(value);
        }
        write_secret(&self.path, value).map_err(io_error)
    }
    fn delete_credential(&self) -> keyring::Result<()> {
        if Self::use_keychain() {
            return self.keychain()?.delete_credential();
        }
        match std::fs::remove_file(&self.path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(keyring::Error::NoEntry),
            Err(e) => Err(io_error(e)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn secrets_are_files_with_hashed_names_and_private_permissions() {
        let dir = std::env::temp_dir().join(format!("lumina-secret-test-{}", std::process::id()));
        let path = secret_path(&dir, "svc", "me@example.com");
        assert!(!path.to_string_lossy().contains("example"));
        write_secret(&path, "token-1").unwrap();
        write_secret(&path, "token-2").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "token-2");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&path).unwrap().permissions().mode() & 0o077,
                0
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
