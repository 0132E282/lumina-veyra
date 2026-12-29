//! New-message notices of Messenger and Discord. This side decides what is worth a notice (group scope, muted chats); the desktop
//! app shows it and applies do-not-disturb, quiet hours, muted accounts, preview level and sound (desktop notify.rs).
use serde_json::{json, Value};
use std::{collections::HashMap, sync::Mutex};

/// Account id (or platform scope such as "messenger:personal") to "all" / "mentions".
static SCOPES: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);
static MUTED_CHATS: Mutex<Option<HashMap<String, u64>>> = Mutex::new(None);

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountSettings {
    notify_scope: Option<String>,
}

pub fn configure(
    muted_chats: Option<HashMap<String, u64>>,
    account_settings: Option<HashMap<String, AccountSettings>>,
) -> Result<(), String> {
    let failure = || "Không lưu được cài đặt thông báo.".to_owned();
    *MUTED_CHATS.lock().map_err(|_| failure())? = muted_chats;
    *SCOPES.lock().map_err(|_| failure())? = Some(
        account_settings
            .unwrap_or_default()
            .into_iter()
            .filter_map(|(id, settings)| Some((id, settings.notify_scope.unwrap_or_default())))
            .collect(),
    );
    Ok(())
}

/// The most specific entry wins: the account itself, then its platform scope ("messenger:personal", "messenger").
fn find_scope<'a>(scopes: &'a HashMap<String, String>, id: &str) -> Option<&'a String> {
    scopes.get(id).or_else(|| {
        let mut scope = id;
        while let Some(cut) = scope.rfind(':') {
            scope = &scope[..cut];
            if let Some(entry) = scopes.get(scope) {
                return Some(entry);
            }
        }
        None
    })
}

/// Notification scope of one account for groups / servers: "all" or "mentions"; `default` when the user left it unset.
pub fn notify_scope(account_id: &str, default: &str) -> String {
    SCOPES
        .lock()
        .ok()
        .and_then(|guard| {
            guard
                .as_ref()
                .and_then(|map| find_scope(map, account_id))
                .filter(|value| matches!(value.as_str(), "all" | "mentions"))
                .cloned()
        })
        .unwrap_or_else(|| default.to_owned())
}

pub fn personal_muted(account: &str, thread: &str) -> bool {
    let owner = format!("messenger:personal:{account}");
    let keys = [json!([owner]), json!([owner, thread])];
    let now = std::time::UNIX_EPOCH
        .elapsed()
        .unwrap_or_default()
        .as_millis();
    let Ok(guard) = MUTED_CHATS.lock() else {
        return false;
    };
    let Some(map) = guard.as_ref() else {
        return false;
    };
    keys.iter().any(|key| {
        map.get(&key.to_string())
            .is_some_and(|&end| end == 0 || u128::from(end) > now)
    })
}

/// Conversation a notification card opens when clicked. The ids are the ones the inbox UI uses for its account and thread keys.
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NotificationTarget {
    channel: String,
    account_id: String,
    thread_id: String,
    group: Option<bool>,
}

impl NotificationTarget {
    /// None when the channel is unknown or an id is empty, longer than 160 characters or holds characters outside [A-Za-z0-9_:@.-|].
    pub fn new(
        channel: &str,
        account_id: &str,
        thread_id: &str,
        group: Option<bool>,
    ) -> Option<Self> {
        let id_ok = |id: &str| {
            !id.is_empty()
                && id.chars().count() <= 160
                && id.chars().all(|c| {
                    c.is_ascii_alphanumeric() || matches!(c, '_' | ':' | '@' | '.' | '-' | '|')
                })
        };
        (matches!(
            channel,
            "zalo" | "messenger" | "discord" | "linkedin" | "mail"
        ) && id_ok(account_id)
            && id_ok(thread_id))
        .then(|| Self {
            channel: channel.to_owned(),
            account_id: account_id.to_owned(),
            thread_id: thread_id.to_owned(),
            group,
        })
    }
}

pub fn message(
    account_id: &str,
    event_id: &str,
    sender: &str,
    text: &str,
    target: Option<&NotificationTarget>,
) {
    message_with_avatar(account_id, event_id, sender, text, None, target);
}

/// Hands a notice to the desktop app (topic `chat-notify`), which calls its `notifications_message`.
pub fn message_with_avatar(
    account_id: &str,
    event_id: &str,
    sender: &str,
    text: &str,
    avatar: Option<&str>,
    target: Option<&NotificationTarget>,
) {
    let event: Value = json!({ "accountId": account_id, "eventId": event_id, "sender": sender, "text": text, "avatar": avatar, "target": target });
    lumina_common::host::emit("chat-notify", event);
}

/// Temporary diagnostics: appends one timestamped line (max 300 chars) to `notify-debug.log` in the app data dir, keeping the last 200 lines.
/// Callers must pass only counts, flags and reasons: never message text, names or full ids.
pub fn diag(line: &str) {
    static LOCK: Mutex<()> = Mutex::new(());
    let Ok(_guard) = LOCK.lock() else { return };
    let Ok(dir) = lumina_common::host::app_data_dir() else {
        return;
    };
    let path = dir.join("notify-debug.log");
    let at = std::time::UNIX_EPOCH
        .elapsed()
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let entry: String = format!("{at} {line}")
        .chars()
        .filter(|c| !c.is_control())
        .take(300)
        .collect();
    let mut lines: Vec<String> = std::fs::read_to_string(&path)
        .unwrap_or_default()
        .lines()
        .map(str::to_owned)
        .collect();
    lines.push(entry);
    let keep = lines.len().saturating_sub(200);
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::write(&path, lines[keep..].join("\n") + "\n");
}

/// Last 4 characters of an id (diagnostics only).
pub fn tail(id: &str) -> String {
    let n = id.chars().count();
    id.chars().skip(n.saturating_sub(4)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mutes_and_scopes_follow_the_account() {
        let chats = HashMap::from([
            (r#"["messenger:personal:44"]"#.to_owned(), 0),
            (r#"["messenger:personal:42","a"]"#.to_owned(), 0),
            (r#"["messenger:personal:42","b"]"#.to_owned(), 1),
            (r#"["messenger:personal:42","c"]"#.to_owned(), u64::MAX),
        ]);
        let settings = serde_json::from_value(json!({
            "discord:personal:a": { "notifyScope": "all", "sound": false },
            "messenger:personal": { "notifyScope": "bogus" },
        }))
        .unwrap();
        configure(Some(chats), Some(settings)).unwrap();
        assert!(personal_muted("44", "a"));
        assert!(personal_muted("44", "other"));
        assert!(personal_muted("42", "a"));
        assert!(!personal_muted("43", "a"));
        assert!(!personal_muted("42", "b"));
        assert!(personal_muted("42", "c"));
        assert_eq!(notify_scope("discord:personal:a", "mentions"), "all");
        assert_eq!(notify_scope("discord:personal:b", "mentions"), "mentions");
        assert_eq!(
            notify_scope("messenger:personal:42", "mentions"),
            "mentions"
        );
        configure(None, None).unwrap();
        assert!(!personal_muted("42", "a"));
    }
}
