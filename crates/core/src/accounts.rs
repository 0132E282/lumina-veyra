//! Account lifecycle. Credential goes to the vault first; the DB only receives `secret_ref`.
//! Every account is identified by (provider, kind, remote_user_id) so two accounts of one
//! provider stay independent.

use crate::vault::{Secret, Vault, VaultError};
use lumina_veyra_store::{Store, StoreError};

#[derive(Debug)]
pub enum AccountError {
    Store(StoreError),
    Vault(VaultError),
}
impl From<StoreError> for AccountError {
    fn from(e: StoreError) -> Self {
        AccountError::Store(e)
    }
}
impl From<VaultError> for AccountError {
    fn from(e: VaultError) -> Self {
        AccountError::Vault(e)
    }
}

pub struct AccountService<'a, V: Vault> {
    pub store: &'a Store,
    pub vault: &'a V,
}

pub fn secret_ref_for(account_id: &str) -> String {
    format!("veyra/account/{account_id}")
}

impl<'a, V: Vault> AccountService<'a, V> {
    /// Connects an account. If the DB write fails the vault entry is removed again, so no
    /// orphan credential remains.
    pub fn connect(&self, account_id: &str, provider: &str, kind: &str, remote_user_id: &str, display_name: &str, credential: &Secret) -> Result<(), AccountError> {
        let secret_ref = secret_ref_for(account_id);
        self.vault.put(&secret_ref, credential)?;
        let result = self
            .store
            .insert_account(account_id, provider, kind, remote_user_id, display_name)
            .and_then(|_| self.store.set_account_state(account_id, "connected", Some(&secret_ref)));
        if let Err(e) = result {
            let _ = self.vault.delete(&secret_ref);
            return Err(e.into());
        }
        Ok(())
    }

    /// Logout: remove the credential, clear secret_ref, mark disconnected. Cached data is kept.
    /// If the vault is locked/denied the account is left unchanged and the error is returned.
    pub fn disconnect(&self, account_id: &str) -> Result<(), AccountError> {
        if let Some(secret_ref) = self.store.account_secret_ref(account_id)? {
            self.vault.delete(&secret_ref)?;
        }
        self.store.set_account_state(account_id, "disconnected", None)?;
        Ok(())
    }

    pub fn reconnect(&self, account_id: &str, credential: &Secret) -> Result<(), AccountError> {
        self.store.account_state(account_id)?; // NotFound if unknown
        let secret_ref = secret_ref_for(account_id);
        self.vault.put(&secret_ref, credential)?;
        self.store.set_account_state(account_id, "connected", Some(&secret_ref))?;
        Ok(())
    }

    /// Reads the credential for native use. Vault failure marks nothing connected and surfaces as-is.
    pub fn credential(&self, account_id: &str) -> Result<Secret, AccountError> {
        let secret_ref = self.store.account_secret_ref(account_id)?.ok_or(VaultError::NotFound)?;
        Ok(self.vault.get(&secret_ref)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::MemoryVault;

    fn setup() -> (Store, MemoryVault) {
        (Store::open_in_memory().unwrap(), MemoryVault::new())
    }

    #[test]
    fn two_accounts_same_provider_are_independent_and_db_holds_no_secret() {
        let (store, vault) = setup();
        let svc = AccountService { store: &store, vault: &vault };
        svc.connect("a1", "gmail", "email", "u1", "One", &Secret::new("tok-ONE")).unwrap();
        svc.connect("a2", "gmail", "email", "u2", "Two", &Secret::new("tok-TWO")).unwrap();
        assert_eq!(store.account_count("gmail").unwrap(), 2);
        assert_eq!(svc.credential("a1").unwrap().expose(), "tok-ONE");
        assert_eq!(svc.credential("a2").unwrap().expose(), "tok-TWO");
        assert_eq!(store.account_secret_ref("a1").unwrap().as_deref(), Some("veyra/account/a1"));
        // Duplicate identity is rejected and leaves no orphan secret.
        let before = vault.len();
        assert!(svc.connect("a3", "gmail", "email", "u1", "Dup", &Secret::new("tok-DUP")).is_err());
        assert_eq!(vault.len(), before);
        assert!(format!("{:?}", Secret::new("tok-ONE")).find("tok-ONE").is_none());
    }

    #[test]
    fn vault_locked_or_denied_never_connects_or_loses_state() {
        let (store, vault) = setup();
        let svc = AccountService { store: &store, vault: &vault };
        vault.fail_with(Some(VaultError::Locked));
        assert!(matches!(svc.connect("a1", "gmail", "email", "u1", "One", &Secret::new("x")), Err(AccountError::Vault(VaultError::Locked))));
        assert_eq!(store.account_count("gmail").unwrap(), 0, "no account row without a stored credential");
        vault.fail_with(None);
        svc.connect("a1", "gmail", "email", "u1", "One", &Secret::new("x")).unwrap();
        vault.fail_with(Some(VaultError::Denied));
        assert!(matches!(svc.credential("a1"), Err(AccountError::Vault(VaultError::Denied))));
        assert!(matches!(svc.disconnect("a1"), Err(AccountError::Vault(VaultError::Denied))));
        assert_eq!(store.account_state("a1").unwrap(), "connected", "failed logout leaves state unchanged");
    }

    #[test]
    fn logout_then_reconnect() {
        let (store, vault) = setup();
        let svc = AccountService { store: &store, vault: &vault };
        svc.connect("a1", "gmail", "email", "u1", "One", &Secret::new("old")).unwrap();
        svc.disconnect("a1").unwrap();
        assert_eq!(store.account_state("a1").unwrap(), "disconnected");
        assert_eq!(store.account_secret_ref("a1").unwrap(), None);
        assert!(vault.is_empty());
        assert!(matches!(svc.credential("a1"), Err(AccountError::Vault(VaultError::NotFound))));
        svc.reconnect("a1", &Secret::new("new")).unwrap();
        assert_eq!(svc.credential("a1").unwrap().expose(), "new");
        assert_eq!(store.account_state("a1").unwrap(), "connected");
        svc.disconnect("a1").unwrap();
        svc.disconnect("a1").unwrap(); // idempotent
    }
}
