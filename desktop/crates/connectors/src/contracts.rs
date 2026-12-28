//! Connector contract harness with a fake provider. This proves the host-side behaviour
//! (cursor/tombstone/idempotency/fault handling/account isolation) against scripted faults.
//! It is contract-mock evidence only and says nothing about any real provider.

use lumina_veyra_store::{ConversationUpsert, MessageUpsert, Store, StoreError, SyncPage};
use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProviderError {
    Unauthorized,
    Forbidden,
    RateLimited { retry_after_ms: u64 },
    /// Request may or may not have been processed.
    Timeout,
}

#[derive(Debug, Clone)]
pub struct RemoteConversation {
    pub remote_id: String,
    pub subject: Option<String>,
    pub last_activity_at: i64,
    pub unread: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct RemoteMessage {
    pub remote_id: String,
    pub conversation_remote_id: String,
    pub text: String,
    pub remote_at: i64,
}

#[derive(Debug, Clone, Default)]
pub struct RemotePage {
    /// Account the provider says these items belong to; the host verifies it.
    pub account_id: String,
    pub conversations: Vec<RemoteConversation>,
    pub messages: Vec<RemoteMessage>,
    pub tombstones: Vec<String>,
    pub next_cursor: Option<String>,
    pub is_complete: bool,
}

pub trait AccountConnector {
    fn sync_page(&self, cursor: Option<&str>) -> Result<RemotePage, ProviderError>;
    /// Must be idempotent per key: a repeated key returns the same remote id.
    fn send_message(&self, idempotency_key: &str, text: &str) -> Result<String, ProviderError>;
    fn reconcile_message(&self, idempotency_key: &str) -> Result<Option<String>, ProviderError>;
}

/// Scripted fake. `pages` maps cursor ("" = start) to a page; `faults` are popped per call.
#[derive(Default)]
pub struct FakeProvider {
    pub pages: HashMap<String, RemotePage>,
    faults: Mutex<VecDeque<ProviderError>>,
    /// If true, send_message records the message and THEN times out (unknown result).
    pub timeout_after_commit: bool,
    sent: Mutex<HashMap<String, String>>,
    pub send_calls: Mutex<u32>,
}

impl FakeProvider {
    pub fn inject(&self, e: ProviderError) {
        self.faults.lock().unwrap().push_back(e);
    }
    pub fn sent_count(&self) -> usize {
        self.sent.lock().unwrap().len()
    }
    fn next_fault(&self) -> Option<ProviderError> {
        self.faults.lock().unwrap().pop_front()
    }
}

impl AccountConnector for FakeProvider {
    fn sync_page(&self, cursor: Option<&str>) -> Result<RemotePage, ProviderError> {
        if let Some(f) = self.next_fault() {
            return Err(f);
        }
        Ok(self.pages.get(cursor.unwrap_or("")).cloned().unwrap_or_default())
    }
    fn send_message(&self, key: &str, _text: &str) -> Result<String, ProviderError> {
        *self.send_calls.lock().unwrap() += 1;
        if let Some(f) = self.next_fault() {
            return Err(f);
        }
        let mut sent = self.sent.lock().unwrap();
        let n = sent.len();
        let id = sent.entry(key.to_owned()).or_insert_with(|| format!("remote-{n}")).clone();
        drop(sent);
        if self.timeout_after_commit {
            return Err(ProviderError::Timeout);
        }
        Ok(id)
    }
    fn reconcile_message(&self, key: &str) -> Result<Option<String>, ProviderError> {
        if let Some(f) = self.next_fault() {
            return Err(f);
        }
        Ok(self.sent.lock().unwrap().get(key).cloned())
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum SyncOutcome {
    /// One page applied; `more` mirrors !is_complete.
    Applied { more: bool },
    ReauthRequired,
    Forbidden,
    RateLimited { retry_after_ms: u64 },
    /// Network timeout on a read: nothing written, safe to retry.
    RetryLater,
}

fn local_id(account_id: &str, remote: &str) -> String {
    format!("{account_id}:{remote}")
}

/// Pulls one page from `connector` for `account_id` and applies it atomically with its cursor.
/// Errors never advance the cursor. Store rejects items whose account differs.
pub fn sync_once(store: &Store, connector: &dyn AccountConnector, account_id: &str, scope: &str, now_ms: i64) -> Result<SyncOutcome, StoreError> {
    let cursor = store.sync_cursor(account_id, scope)?;
    let remote = match connector.sync_page(cursor.as_deref()) {
        Ok(p) => p,
        Err(ProviderError::Unauthorized) => {
            store.set_account_state(account_id, "reauth_required", store.account_secret_ref(account_id)?.as_deref())?;
            return Ok(SyncOutcome::ReauthRequired);
        }
        Err(ProviderError::Forbidden) => {
            store.upsert_capability(account_id, "read_messages", "unsupported", Some("Provider từ chối quyền (403)"), None)?;
            return Ok(SyncOutcome::Forbidden);
        }
        Err(ProviderError::RateLimited { retry_after_ms }) => return Ok(SyncOutcome::RateLimited { retry_after_ms }),
        Err(ProviderError::Timeout) => return Ok(SyncOutcome::RetryLater),
    };
    let item_account = remote.account_id.as_str();
    let page = SyncPage {
        account_id: account_id.to_owned(),
        resource_scope: scope.to_owned(),
        expected_cursor: cursor,
        next_cursor: remote.next_cursor.clone(),
        conversations: remote
            .conversations
            .iter()
            .map(|c| ConversationUpsert {
                id: local_id(item_account, &c.remote_id),
                account_id: item_account.to_owned(),
                remote_id: c.remote_id.clone(),
                kind: "email".into(),
                subject: c.subject.clone(),
                last_activity_at: Some(c.last_activity_at),
                unread_count: c.unread,
            })
            .collect(),
        messages: remote
            .messages
            .iter()
            .map(|m| MessageUpsert {
                id: local_id(item_account, &m.remote_id),
                account_id: item_account.to_owned(),
                conversation_id: local_id(item_account, &m.conversation_remote_id),
                remote_id: Some(m.remote_id.clone()),
                direction: "inbound".into(),
                text: Some(m.text.clone()),
                remote_at: Some(m.remote_at),
                local_seq: 0,
            })
            .collect(),
        message_tombstones: remote.tombstones.clone(),
        now_ms,
    };
    store.apply_sync_page(&page)?;
    Ok(SyncOutcome::Applied { more: !remote.is_complete })
}

#[derive(Debug, PartialEq, Eq)]
pub enum SendOutcome {
    Sent(String),
    /// Definite pre-dispatch failure; safe to retry later.
    FailedSafe(ProviderError),
    /// Result unknown: MUST reconcile, never re-send blindly.
    Unknown,
}

pub fn send_once(connector: &dyn AccountConnector, idempotency_key: &str, text: &str) -> SendOutcome {
    match connector.send_message(idempotency_key, text) {
        Ok(id) => SendOutcome::Sent(id),
        Err(ProviderError::Timeout) => SendOutcome::Unknown,
        Err(e) => SendOutcome::FailedSafe(e),
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum ReconcileOutcome {
    Sent(String),
    /// Not enough evidence either way.
    NeedsReview,
}

pub fn reconcile(connector: &dyn AccountConnector, idempotency_key: &str) -> ReconcileOutcome {
    match connector.reconcile_message(idempotency_key) {
        Ok(Some(id)) => ReconcileOutcome::Sent(id),
        _ => ReconcileOutcome::NeedsReview,
    }
}
