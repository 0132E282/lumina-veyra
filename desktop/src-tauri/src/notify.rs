//! Desktop notifications for new messages. What may be shown is decided by notifications.rs (do-not-disturb, muted accounts, preview level, app lock).
use crate::notifications::{render, NotificationPolicy, Preview, Rendered};
use std::{collections::{HashMap, HashSet, VecDeque}, hash::{DefaultHasher, Hash, Hasher}, sync::Mutex, time::{Duration, Instant}};
use tauri::{AppHandle, Manager};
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

/// True when `id` ("channel:account") equals a muted scope or sits under it on a ':' boundary.
fn scope_muted(scopes: &[String], id: &str) -> bool {
    scopes.iter().any(|scope| id == scope || id.strip_prefix(scope.as_str()).is_some_and(|rest| rest.starts_with(':')))
}

static POLICY: Mutex<Option<Settings>> = Mutex::new(None);

static RECENT: Mutex<Option<Recent>> = Mutex::new(None);
static LAST_SYSTEM_SOUND: Mutex<Option<Instant>> = Mutex::new(None);

fn should_play_system_sound(now: Instant) -> bool {
    let Ok(mut last) = LAST_SYSTEM_SOUND.lock() else {
        return false;
    };
    if last
        .as_ref()
        .is_some_and(|previous| now.saturating_duration_since(*previous) < Duration::from_secs(1))
    {
        return false;
    }
    *last = Some(now);
    true
}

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
pub fn notifications_configure(do_not_disturb: bool, preview: String, muted_accounts: Vec<String>, sound: Option<bool>, account_settings: Option<HashMap<String, AccountSettings>>, muted_scopes: Option<Vec<String>>, quiet_hours: Option<QuietHours>) -> Result<(), String> {
    let policy = NotificationPolicy { do_not_disturb, muted_accounts: muted_accounts.into_iter().take(100).collect(), preview: parse_preview(&preview), app_locked: false };
    *POLICY.lock().map_err(|_| "Không lưu được cài đặt thông báo.".to_owned())? = Some(Settings {
        policy, sound: sound.unwrap_or(true), accounts: account_settings.unwrap_or_default(),
        muted_scopes: muted_scopes.unwrap_or_default().into_iter().take(100).collect(),
        quiet: quiet_hours,
    });
    Ok(())
}

#[tauri::command]
pub fn notifications_test(app: AppHandle) -> Result<(), String> {
    app.notification()
        .builder()
        .title("Lumina Veyra")
        .body("Đây là thông báo thử từ Lumina Veyra.")
        .show()
        .map_err(|_| "Không gửi được thông báo thử.".to_owned())
}

/// Tên nền tảng theo mã tài khoản ("zalo:123", "messenger:personal:…", "discord:personal:…"…).
fn platform(account_id: &str) -> &'static str {
    const PLATFORMS: &[(&str, &str)] = &[
        ("zalo", "Zalo"),
        ("messenger", "Messenger"),
        ("discord", "Discord"),
        ("linkedin", "LinkedIn"),
        ("mail", "Mail"),
        ("gmail", "Mail"),
    ];
    let key = account_id.split(':').next().unwrap_or_default();
    PLATFORMS
        .iter()
        .find_map(|&(candidate, value)| (candidate == key).then_some(value))
        .unwrap_or("Lumina")
}

