//! One live feed for every channel. The local Messenger WebSocket (messenger/api.rs) streams what is published here.
//! (The UI's own event queue is events.rs.)
//! The Messenger window publishes natively; the inbox UI publishes what it learns about the other channels through `events_publish`.
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    sync::{Mutex, OnceLock},
};
use tokio::sync::broadcast;

const CHANNELS: [&str; 5] = ["messenger", "zalo", "mail", "linkedin", "discord"];
const MAX_EVENT_BYTES: usize = 64_000;
const MAX_THREADS: usize = 60;

static BUS: OnceLock<broadcast::Sender<String>> = OnceLock::new();
static LAST: Mutex<BTreeMap<String, String>> = Mutex::new(BTreeMap::new());

pub fn bus() -> &'static broadcast::Sender<String> {
    BUS.get_or_init(|| broadcast::channel(128).0)
}

/// Sends an event; a keyed event is also remembered so new WebSocket clients start from the current state.
pub fn publish(key: Option<&str>, event: &Value) {
    let text = event.to_string();
    if let (Some(key), Ok(mut last)) = (key, LAST.lock()) {
        if last.get(key) == Some(&text) {
            return;
        }
        last.insert(key.to_owned(), text.clone());
    }
    let _ = bus().send(text);
}

/// Drops a remembered keyed event (an account that was signed out).
pub fn forget(key: &str) {
    if let Ok(mut last) = LAST.lock() {
        last.remove(key);
    }
}

/// What a client receives right after connecting.
pub fn current() -> Vec<String> {
    LAST.lock()
        .map(|m| m.values().cloned().collect())
        .unwrap_or_default()
}

fn text(value: &Value, max: usize) -> String {
    value
        .as_str()
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .take(max)
        .collect::<String>()
        .trim()
        .to_owned()
}

fn plain_id(value: &Value) -> Option<String> {
    let id = value.as_str()?;
    (!id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':' | b'|')))
    .then(|| id.to_owned())
}

/// Rebuilds an event from the UI from whitelisted fields only. `None` when it is not acceptable.
pub fn sanitize(event: &Value) -> Option<(Option<String>, Value)> {
    if event.to_string().len() > MAX_EVENT_BYTES {
        return None;
    }
    let channel = event["channel"].as_str().filter(|c| CHANNELS.contains(c))?;
    match event["type"].as_str()? {
        "threads" => {
            let source = event["source"].as_str().filter(|s| {
                !s.is_empty() && s.len() <= 20 && s.bytes().all(|b| b.is_ascii_alphanumeric())
            })?;
            let threads: Vec<Value> = event["threads"].as_array()?.iter().take(MAX_THREADS).filter_map(|t| {
                Some(json!({ "id": plain_id(&t["id"])?, "accountId": plain_id(&t["accountId"])?, "name": text(&t["name"], 80), "preview": text(&t["preview"], 160), "timestamp": t["timestamp"].as_u64().unwrap_or(0), "unread": t["unread"].as_bool().unwrap_or(false) }))
            }).collect();
            Some((
                Some(format!("{channel}:{source}")),
                json!({ "type": "threads", "channel": channel, "source": source, "threads": threads }),
            ))
        }
        "message" => Some((
            None,
            json!({ "type": "message", "channel": channel, "accountId": plain_id(&event["accountId"])?, "threadId": plain_id(&event["threadId"])?, "sender": text(&event["sender"], 80), "text": text(&event["text"], 1000), "at": event["at"].as_u64().unwrap_or(0), "self": event["self"].as_bool().unwrap_or(false) }),
        )),
        _ => None,
    }
}

pub fn events_publish(event: Value) -> Result<(), String> {
    let (key, clean) = sanitize(&event).ok_or_else(|| "Sự kiện không hợp lệ.".to_owned())?;
    publish(key.as_deref(), &clean);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn events_from_the_ui_are_rebuilt_from_known_fields() {
        let (key, ev) = sanitize(&json!({"type": "threads", "channel": "zalo", "source": "chats", "evil": 1, "threads": [{"id": "1", "accountId": "a", "name": "An\n", "preview": "x", "timestamp": 5, "unread": true, "extra": "no"}, {"id": "bad id", "accountId": "a"}]})).unwrap();
        assert_eq!(key.as_deref(), Some("zalo:chats"));
        assert_eq!(ev["threads"].as_array().unwrap().len(), 1);
        assert!(ev.get("evil").is_none() && ev["threads"][0].get("extra").is_none());
        assert_eq!(ev["threads"][0]["name"], "An");
        assert!(sanitize(
            &json!({"type": "threads", "channel": "instagram??", "source": "x", "threads": []})
        )
        .is_none());
        assert!(sanitize(&json!({"type": "boom", "channel": "zalo"})).is_none());
        let (k2, m) = sanitize(&json!({"type": "message", "channel": "zalo", "accountId": "a", "threadId": "9", "sender": "B", "text": "hi", "at": 1, "self": false})).unwrap();
        assert!(k2.is_none() && m["text"] == "hi");
    }
}
