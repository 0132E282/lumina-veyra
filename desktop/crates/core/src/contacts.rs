//! Local contacts, user-confirmed identity links and local labels. Nothing is merged by name/avatar.

use lumina_veyra_store::{Store, StoreError};
use lumina_veyra_store::rusqlite::params;

#[derive(Debug, PartialEq, Eq)]
pub enum ContactError {
    /// Link requires explicit user confirmation.
    NotConfirmed,
    /// Participant does not belong to the stated account (or does not exist).
    IdentityMismatch,
    Store(String),
}
impl From<StoreError> for ContactError {
    fn from(e: StoreError) -> Self {
        ContactError::Store(e.to_string())
    }
}

pub fn create_contact(store: &Store, id: &str, display_name: &str, notes: Option<&str>, now: i64) -> Result<(), ContactError> {
    store.with_tx(|tx| {
        tx.execute("INSERT INTO contacts (id, display_name, notes, created_at) VALUES (?1,?2,?3,?4)", params![id, display_name, notes, now])?;
        Ok(())
    })?;
    // Contact names are user data, not account-scoped; indexed under the local kind "contact".
    store.index_text("contact", "", id, &format!("{display_name} {}", notes.unwrap_or("")))?;
    Ok(())
}

pub fn link_identity(store: &Store, contact_id: &str, account_id: &str, participant_id: &str, user_confirmed: bool) -> Result<(), ContactError> {
    if !user_confirmed {
        return Err(ContactError::NotConfirmed);
    }
    store
        .with_tx(|tx| {
            let ok: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM participants WHERE id=?1 AND account_id=?2)", params![participant_id, account_id], |r| r.get(0))?;
            if !ok {
                return Ok(Err(ContactError::IdentityMismatch));
            }
            tx.execute("INSERT OR IGNORE INTO contact_identities (contact_id, account_id, participant_id) VALUES (?1,?2,?3)", params![contact_id, account_id, participant_id])?;
            Ok(Ok(()))
        })?
}

/// Local labels have origin='local' and never write to the provider.
pub fn add_local_label(store: &Store, label_id: &str, account_id: &str, name: &str) -> Result<(), ContactError> {
    store.with_tx(|tx| {
        tx.execute("INSERT INTO labels (id, account_id, remote_id, name, origin) VALUES (?1,?2,NULL,?3,'local')", params![label_id, account_id, name])?;
        Ok(())
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_need_confirmation_and_same_account_and_never_auto_merge() {
        let s = Store::open_in_memory().unwrap();
        s.insert_account("a1", "gmail", "email", "u1", "One").unwrap();
        s.insert_account("a2", "zalo", "personal", "u2", "Two").unwrap();
        s.with_tx(|tx| {
            for (id, acc) in [("p1", "a1"), ("p2", "a2")] {
                tx.execute("INSERT INTO participants (id, account_id, remote_id, display_name) VALUES (?1,?2,?1,'Minh')", params![id, acc])?;
            }
            Ok(())
        })
        .unwrap();
        create_contact(&s, "k1", "Minh", Some("khách hàng"), 1).unwrap();
        assert_eq!(link_identity(&s, "k1", "a1", "p1", false), Err(ContactError::NotConfirmed));
        assert_eq!(link_identity(&s, "k1", "a1", "p2", true), Err(ContactError::IdentityMismatch));
        link_identity(&s, "k1", "a1", "p1", true).unwrap();
        let n: i64 = s.with_conn(|c| Ok(c.query_row("SELECT COUNT(*) FROM contact_identities", [], |r| r.get(0))?)).unwrap();
        assert_eq!(n, 1, "same display name on another channel is NOT linked automatically");
        add_local_label(&s, "l1", "a1", "VIP").unwrap();
        let origin: String = s.with_conn(|c| Ok(c.query_row("SELECT origin FROM labels WHERE id='l1'", [], |r| r.get(0))?)).unwrap();
        assert_eq!(origin, "local");
        assert_eq!(s.search("khach hang", &[], &["contact"], 10).unwrap().len(), 1);
    }
}
