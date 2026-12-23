//! Vault boundary. Credentials live ONLY behind this trait (OS keychain in production);
//! the database stores an opaque `secret_ref`. The secret type never prints its value.

use std::collections::HashMap;
use std::fmt;
use std::sync::Mutex;

/// Credential bytes wrapper with redacted Debug/Display so it cannot leak through logs or errors.
pub struct Secret(String);

impl Secret {
    pub fn new(value: impl Into<String>) -> Self {
        Secret(value.into())
    }
    pub fn expose(&self) -> &str {
        &self.0
    }
}
impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Secret(<redacted>)")
    }
}
impl fmt::Display for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("<redacted>")
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VaultError {
    /// Vault is locked (e.g. keychain locked); user must unlock.
    Locked,
    /// User or OS denied access.
    Denied,
    NotFound,
    Unavailable,
}

impl fmt::Display for VaultError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            VaultError::Locked => "vault locked",
            VaultError::Denied => "vault access denied",
            VaultError::NotFound => "secret not found",
            VaultError::Unavailable => "vault unavailable",
        })
    }
}
impl std::error::Error for VaultError {}

pub trait Vault: Send + Sync {
    fn put(&self, secret_ref: &str, secret: &Secret) -> Result<(), VaultError>;
    fn get(&self, secret_ref: &str) -> Result<Secret, VaultError>;
    /// Deleting a missing secret succeeds (idempotent logout).
    fn delete(&self, secret_ref: &str) -> Result<(), VaultError>;
}

/// In-memory vault for tests and fixtures only; never used as a production fallback.
#[derive(Default)]
pub struct MemoryVault {
    items: Mutex<HashMap<String, String>>,
    mode: Mutex<Option<VaultError>>,
}

impl MemoryVault {
    pub fn new() -> Self {
        Self::default()
    }
    /// Simulates a locked/denied vault: every call fails with `error` until cleared.
    pub fn fail_with(&self, error: Option<VaultError>) {
        *self.mode.lock().unwrap() = error;
    }
    pub fn len(&self) -> usize {
        self.items.lock().unwrap().len()
    }
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
    fn check(&self) -> Result<(), VaultError> {
        match *self.mode.lock().unwrap() {
            Some(e) => Err(e),
            None => Ok(()),
        }
    }
}

impl Vault for MemoryVault {
    fn put(&self, secret_ref: &str, secret: &Secret) -> Result<(), VaultError> {
        self.check()?;
        self.items.lock().unwrap().insert(secret_ref.to_owned(), secret.expose().to_owned());
        Ok(())
    }
    fn get(&self, secret_ref: &str) -> Result<Secret, VaultError> {
        self.check()?;
        self.items.lock().unwrap().get(secret_ref).map(|s| Secret::new(s.clone())).ok_or(VaultError::NotFound)
    }
    fn delete(&self, secret_ref: &str) -> Result<(), VaultError> {
        self.check()?;
        self.items.lock().unwrap().remove(secret_ref);
        Ok(())
    }
}

/// macOS Keychain adapter. Compiles on macOS only; NOT exercised by automated tests
/// (would write to the user's real keychain). Windows Credential Manager adapter is not implemented.
#[cfg(target_os = "macos")]
pub struct KeychainVault {
    service: String,
}

#[cfg(target_os = "macos")]
impl KeychainVault {
    pub fn new(service: &str) -> Self {
        Self { service: service.to_owned() }
    }
    fn map(e: security_framework::base::Error) -> VaultError {
        match e.code() {
            -25308 => VaultError::Locked,          // errSecInteractionNotAllowed
            -25293 | -128 | -25295 => VaultError::Denied, // auth failed / user canceled / no access
            -25300 => VaultError::NotFound,        // errSecItemNotFound
            _ => VaultError::Unavailable,
        }
    }
}

#[cfg(target_os = "macos")]
impl Vault for KeychainVault {
    fn put(&self, secret_ref: &str, secret: &Secret) -> Result<(), VaultError> {
        security_framework::passwords::set_generic_password(&self.service, secret_ref, secret.expose().as_bytes())
            .map_err(Self::map)
    }
    fn get(&self, secret_ref: &str) -> Result<Secret, VaultError> {
        let bytes = security_framework::passwords::get_generic_password(&self.service, secret_ref).map_err(Self::map)?;
        String::from_utf8(bytes).map(Secret::new).map_err(|_| VaultError::Unavailable)
    }
    fn delete(&self, secret_ref: &str) -> Result<(), VaultError> {
        match security_framework::passwords::delete_generic_password(&self.service, secret_ref) {
            Ok(()) => Ok(()),
            Err(e) if e.code() == -25300 => Ok(()),
            Err(e) => Err(Self::map(e)),
        }
    }
}
