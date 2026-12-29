//! Provider quote payloads (needed to reply with a native Zalo quote) kept in a private file per account.
//! They hold provider data and attachment URLs, so they never reach the webview: only a `quotable` flag does.
use serde_json::Value;
use std::{
    collections::{HashMap, VecDeque},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};

const MAX_ITEMS: usize = 300;
const MAX_BYTES: usize = 16 * 1024;

struct QuoteStore {
    path: PathBuf,
    order: VecDeque<String>,
    items: HashMap<String, Value>,
}
static STORES: OnceLock<Mutex<HashMap<String, QuoteStore>>> = OnceLock::new();
static ROOT: Mutex<Option<PathBuf>> = Mutex::new(None);

pub fn key(group: bool, thread: &str, id: &str) -> String {
    format!("{}:{thread}:{id}", if group { "g" } else { "u" })
}
fn valid_account(account: &str) -> bool {
    !account.is_empty() && account.len() <= 128 && account.bytes().all(|b| b.is_ascii_digit())
}

/// Remember where private data lives so commands without a host handle (send) can reach the store.
pub fn init(root: &Path) {
    if let Ok(mut guard) = ROOT.lock() {
        *guard = Some(root.to_path_buf());
    }
}

fn open(account: &str) -> Option<PathBuf> {
    if !valid_account(account) {
        return None;
    }
    let root = ROOT.lock().ok()?.clone()?;
    let private = crate::zalo::cache::prepare_authority_dir(&root).ok()?;
    Some(private.join(format!("quotes-{account}.json")))
}

fn with_store<R>(account: &str, action: impl FnOnce(&mut QuoteStore) -> R) -> Option<R> {
    let path = open(account)?;
    let mut stores = STORES
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .ok()?;
    let store = stores.entry(account.to_owned()).or_insert_with(|| {
        let mut store = QuoteStore {
            path: path.clone(),
            order: VecDeque::new(),
            items: HashMap::new(),
        };
        if let Some(Value::Array(entries)) = std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        {
            for entry in entries.into_iter().take(MAX_ITEMS) {
                if let (Some(key), Some(quote)) =
                    (entry.get(0).and_then(Value::as_str), entry.get(1))
                {
                    store.order.push_back(key.to_owned());
                    store.items.insert(key.to_owned(), quote.clone());
                }
            }
        }
        store
    });
    store.path = path;
    Some(action(store))
}

fn persist(store: &QuoteStore) {
    let entries: Vec<Value> = store
        .order
        .iter()
        .filter_map(|key| {
            store
                .items
                .get(key)
                .map(|quote| Value::Array(vec![Value::String(key.clone()), quote.clone()]))
        })
        .collect();
    let Ok(bytes) = serde_json::to_vec(&entries) else {
        return;
    };
    let temp = store.path.with_extension("json.tmp");
    #[cfg(unix)]
    let written = {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&temp)
            .and_then(|mut file| file.write_all(&bytes))
    };
    #[cfg(not(unix))]
    let written = std::fs::write(&temp, &bytes);
    if written.is_ok() {
        let _ = std::fs::rename(&temp, &store.path);
    }
}

pub fn put(account: &str, key: String, quote: Value) {
    if !quote.is_object()
        || serde_json::to_vec(&quote)
            .map(|bytes| bytes.len() > MAX_BYTES)
            .unwrap_or(true)
    {
        return;
    }
    with_store(account, |store| {
        if store.items.insert(key.clone(), quote).is_none() {
            store.order.push_back(key);
        }
        while store.order.len() > MAX_ITEMS {
            if let Some(old) = store.order.pop_front() {
                store.items.remove(&old);
            }
        }
        persist(store);
    });
}

pub fn get(account: &str, key: &str) -> Option<Value> {
    with_store(account, |store| store.items.get(key).cloned()).flatten()
}

/// Flag cached messages that can still be quoted natively.
pub fn mark_quotable(account: &str, snapshot: &mut Value) {
    let Some(messages) = snapshot.get_mut("messages").and_then(Value::as_array_mut) else {
        return;
    };
    with_store(account, |store| {
        for message in messages.iter_mut() {
            let (Some(thread), Some(group), Some(id)) = (
                message.get("threadId").and_then(Value::as_str),
                message.get("group").and_then(Value::as_bool),
                message.get("id").and_then(Value::as_str),
            ) else {
                continue;
            };
            if store.items.contains_key(&key(group, thread, id)) {
                if let Some(object) = message.as_object_mut() {
                    object.insert("quotable".into(), Value::Bool(true));
                }
            }
        }
    });
}

pub fn forget(account: &str) {
    if let Some(path) = open(account) {
        let _ = std::fs::remove_file(path);
    }
    if let Some(stores) = STORES.get() {
        if let Ok(mut stores) = stores.lock() {
            stores.remove(account);
        }
    }
}
