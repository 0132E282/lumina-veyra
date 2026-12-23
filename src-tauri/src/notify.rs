//! Desktop notifications for new messages. What may be shown is decided by notifications.rs (do-not-disturb, muted accounts, preview level, app lock).
use crate::notifications::{render, NotificationPolicy, Preview};
use std::{collections::{HashMap, HashSet, VecDeque}, hash::{DefaultHasher, Hash, Hasher}, sync::Mutex, time::{Duration, Instant}};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

#[derive(serde::Deserialize)]
pub struct AccountSettings {
    sound: Option<bool>,
    preview: Option<String>,
}

#[derive(Default)]
struct Settings {
    policy: NotificationPolicy,
    sound: bool,
    accounts: HashMap<String, AccountSettings>,
}

impl Settings {
    fn for_account(&self, id: &str) -> (NotificationPolicy, bool) {
        let mut policy = self.policy.clone();
        let Some(account) = self.accounts.get(id) else { return (policy, self.sound) };
        if let Some(preview) = &account.preview {
            policy.preview = parse_preview(preview);
        }
        (policy, account.sound.unwrap_or(self.sound))
    }
}

static POLICY: Mutex<Option<Settings>> = Mutex::new(None);
static MUTED_CHATS: Mutex<Option<HashMap<String, u64>>> = Mutex::new(None);

pub fn personal_muted(account: &str, thread: &str) -> bool {
    let owner = format!("messenger:personal:{account}");
    let keys = [serde_json::json!([owner]), serde_json::json!([owner, thread])];
    let now = std::time::UNIX_EPOCH.elapsed().unwrap_or_default().as_millis();
    let Ok(guard) = MUTED_CHATS.lock() else { return false };
    let Some(map) = guard.as_ref() else { return false };
    keys.iter().any(|key| map.get(&key.to_string())
        .is_some_and(|&end| end == 0 || u128::from(end) > now))
}

static RECENT: Mutex<Option<Recent>> = Mutex::new(None);

#[derive(Default)]
struct Recent {
    keys: HashSet<u64>,
    order: VecDeque<(Instant, u64)>,
}

impl Recent {
    fn accept(&mut self, key: u64, now: Instant) -> bool {
        while self.order.front().is_some_and(|(at, _)| now.duration_since(*at) >= Duration::from_secs(3)) {
            if let Some((_, expired)) = self.order.pop_front() { self.keys.remove(&expired); }
        }
        if !self.keys.insert(key) { return false; }
        self.order.push_back((now, key));
        true
    }
}

fn parse_preview(value: &str) -> Preview { match value { "full" => Preview::Full, "hidden" => Preview::Hidden, _ => Preview::SenderOnly } }

#[tauri::command]
pub fn notifications_configure(do_not_disturb: bool, preview: String, muted_accounts: Vec<String>, muted_chats: Option<HashMap<String, u64>>, sound: Option<bool>, account_settings: Option<HashMap<String, AccountSettings>>) -> Result<(), String> {
    *MUTED_CHATS.lock().map_err(|_| "Không lưu được cài đặt hội thoại.".to_owned())? = muted_chats;
    let policy = NotificationPolicy { do_not_disturb, muted_accounts: muted_accounts.into_iter().take(100).collect(), preview: parse_preview(&preview), app_locked: false };
    *POLICY.lock().map_err(|_| "Không lưu được cài đặt thông báo.".to_owned())? = Some(Settings {
        policy, sound: sound.unwrap_or(true), accounts: account_settings.unwrap_or_default(),
    });
    Ok(())
}

/// Shows a notification for an incoming message unless the policy or the situation says no.
pub fn message(app: &AppHandle, account_id: &str, event_id: &str, sender: &str, text: &str) {
    let (policy, sound) = POLICY.lock().ok()
        .and_then(|p| p.as_ref().map(|settings| settings.for_account(account_id)))
        .unwrap_or_else(|| (NotificationPolicy::default(), true));
    let Some(rendered) = render(&policy, account_id, sender, text) else { return };
    if let Ok(mut recent) = RECENT.lock() {
        let mut hash = DefaultHasher::new();
        (account_id, event_id, sender, text).hash(&mut hash);
        if !recent.get_or_insert_with(Recent::default).accept(hash.finish(), Instant::now()) { return; }
    }
    if let Some(window) = app.get_webview_window("main").filter(|w| w.is_focused().unwrap_or(false)) {
        let _ = window.emit_to("main", "inbox-notification", serde_json::json!({"title": rendered.title, "body": rendered.body, "sound": sound}));
        return;
    }
    let mut notification = app.notification().builder().title(rendered.title).body(rendered.body);
    if sound {
        let name = if cfg!(target_os = "macos") { "Glass" } else if cfg!(windows) { "Default" } else { "message-new-instant" };
        notification = notification.sound(name);
    }
    let _ = notification.show();
}

#[tauri::command]
pub fn notifications_message(app: AppHandle, account_id: String, event_id: Option<String>, sender: String, text: String) -> Result<(), String> {
    let clip = |s: &str, n: usize| s.chars().filter(|c| !c.is_control()).take(n).collect::<String>();
    message(&app, &clip(&account_id, 128), &clip(event_id.as_deref().unwrap_or_default(), 512), &clip(&sender, 80), &clip(&text, 200));
    Ok(())
}

#[test]
fn distinct_events_pass_and_replays_expire() {
    let mut recent = Recent::default();
    let now = Instant::now();
    assert!(recent.accept(1, now));
    assert!(!recent.accept(1, now));
    assert!(recent.accept(2, now));
    assert!(recent.accept(1, now + Duration::from_secs(3)));
    assert_eq!(recent.keys.len(), 1);
}

#[test]
fn personal_mutes_expire_and_are_scoped_to_owner_and_thread() {
    let chats = HashMap::from([
        (r#"["messenger:personal:44"]"#.to_owned(), 0),
        (r#"["messenger:personal:42","a"]"#.to_owned(), 0),
        (r#"["messenger:personal:42","b"]"#.to_owned(), 1),
        (r#"["messenger:personal:42","c"]"#.to_owned(), u64::MAX),
    ]);
    notifications_configure(false, "sender".into(), vec![], Some(chats), None, None).unwrap();
    assert!(personal_muted("44", "a"));
    assert!(personal_muted("44", "other"));
    assert!(personal_muted("42", "a"));
    assert!(!personal_muted("43", "a"));
    assert!(!personal_muted("42", "b"));
    assert!(personal_muted("42", "c"));
    notifications_configure(false, "sender".into(), vec![], None, None, None).unwrap();
    assert!(!personal_muted("42", "a"));
}

#[test]
fn account_settings_keep_global_quiet_mode_and_isolate_channels() {
    let mut settings = Settings { sound: true, ..Settings::default() };
    settings.policy.do_not_disturb = true;
    settings.accounts.insert("zalo:42".into(), AccountSettings {
        sound: Some(false), preview: Some("hidden".into()),
    });
    let (policy, sound) = settings.for_account("zalo:42");
    assert!(!sound && policy.do_not_disturb);
    assert_eq!(policy.preview, Preview::Hidden);
    for id in ["zalo:43", "messenger:personal:42"] {
        let (policy, sound) = settings.for_account(id);
        assert!(sound && policy.do_not_disturb);
        assert_eq!(policy.preview, Preview::SenderOnly);
    }
}
