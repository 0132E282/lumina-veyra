//! Full-text search over the messages the app keeps in `veyra.db` (personal Messenger and Fanpages).
//! Read-only: the Messenger backend writes these rows (`cli/src/messenger/chat.rs`).
use crate::zalo::cache::get_store_at;
use crate::zalo::cache::SharedCache;
use lumina_storage::Store;
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::{Arc, Mutex, OnceLock},
};

/// A message found by full-text search: where it lives and a short snippet.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ChatHit {
    channel: &'static str,
    account_id: String,
    thread_id: String,
    snippet: String,
}

/// Splits a stored message id `provider:kind:user:conversation:remote` into (account id as the UI knows it, conversation id).
fn parse_hit(resource_id: &str) -> Option<(String, String)> {
    let mut parts = resource_id.splitn(4, ':');
    let (provider, kind, user) = (parts.next()?, parts.next()?, parts.next()?);
    let rest = parts.next()?;
    let conversation = rest.rsplit_once(':')?.0;
    if provider != "messenger" || conversation.is_empty() {
        return None;
    }
    Some((
        if kind == "personal" {
            "personal".to_owned()
        } else {
            user.to_owned()
        },
        conversation.to_owned(),
    ))
}

// Build the read-only legacy quarantine once per account.
fn copied_rows(store: &Store, account: &str) -> Arc<HashSet<String>> {
    type Copies = Arc<HashSet<String>>;
    static COPIES: OnceLock<Mutex<HashMap<String, Copies>>> = OnceLock::new();
    let mut cache = COPIES
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    if let Some(ids) = cache.get(account) {
        return ids.clone();
    }
    let Ok(ids) = store.copied_messenger_rows(account) else {
        return Default::default();
    };
    let ids = Arc::new(ids);
    cache.insert(account.to_owned(), ids.clone());
    ids
}

fn search_at(root: &Path, query: &str, limit: usize) -> Result<Vec<ChatHit>, String> {
    static CACHE: OnceLock<SharedCache> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Arc::new(Mutex::new(None)));
    let Some(store) = get_store_at(root, cache, false)? else {
        return Ok(vec![]);
    };
    let accounts = store
        .account_ids("messenger")
        .map_err(|_| "Không đọc được tài khoản.".to_owned())?;
    let hits = store
        .search(query, &accounts, &[], limit)
        .map_err(|_| "Không tìm kiếm được.".to_owned())?;
    Ok(hits
        .into_iter()
        .filter(|h| h.kind == "message")
        .filter_map(|h| {
            if h.account_id.starts_with("messenger:personal:")
                && copied_rows(&store, &h.account_id).contains(&h.resource_id)
            {
                return None;
            }
            // Messages saved before UUID ids carry their location in the id; newer ones are looked up.
            let (account_id, thread_id) = parse_hit(&h.resource_id).or_else(|| {
                let thread = store.message_conversation(&h.resource_id).ok()??;
                let mut parts = h.account_id.splitn(3, ':');
                let (provider, kind, user) = (parts.next()?, parts.next()?, parts.next()?);
                (provider == "messenger").then(|| {
                    (
                        if kind == "personal" {
                            "personal".to_owned()
                        } else {
                            user.to_owned()
                        },
                        thread,
                    )
                })
            })?;
            Some(ChatHit {
                channel: "messenger",
                account_id,
                thread_id,
                snippet: h.snippet,
            })
        })
        .collect())
}

pub(super) fn chat_search(query: &str) -> Result<Vec<ChatHit>, String> {
    let query = query.trim();
    if query.chars().count() < 2 || query.len() > 200 {
        return Ok(vec![]);
    }
    let root = dirs::data_dir()
        .ok_or_else(|| "Không tìm được thư mục dữ liệu.".to_owned())?
        .join("app.luminaveyra.desktop");
    search_at(&root, query, 40)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hits_map_back_to_the_ids_the_ui_uses() {
        assert_eq!(
            parse_hit("messenger:personal:100:t1:mabc"),
            Some(("personal".to_owned(), "t1".to_owned()))
        );
        assert_eq!(
            parse_hit("messenger:page:555:t_9:pdef"),
            Some(("555".to_owned(), "t_9".to_owned()))
        );
        assert_eq!(parse_hit("zalo:personal:1:2:3"), None);
    }

    #[test]
    fn short_queries_and_a_missing_database_return_nothing() {
        assert!(chat_search(" a ").unwrap().is_empty());
        let root = std::env::temp_dir().join(format!("lumina-search-test-{}", std::process::id()));
        assert!(search_at(&root, "xin chào", 40).unwrap().is_empty());
        assert!(!root.exists());
    }
}
