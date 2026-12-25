//! Desktop notifications for new messages. What may be shown is decided by notifications.rs (do-not-disturb, muted accounts, preview level, app lock).
use crate::notifications::{render, NotificationPolicy, Preview, Rendered};
use std::{collections::{HashMap, HashSet, VecDeque}, hash::{DefaultHasher, Hash, Hasher}, sync::Mutex, time::{Duration, Instant}};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

/// Hours with no desktop notifications: minutes since local midnight, and the local time's offset from UTC in minutes.
#[derive(serde::Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct QuietHours { from: u16, to: u16, offset: i32 }

impl QuietHours {
    fn is_quiet(&self, unix_seconds: i64) -> bool {
        if self.from > 1439 || self.to > 1439 || self.from == self.to { return false; }
        let now = ((unix_seconds / 60) + i64::from(self.offset)).rem_euclid(1440) as u16;
        if self.from < self.to { now >= self.from && now < self.to } else { now >= self.from || now < self.to }
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountSettings {
    sound: Option<bool>,
    preview: Option<String>,
    /// Nhóm / máy chủ: "all" báo mọi tin, "mentions" chỉ báo khi được nhắc (@). Thiếu hoặc giá trị lạ = mặc định của kênh.
    notify_scope: Option<String>,
}

#[derive(Default)]
struct Settings {
    policy: NotificationPolicy,
    sound: bool,
    accounts: HashMap<String, AccountSettings>,
    /// Lumina-only switches turned off in Settings: a channel ("zalo"), a channel's personal accounts ("messenger:personal") or one account.
    muted_scopes: Vec<String>,
    quiet: Option<QuietHours>,
}

impl Settings {
    /// The most specific entry wins: the account itself, then its platform scope ("messenger:personal", "messenger").
    fn find(&self, id: &str) -> Option<&AccountSettings> {
        self.accounts.get(id).or_else(|| {
            let mut scope = id;
            while let Some(cut) = scope.rfind(':') {
                scope = &scope[..cut];
                if let Some(entry) = self.accounts.get(scope) { return Some(entry); }
            }
            None
        })
    }

    fn notify_scope(&self, id: &str, default: &str) -> String {
        match self.find(id).and_then(|a| a.notify_scope.as_deref()) {
            Some(value @ ("all" | "mentions")) => value.to_owned(),
            _ => default.to_owned(),
        }
    }

    fn for_account(&self, id: &str) -> (NotificationPolicy, bool) {
        let mut policy = self.policy.clone();
        let found = self.find(id);
        let Some(account) = found else { return (policy, self.sound) };
        if let Some(preview) = &account.preview {
            policy.preview = parse_preview(preview);
        }
        (policy, account.sound.unwrap_or(self.sound))
    }
}

/// Notification scope of one account for groups / servers: "all" or "mentions"; `default` when the user left it unset.
pub fn notify_scope(account_id: &str, default: &str) -> String {
    POLICY.lock().ok().and_then(|p| p.as_ref().map(|settings| settings.notify_scope(account_id, default))).unwrap_or_else(|| default.to_owned())
}

/// True when `id` ("channel:account") equals a muted scope or sits under it on a ':' boundary.
fn scope_muted(scopes: &[String], id: &str) -> bool {
    scopes.iter().any(|scope| id == scope || id.strip_prefix(scope.as_str()).is_some_and(|rest| rest.starts_with(':')))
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
pub fn notifications_configure(do_not_disturb: bool, preview: String, muted_accounts: Vec<String>, muted_chats: Option<HashMap<String, u64>>, sound: Option<bool>, account_settings: Option<HashMap<String, AccountSettings>>, muted_scopes: Option<Vec<String>>, quiet_hours: Option<QuietHours>) -> Result<(), String> {
    *MUTED_CHATS.lock().map_err(|_| "Không lưu được cài đặt hội thoại.".to_owned())? = muted_chats;
    let policy = NotificationPolicy { do_not_disturb, muted_accounts: muted_accounts.into_iter().take(100).collect(), preview: parse_preview(&preview), app_locked: false };
    *POLICY.lock().map_err(|_| "Không lưu được cài đặt thông báo.".to_owned())? = Some(Settings {
        policy, sound: sound.unwrap_or(true), accounts: account_settings.unwrap_or_default(),
        muted_scopes: muted_scopes.unwrap_or_default().into_iter().take(100).collect(),
        quiet: quiet_hours,
    });
    Ok(())
}

/// Nền tảng và biểu tượng của tin theo mã tài khoản ("zalo:123", "messenger:personal:…", "discord:personal:…"…).
fn platform(account_id: &str) -> (&'static str, &'static str) {
    match account_id.split(':').next().unwrap_or_default() {
        "zalo" => ("Zalo", "/brand-icons/zalo.png"),
        "messenger" => ("Messenger", "/brand-icons/messenger.svg"),
        "discord" => ("Discord", "/brand-icons/discord.svg"),
        "linkedin" => ("LinkedIn", "/brand-icons/linkedin.png"),
        "mail" | "gmail" => ("Mail", "/brand-icons/gmail.png"),
        _ => ("Lumina", ""),
    }
}

/// Temporary diagnostics: appends one timestamped line (max 300 chars) to `notify-debug.log` in the app data dir, keeping the last 200 lines.
/// Callers must pass only counts, flags and reasons: never message text, names or full ids.
pub fn diag(app: &AppHandle, line: &str) {
    static LOCK: Mutex<()> = Mutex::new(());
    let Ok(_guard) = LOCK.lock() else { return };
    let Ok(dir) = app.path().app_data_dir() else { return };
    let path = dir.join("notify-debug.log");
    let at = std::time::UNIX_EPOCH.elapsed().map(|d| d.as_millis()).unwrap_or(0);
    let entry: String = format!("{at} {line}").chars().filter(|c| !c.is_control()).take(300).collect();
    let mut lines: Vec<String> = std::fs::read_to_string(&path).unwrap_or_default().lines().map(str::to_owned).collect();
    lines.push(entry);
    let keep = lines.len().saturating_sub(200);
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::write(&path, lines[keep..].join("\n") + "\n");
}

/// Conversation a notification card opens when clicked. The ids are the ones the inbox UI uses for its account and thread keys.
#[derive(serde::Deserialize, serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NotificationTarget { channel: String, account_id: String, thread_id: String, group: Option<bool> }

impl NotificationTarget {
    /// None when the channel is unknown or an id is empty, longer than 160 characters or holds characters outside [A-Za-z0-9_:@.-|].
    pub fn new(channel: &str, account_id: &str, thread_id: &str, group: Option<bool>) -> Option<Self> {
        let id_ok = |id: &str| !id.is_empty() && id.chars().count() <= 160 && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | ':' | '@' | '.' | '-' | '|'));
        (matches!(channel, "zalo" | "messenger" | "discord" | "linkedin" | "mail") && id_ok(account_id) && id_ok(thread_id))
            .then(|| Self { channel: channel.to_owned(), account_id: account_id.to_owned(), thread_id: thread_id.to_owned(), group })
    }

    fn checked(self) -> Option<Self> { Self::new(&self.channel, &self.account_id, &self.thread_id, self.group) }
}

/// Shows a notification for an incoming message unless the policy or the situation says no.
pub fn message(app: &AppHandle, account_id: &str, event_id: &str, sender: &str, text: &str, target: Option<&NotificationTarget>) {
    message_with_avatar(app, account_id, event_id, sender, text, None, target);
}

/// Như `message`, kèm ảnh đại diện người gửi (data URL ảnh, đã kiểm tra) để thông báo trong app hiện đúng người.
pub fn message_with_avatar(app: &AppHandle, account_id: &str, event_id: &str, sender: &str, text: &str, avatar: Option<&str>, target: Option<&NotificationTarget>) {
    eprintln!("[notify] có tin từ {sender} cho {account_id}");
    diag(app, &format!("notify.message account={} event=..{}", account_id.rsplit(':').next().map(|s| tail(s)).unwrap_or_default(), tail(event_id)));
    let now = std::time::UNIX_EPOCH.elapsed().map(|elapsed| elapsed.as_secs() as i64).unwrap_or(0);
    if POLICY.lock().ok().and_then(|p| p.as_ref().and_then(|settings| settings.quiet)).is_some_and(|quiet| quiet.is_quiet(now)) { eprintln!("[notify] bỏ qua {account_id}: đang trong giờ yên tĩnh"); diag(app, "notify.skip reason=quiet_hours"); return; }
    if POLICY.lock().ok().and_then(|p| p.as_ref().map(|settings| scope_muted(&settings.muted_scopes, account_id))).unwrap_or(false) { eprintln!("[notify] bỏ qua {account_id}: tài khoản đã tắt thông báo"); diag(app, "notify.skip reason=muted_scope"); return; }
    let (policy, sound) = POLICY.lock().ok()
        .and_then(|p| p.as_ref().map(|settings| settings.for_account(account_id)))
        .unwrap_or_else(|| (NotificationPolicy::default(), true));
    let Some(rendered) = render(&policy, account_id, sender, text) else { eprintln!("[notify] bỏ qua {account_id}: chính sách thông báo không cho hiện (không làm phiền hoặc ẩn)"); diag(app, &format!("notify.skip reason=policy dnd={} muted_account={} preview={:?}", policy.do_not_disturb, policy.muted_accounts.iter().any(|m| m == account_id), policy.preview)); return };
    if let Ok(mut recent) = RECENT.lock() {
        let mut hash = DefaultHasher::new();
        (account_id, event_id, sender, text).hash(&mut hash);
        if !recent.get_or_insert_with(Recent::default).accept(hash.finish(), Instant::now()) { eprintln!("[notify] bỏ qua {account_id}: tin vừa báo xong (trùng)"); diag(app, "notify.skip reason=duplicate_3s"); return; }
    }
    let (label, icon) = platform(account_id);
    let rendered = Rendered { title: format!("{label} · {}", rendered.title), body: rendered.body };
    if let Some(window) = app.get_webview_window("main").filter(|w| w.is_focused().unwrap_or(false)) {
        eprintln!("[notify] {account_id}: cửa sổ đang mở, báo trong app");
        diag(app, "notify.shown via=in_app (window focused)");
        // Đang xem app thì nội dung đã hiện trên màn hình: thông báo trong app kèm nội dung tin, trừ khi người dùng chọn "Ẩn tất cả".
        let mut in_app = policy.clone();
        if in_app.preview != Preview::Hidden { in_app.preview = Preview::Full; }
        let shown = render(&in_app, account_id, sender, text).map(|r| Rendered { title: format!("{label} · {}", r.title), body: r.body }).unwrap_or(rendered);
        let _ = window.emit_to("main", "inbox-notification", serde_json::json!({"title": shown.title, "body": shown.body, "sound": sound, "icon": icon, "avatar": avatar, "target": target}));
        return;
    }
    let mut notification = app.notification().builder().title(rendered.title).body(rendered.body);
    if sound {
        let name = if cfg!(target_os = "macos") { "Glass" } else if cfg!(windows) { "Default" } else { "message-new-instant" };
        notification = notification.sound(name);
    }
    match notification.show() {
        Ok(()) => diag(app, "notify.shown via=system show()=Ok"),
        Err(error) => { eprintln!("[notify] không hiện được thông báo hệ thống: {error}"); diag(app, &format!("notify.shown via=system show()=Err {error}")); }
    }
}

/// Last 4 characters of an id (diagnostics only).
pub fn tail(id: &str) -> String { let n = id.chars().count(); id.chars().skip(n.saturating_sub(4)).collect() }

#[tauri::command]
pub fn notifications_message(app: AppHandle, account_id: String, event_id: Option<String>, sender: String, text: String, avatar: Option<String>, target: Option<NotificationTarget>) -> Result<(), String> {
    let clip = |s: &str, n: usize| s.chars().filter(|c| !c.is_control()).take(n).collect::<String>();
    // Chỉ nhận ảnh dạng data URL png/jpeg/webp, tối đa ~150 KB: nội dung khác bị bỏ qua.
    let avatar = avatar.filter(|a| a.len() <= 150_000 && (a.starts_with("data:image/png;base64,") || a.starts_with("data:image/jpeg;base64,") || a.starts_with("data:image/webp;base64,")));
    message_with_avatar(&app, &clip(&account_id, 128), &clip(event_id.as_deref().unwrap_or_default(), 512), &clip(&sender, 80), &clip(&text, 200), avatar.as_deref(), target.and_then(NotificationTarget::checked).as_ref());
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
    notifications_configure(false, "sender".into(), vec![], Some(chats), None, None, None, None).unwrap();
    assert!(personal_muted("44", "a"));
    assert!(personal_muted("44", "other"));
    assert!(personal_muted("42", "a"));
    assert!(!personal_muted("43", "a"));
    assert!(!personal_muted("42", "b"));
    assert!(personal_muted("42", "c"));
    notifications_configure(false, "sender".into(), vec![], None, None, None, None, None).unwrap();
    assert!(!personal_muted("42", "a"));
}

#[test]
fn account_settings_keep_global_quiet_mode_and_isolate_channels() {
    let mut settings = Settings { sound: true, ..Settings::default() };
    settings.policy.do_not_disturb = true;
    settings.accounts.insert("zalo:42".into(), AccountSettings {
        sound: Some(false), preview: Some("hidden".into()), notify_scope: None,
    });
    settings.accounts.insert("discord:personal:a".into(), AccountSettings {
        sound: None, preview: None, notify_scope: Some("all".into()),
    });
    settings.accounts.insert("messenger:personal".into(), AccountSettings {
        sound: None, preview: None, notify_scope: Some("bogus".into()),
    });
    assert_eq!(settings.notify_scope("discord:personal:a", "mentions"), "all");
    assert_eq!(settings.notify_scope("discord:personal:b", "mentions"), "mentions");
    assert_eq!(settings.notify_scope("zalo:42", "mentions"), "mentions");
    assert_eq!(settings.notify_scope("messenger:personal:42", "mentions"), "mentions");
    let (policy, sound) = settings.for_account("zalo:42");
    assert!(!sound && policy.do_not_disturb);
    assert_eq!(policy.preview, Preview::Hidden);
    for id in ["zalo:43", "messenger:personal:42"] {
        let (policy, sound) = settings.for_account(id);
        assert!(sound && policy.do_not_disturb);
        assert_eq!(policy.preview, Preview::SenderOnly);
    }
}

#[test]
fn notification_target_rejects_unknown_channels_and_bad_ids() {
    assert!(NotificationTarget::new("zalo", "123", "456", Some(true)).is_some());
    assert!(NotificationTarget::new("messenger", "personal:100", "t_1.a@b-c|d", None).is_some());
    assert!(NotificationTarget::new("sms", "1", "2", None).is_none());
    assert!(NotificationTarget::new("", "1", "2", None).is_none());
    assert!(NotificationTarget::new("zalo", "", "2", None).is_none());
    assert!(NotificationTarget::new("zalo", "1", "a b", None).is_none());
    assert!(NotificationTarget::new("zalo", "1", "<x>", None).is_none());
    assert!(NotificationTarget::new("zalo", "1", &"a".repeat(161), None).is_none());
    assert!(NotificationTarget::new("zalo", "1", &"a".repeat(160), None).is_some());
    let parsed: NotificationTarget = serde_json::from_str(r#"{"channel":"mail","accountId":"1","threadId":"2"}"#).unwrap();
    assert_eq!(parsed.checked().map(|t| t.thread_id), Some("2".to_owned()));
    let bad: NotificationTarget = serde_json::from_str(r#"{"channel":"x","accountId":"1","threadId":"2"}"#).unwrap();
    assert!(bad.checked().is_none());
}