/// Temporary diagnostics: appends one timestamped line (max 300 chars) to `notify-debug.log` in the app data dir, keeping the last 200 lines.
/// Callers must pass only counts, flags and reasons: never message text, names or full ids.
fn diag(app: &AppHandle, line: &str) {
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
fn message_notification(
    app: &AppHandle,
    account_id: &str,
    event_id: &str,
    sender: &str,
    text: &str,
) {
    eprintln!("[notify] có tin từ {sender} cho {account_id}");
    diag(
        app,
        &format!(
            "notify.message account={} event=..{}",
            account_id
                .rsplit(':')
                .next()
                .map(|s| tail(s))
                .unwrap_or_default(),
            tail(event_id)
        ),
    );
    let now = std::time::UNIX_EPOCH
        .elapsed()
        .map(|elapsed| elapsed.as_secs() as i64)
        .unwrap_or(0);
    if POLICY
        .lock()
        .ok()
        .and_then(|p| p.as_ref().and_then(|settings| settings.quiet))
        .is_some_and(|quiet| quiet.is_quiet(now))
    {
        eprintln!("[notify] bỏ qua {account_id}: đang trong giờ yên tĩnh");
        diag(app, "notify.skip reason=quiet_hours");
        return;
    }
    if POLICY
        .lock()
        .ok()
        .and_then(|p| {
            p.as_ref()
                .map(|settings| scope_muted(&settings.muted_scopes, account_id))
        })
        .unwrap_or(false)
    {
        eprintln!("[notify] bỏ qua {account_id}: tài khoản đã tắt thông báo");
        diag(app, "notify.skip reason=muted_scope");
        return;
    }
    let (policy, sound) = POLICY
        .lock()
        .ok()
        .and_then(|p| p.as_ref().map(|settings| settings.for_account(account_id)))
        .unwrap_or_else(|| (NotificationPolicy::default(), true));
    let Some(rendered) = render(&policy, account_id, sender, text) else {
        eprintln!("[notify] bỏ qua {account_id}: chính sách thông báo không cho hiện (không làm phiền hoặc ẩn)");
        diag(
            app,
            &format!(
                "notify.skip reason=policy dnd={} muted_account={} preview={:?}",
                policy.do_not_disturb,
                policy.muted_accounts.iter().any(|m| m == account_id),
                policy.preview
            ),
        );
        return;
    };
    if let Ok(mut recent) = RECENT.lock() {
        let mut hash = DefaultHasher::new();
        (account_id, event_id, sender, text).hash(&mut hash);
        if !recent
            .get_or_insert_with(Recent::default)
            .accept(hash.finish(), Instant::now())
        {
            eprintln!("[notify] bỏ qua {account_id}: tin vừa báo xong (trùng)");
            diag(app, "notify.skip reason=duplicate_3s");
            return;
        }
    }
    show_message_notification(app, account_id, rendered, sound);
}

fn show_message_notification(app: &AppHandle, account_id: &str, rendered: Rendered, sound: bool) {
    let label = platform(account_id);
    let rendered = Rendered {
        title: format!("{label} · {}", rendered.title),
        body: rendered.body,
    };
    let mut notification = app
        .notification()
        .builder()
        .title(rendered.title)
        .body(rendered.body);
    if sound && should_play_system_sound(Instant::now()) {
        let name = if cfg!(target_os = "macos") {
            "Glass"
        } else if cfg!(windows) {
            "Default"
        } else {
            "message-new-instant"
        };
        notification = notification.sound(name);
    }
    match notification.show() {
        Ok(()) => diag(app, "notify.shown via=system show()=Ok"),
        Err(error) => {
            eprintln!("[notify] không hiện được thông báo hệ thống: {error}");
            diag(app, &format!("notify.shown via=system show()=Err {error}"));
        }
    }
}

/// Last 4 characters of an id (diagnostics only).
fn tail(id: &str) -> String { let n = id.chars().count(); id.chars().skip(n.saturating_sub(4)).collect() }

#[tauri::command]
pub fn notifications_message(app: AppHandle, account_id: String, event_id: Option<String>, sender: String, text: String, avatar: Option<String>, target: Option<NotificationTarget>) -> Result<(), String> {
    let clip = |s: &str, n: usize| s.chars().filter(|c| !c.is_control()).take(n).collect::<String>();
    // Keep validating app-supplied notification metadata while native cards use the system app icon and click behavior.
    let avatar = avatar.filter(|a| a.len() <= 150_000 && (a.starts_with("data:image/png;base64,") || a.starts_with("data:image/jpeg;base64,") || a.starts_with("data:image/webp;base64,")));
    let _ = (avatar, target.and_then(NotificationTarget::checked));
    message_notification(&app, &clip(&account_id, 128), &clip(event_id.as_deref().unwrap_or_default(), 512), &clip(&sender, 80), &clip(&text, 200));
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
