//! Capability registry (system/data-and-contracts.md section 5). Every capability row is tied to an
//! account_id and is available | unsupported | unverified with a reason and version.
//! Declaring a capability in a descriptor makes it `unverified`, never `available`.

use lumina_veyra_store::{Store, StoreError};
use std::collections::HashMap;

pub const ALL_CAPABILITIES: [&str; 12] = [
    "list_conversations", "read_messages", "history_backfill", "send_text", "send_attachment", "mark_read",
    "publish_video", "publish_text", "provider_schedule", "reconcile_send", "reconcile_publish", "inbound_push",
];

#[derive(Debug, Clone)]
pub struct ConnectorDescriptor {
    pub provider: &'static str,
    pub account_kind: &'static str,
    pub version: u32,
    pub declared: Vec<&'static str>,
    pub auth_method: &'static str,
}

#[derive(Debug, Default)]
pub struct Registry {
    descriptors: HashMap<(String, String), ConnectorDescriptor>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum RegistryError {
    Duplicate,
    UnknownCapability(String),
}

impl Registry {
    pub fn register(&mut self, d: ConnectorDescriptor) -> Result<(), RegistryError> {
        if let Some(bad) = d.declared.iter().find(|c| !ALL_CAPABILITIES.contains(c)) {
            return Err(RegistryError::UnknownCapability((*bad).to_owned()));
        }
        let key = (d.provider.to_owned(), d.account_kind.to_owned());
        if self.descriptors.contains_key(&key) {
            return Err(RegistryError::Duplicate);
        }
        self.descriptors.insert(key, d);
        Ok(())
    }

    pub fn get(&self, provider: &str, kind: &str) -> Option<&ConnectorDescriptor> {
        self.descriptors.get(&(provider.to_owned(), kind.to_owned()))
    }

    /// Writes one row per known capability for the account: declared -> unverified,
    /// everything else -> unsupported with a reason. Existing `available` rows are not downgraded.
    pub fn apply_to_account(&self, store: &Store, account_id: &str, provider: &str, kind: &str) -> Result<(), StoreError> {
        let d = self.get(provider, kind).ok_or(StoreError::NotFound)?;
        for cap in ALL_CAPABILITIES {
            if let Some((support, _, _)) = store.capability(account_id, cap)? {
                if support == "available" && d.declared.contains(&cap) {
                    continue;
                }
            }
            if d.declared.contains(&cap) {
                store.upsert_capability(account_id, cap, "unverified", Some("Chưa kiểm chứng với tài khoản này"), None)?;
            } else {
                store.upsert_capability(account_id, cap, "unsupported", Some("Connector không hỗ trợ"), None)?;
            }
        }
        Ok(())
    }
}

/// Marks a capability available after a successful probe on that account.
pub fn mark_verified(store: &Store, account_id: &str, capability: &str, now: i64) -> Result<(), StoreError> {
    store.upsert_capability(account_id, capability, "available", None, Some(now))
}

#[derive(Debug, PartialEq, Eq)]
pub struct CapabilityDenied {
    pub support: String,
    pub reason: Option<String>,
}

/// Action gate: only `available` passes. unverified/unsupported/unregistered carry a reason for the UI.
pub fn check_action(store: &Store, account_id: &str, capability: &str) -> Result<Result<(), CapabilityDenied>, StoreError> {
    Ok(match store.capability(account_id, capability)? {
        Some((s, _, _)) if s == "available" => Ok(()),
        Some((s, reason, _)) => Err(CapabilityDenied { support: s, reason }),
        None => Err(CapabilityDenied { support: "unverified".into(), reason: Some("Chưa đăng ký capability".into()) }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn desc() -> ConnectorDescriptor {
        ConnectorDescriptor { provider: "fake", account_kind: "email", version: 1, declared: vec!["list_conversations", "send_text"], auth_method: "oauth" }
    }

    #[test]
    fn declared_is_unverified_until_probed_and_scoped_per_account() {
        let store = Store::open_in_memory().unwrap();
        store.insert_account("a1", "fake", "email", "u1", "One").unwrap();
        store.insert_account("a2", "fake", "email", "u2", "Two").unwrap();
        let mut reg = Registry::default();
        reg.register(desc()).unwrap();
        assert_eq!(reg.register(desc()), Err(RegistryError::Duplicate));
        reg.apply_to_account(&store, "a1", "fake", "email").unwrap();
        reg.apply_to_account(&store, "a2", "fake", "email").unwrap();
        let denied = check_action(&store, "a1", "send_text").unwrap().unwrap_err();
        assert_eq!(denied.support, "unverified");
        assert_eq!(check_action(&store, "a1", "publish_video").unwrap().unwrap_err().support, "unsupported");
        mark_verified(&store, "a1", "send_text", 5).unwrap();
        assert!(check_action(&store, "a1", "send_text").unwrap().is_ok());
        assert!(check_action(&store, "a2", "send_text").unwrap().is_err(), "verification is per account");
        // Re-applying must not downgrade a verified capability; version bumps are tracked.
        reg.apply_to_account(&store, "a1", "fake", "email").unwrap();
        assert!(check_action(&store, "a1", "send_text").unwrap().is_ok());
        assert!(store.capability("a1", "send_text").unwrap().unwrap().2 >= 2);
        assert_eq!(check_action(&store, "nope", "send_text").unwrap().unwrap_err().support, "unverified");
        assert!(Registry::default().register(ConnectorDescriptor { declared: vec!["bogus"], ..desc() }).is_err());
    }
}
