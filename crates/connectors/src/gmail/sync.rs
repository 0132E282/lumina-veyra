//! Gmail read sync over `GmailApi` (implemented by a fake in tests; the HTTP client is not written).
//! Cursor = Gmail historyId, committed atomically with each page via the store.
//! Initial backfill pages through messages.list and records coverage; incremental sync uses
//! history.list. An expired historyId (HTTP 404 upstream) triggers a bounded re-backfill that
//! keeps the local cache (upsert only, no deletes).

use lumina_veyra_store::{ConversationUpsert, MessageUpsert, Store, StoreError, SyncPage};

#[derive(Debug, PartialEq, Eq)]
pub enum GmailError {
    HistoryExpired,
    Unauthorized,
    RateLimited,
    Timeout,
}

#[derive(Debug, Clone)]
pub struct GmailMessage {
    pub id: String,
    pub thread_id: String,
    pub subject: String,
    pub snippet: String,
    pub internal_date_ms: i64,
}

pub struct BackfillPage {
    pub messages: Vec<GmailMessage>,
    pub next_page_token: Option<String>,
    /// Mailbox historyId at the time of the first page (cursor to start incremental from).
    pub history_id: String,
}

pub struct HistoryPage {
    pub added: Vec<GmailMessage>,
    pub deleted_ids: Vec<String>,
    pub history_id: String,
    pub next_page_token: Option<String>,
}

pub trait GmailApi {
    fn list_messages(&self, page_token: Option<&str>) -> Result<BackfillPage, GmailError>;
    fn history_list(&self, start_history_id: &str, page_token: Option<&str>) -> Result<HistoryPage, GmailError>;
}

const SCOPE: &str = "gmail";
/// Backfill is bounded by pages per run so one expired cursor cannot trigger an unbounded crawl.
pub const MAX_BACKFILL_PAGES: usize = 20;

#[derive(Debug, PartialEq, Eq)]
pub enum GmailSyncOutcome {
    BackfillPartial { pages: usize },
    BackfillComplete { pages: usize },
    Incremental { added: usize, deleted: usize },
    /// Cursor expired: backfill restarted (cache kept).
    ResetToBackfill,
    ReauthRequired,
    RetryLater,
}

fn to_page(account_id: &str, expected: Option<String>, next: String, msgs: &[GmailMessage], tombstones: Vec<String>, now: i64) -> SyncPage {
    let id = |r: &str| format!("{account_id}:{r}");
    SyncPage {
        account_id: account_id.into(),
        resource_scope: SCOPE.into(),
        expected_cursor: expected,
        next_cursor: Some(next),
        conversations: msgs
            .iter()
            .map(|m| ConversationUpsert { id: id(&m.thread_id), account_id: account_id.into(), remote_id: m.thread_id.clone(), kind: "email".into(), subject: Some(m.subject.clone()), last_activity_at: Some(m.internal_date_ms), unread_count: None })
            .collect(),
        messages: msgs
            .iter()
            .map(|m| MessageUpsert { id: id(&m.id), account_id: account_id.into(), conversation_id: id(&m.thread_id), remote_id: Some(m.id.clone()), direction: "inbound".into(), text: Some(m.snippet.clone()), remote_at: Some(m.internal_date_ms), local_seq: 0 })
            .collect(),
        message_tombstones: tombstones,
        now_ms: now,
    }
}

/// Cursor encodings in sync_states.cursor: `h:<historyId>` (incremental ready) or
/// `b:<pageToken>|<historyId>` (backfill in progress). None = never synced.
pub fn sync(store: &Store, api: &dyn GmailApi, account_id: &str, now: i64) -> Result<GmailSyncOutcome, StoreError> {
    let cursor = store.sync_cursor(account_id, SCOPE)?;
    let result = match cursor.as_deref() {
        Some(c) if c.starts_with("h:") => incremental(store, api, account_id, &c[2..], cursor.clone(), now),
        Some(c) if c.starts_with("b:") => {
            let (token, hist) = c[2..].split_once('|').unwrap_or(("", ""));
            backfill(store, api, account_id, Some(token.to_owned()), Some(hist.to_owned()), cursor.clone(), now)
        }
        _ => backfill(store, api, account_id, None, None, None, now),
    };
    match result {
        Err(Ok(outcome)) => Ok(outcome),
        Err(Err(e)) => Err(e),
        Ok(o) => Ok(o),
    }
}

type R<T> = Result<T, Result<GmailSyncOutcome, StoreError>>;

fn map_api(store: &Store, account_id: &str, e: GmailError) -> Result<GmailSyncOutcome, StoreError> {
    match e {
        GmailError::Unauthorized => {
            store.set_account_state(account_id, "reauth_required", store.account_secret_ref(account_id)?.as_deref())?;
            Ok(GmailSyncOutcome::ReauthRequired)
        }
        GmailError::RateLimited | GmailError::Timeout => Ok(GmailSyncOutcome::RetryLater),
        GmailError::HistoryExpired => Ok(GmailSyncOutcome::ResetToBackfill),
    }
}

fn incremental(store: &Store, api: &dyn GmailApi, account_id: &str, history_id: &str, cursor: Option<String>, now: i64) -> R<GmailSyncOutcome> {
    let mut token = None;
    let mut added = Vec::new();
    let mut deleted_ids = Vec::new();
    for _ in 0..MAX_BACKFILL_PAGES {
    match api.history_list(history_id, token.as_deref()) {
        Ok(h) => {
            added.extend(h.added);
            deleted_ids.extend(h.deleted_ids);
            if let Some(next) = h.next_page_token { token = Some(next); continue; }
            let (added_count, deleted) = (added.len(), deleted_ids.len());
            store.apply_sync_page(&to_page(account_id, cursor, format!("h:{}", h.history_id), &added, deleted_ids, now)).map_err(Err)?;
            return Ok(GmailSyncOutcome::Incremental { added: added_count, deleted });
        }
        Err(GmailError::HistoryExpired) => {
            // Bounded reset: drop only the cursor position (restart backfill); cached rows stay.
            store.reset_sync_cursor(account_id, SCOPE).map_err(Err)?;
            return Err(Ok(GmailSyncOutcome::ResetToBackfill));
        }
        Err(e) => return Err(map_api(store, account_id, e)),
    }
    }
    Err(Ok(GmailSyncOutcome::RetryLater))
}

fn backfill(store: &Store, api: &dyn GmailApi, account_id: &str, mut token: Option<String>, mut hist: Option<String>, mut cursor: Option<String>, now: i64) -> R<GmailSyncOutcome> {
    let mut pages = 0;
    loop {
        let page = api.list_messages(token.as_deref()).map_err(|e| map_api(store, account_id, e))?;
        let hist_id = hist.clone().unwrap_or(page.history_id.clone());
        let next = match &page.next_page_token {
            Some(t) => format!("b:{t}|{hist_id}"),
            None => format!("h:{hist_id}"),
        };
        store.apply_sync_page(&to_page(account_id, cursor.clone(), next.clone(), &page.messages, vec![], now)).map_err(Err)?;
        pages += 1;
        cursor = Some(next);
        hist = Some(hist_id);
        match page.next_page_token {
            None => return Ok(GmailSyncOutcome::BackfillComplete { pages }),
            Some(t) => token = Some(t),
        }
        if pages >= MAX_BACKFILL_PAGES {
            return Ok(GmailSyncOutcome::BackfillPartial { pages });
        }
    }
}
