use serde::Serialize;
use serde_json::Value;
use std::{
    collections::VecDeque,
    sync::{Mutex, OnceLock},
};
use tokio::sync::Notify;

const MAX_EVENTS: usize = 500;
const MAX_EVENT_BYTES: usize = 2 * 1024 * 1024;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventRecord {
    pub id: u64,
    pub topic: String,
    pub event: Value,
}

struct Queue {
    next: u64,
    items: VecDeque<EventRecord>,
}

static QUEUE: OnceLock<Mutex<Queue>> = OnceLock::new();
static CHANGED: Notify = Notify::const_new();

fn queue() -> &'static Mutex<Queue> {
    QUEUE.get_or_init(|| {
        Mutex::new(Queue {
            next: 1,
            items: VecDeque::new(),
        })
    })
}

pub fn publish(topic: &str, event: Value) {
    if !matches!(
        topic,
        "zalo-event"
            | "zalo-background"
            | "telegram-worker"
            | "mail-google-redirect"
            | "chat-notify"
            | "messenger-personal"
            | "messenger-personal-error"
            | "messenger-reaction"
            | "messenger-unsend"
            | "messenger-pin"
            | "messenger-file"
            | "messenger-logout"
            | "messenger-groups-sync"
            | "facebook-personal-post"
            | "facebook-composer-diagnostic"
            | "discord-personal"
            | "discord-personal-error"
            | "discord-personal-logout"
            | "publishing-update"
    ) || serde_json::to_vec(&event)
        .map(|bytes| bytes.len() > MAX_EVENT_BYTES)
        .unwrap_or(true)
    {
        return;
    }
    if let Ok(mut state) = queue().lock() {
        let id = state.next;
        state.next = state.next.saturating_add(1);
        state.items.push_back(EventRecord {
            id,
            topic: topic.to_owned(),
            event,
        });
        while state.items.len() > MAX_EVENTS {
            state.items.pop_front();
        }
        CHANGED.notify_waiters();
    }
}

pub fn after(after: u64) -> (Vec<EventRecord>, u64, bool) {
    let Ok(state) = queue().lock() else {
        return (Vec::new(), after, false);
    };
    let latest = state.next.saturating_sub(1);
    let lost = state
        .items
        .front()
        .is_some_and(|event| after.saturating_add(1) < event.id);
    let events = state
        .items
        .iter()
        .filter(|event| event.id > after)
        .take(100)
        .cloned()
        .collect();
    (events, latest, lost)
}

pub async fn wait_for_events(after: u64) -> (Vec<EventRecord>, u64, bool) {
    let notified = CHANGED.notified();
    tokio::pin!(notified);
    notified.as_mut().enable();
    let initial = self::after(after);
    if !initial.0.is_empty() || initial.1 > after {
        return initial;
    }
    let _ = tokio::time::timeout(std::time::Duration::from_secs(25), notified).await;
    self::after(after)
}
