use super::*;
use std::collections::HashSet;

pub(super) struct WorkerEvents {
    host: ZaloHost,
    generation: u64,
    attempt_id: String,
    expected_account: Option<String>,
    threads: Arc<Mutex<HashSet<(String, bool)>>>,
    active_generation: Arc<Mutex<u64>>,
    avatar_epoch: Arc<AtomicU64>,
    active_account: Arc<Mutex<Option<String>>>,
    cache: SharedCache,
    pending: Arc<Mutex<HashMap<String, ZaloCachedMessage>>>,
    pending_direct: Arc<Mutex<HashSet<String>>>,
    attachments: AttachmentMap,
    member_profiles: HashSet<String>,
    profile_seen: Arc<Mutex<HashSet<(String, bool)>>>,
    avatar_slots: Arc<tokio::sync::Semaphore>,
    collage_seen: Arc<Mutex<HashSet<String>>>,
    preview_seen: Arc<Mutex<HashSet<(String, bool, String)>>>,
    imported: usize,
    import_failed: bool,
    phone_status: String,
}

#[derive(Clone, Copy)]
enum Flow {
    Forward,
    Consumed,
    Stop,
}

type EventHandler = fn(&mut WorkerEvents, &mut Value) -> Flow;
const EVENTS: &[(&str, EventHandler)] = &[
    ("disconnected", WorkerEvents::on_disconnect),
    ("error", WorkerEvents::on_disconnect),
    ("connected", WorkerEvents::on_connected),
    ("profile", WorkerEvents::on_profile),
    ("message", WorkerEvents::on_message),
    ("phone_sync", WorkerEvents::on_phone_sync),
    ("phone_batch", WorkerEvents::on_phone_sync),
    ("message_sync", WorkerEvents::on_message_sync),
    ("direct_verified", WorkerEvents::on_direct),
    ("direct_verify_error", WorkerEvents::on_direct),
    ("sticker_suggestions", WorkerEvents::on_suggestions),
    ("thread_profiles", WorkerEvents::on_thread_profiles),
    ("friend_names", WorkerEvents::on_friend_names),
    ("friends", WorkerEvents::on_friends),
    ("groups", WorkerEvents::on_groups),
    ("group_history", WorkerEvents::on_group_history),
    ("group_history_done", WorkerEvents::on_group_history),
    ("group_history_error", WorkerEvents::on_group_history),
];

async fn attachment_preview(
    sprite: Option<Value>,
    voice: bool,
    attachment: &IncomingAttachment,
) -> Option<String> {
    let animated = match sprite {
        Some(raw) => sticker_preview(&raw).await,
        None => None,
    };
    if voice {
        media_bytes(&attachment.url, 1_048_576)
            .await
            .filter(|data| data.len() >= 12 && &data[4..8] == b"ftyp")
            .map(|data| format!("data:audio/mp4;base64,{}", STANDARD.encode(data)))
    } else {
        match animated {
            Some(image) => Some(image),
            None => avatar_data(attachment.thumb.as_deref().unwrap_or(&attachment.url))
                .await
                .filter(|data| data.len() <= 1_398_200),
        }
    }
}

fn with_active_owner(
    generation_lock: &Mutex<u64>,
    generation: u64,
    account_lock: &Mutex<Option<String>>,
    owner: &str,
    emit: impl FnOnce(),
) {
    let Ok(current) = generation_lock.lock() else {
        return;
    };
    if *current != generation {
        return;
    }
    // The event callback can also lock the account. Release that guard before emitting.
    let same_owner = account_lock
        .lock()
        .map(|active| active.as_deref() == Some(owner))
        .unwrap_or(false);
    if same_owner {
        emit();
    }
}

impl WorkerEvents {
    pub(super) fn new(
        host: ZaloHost,
        generation: u64,
        attempt_id: String,
        expected_account: Option<String>,
        state: &ZaloWorker,
    ) -> Self {
        Self {
            host,
            generation,
            attempt_id,
            expected_account,
            threads: state.1.clone(),
            active_generation: state.2.clone(),
            avatar_epoch: state.3.clone(),
            active_account: state.4.clone(),
            cache: state.5.clone(),
            pending: state.6.clone(),
            pending_direct: state.8.clone(),
            attachments: state.9.clone(),
            member_profiles: HashSet::new(),
            profile_seen: Arc::default(),
            avatar_slots: Arc::new(tokio::sync::Semaphore::new(4)),
            collage_seen: Arc::default(),
            preview_seen: Arc::default(),
            imported: 0,
            import_failed: false,
            phone_status: String::new(),
        }
    }
    pub(super) fn read(mut self, stdout: std::process::ChildStdout) {
        let active_generation = self.active_generation.clone();
        for line in BufReader::new(stdout).lines() {
            let Ok(current) = active_generation.lock() else {
                return;
            };
            if *current != self.generation {
                return;
            }
            let Ok(line) = line else { break };
            if line.len() > 2_000_000 {
                break;
            }
            let Ok(mut value) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            match self.handle(&mut value) {
                Flow::Stop => break,
                Flow::Consumed => continue,
                Flow::Forward => self.forward(value),
            }
        }
        self.stopped();
    }
    fn handle(&mut self, value: &mut Value) -> Flow {
        let kind = value["type"].as_str().unwrap_or_default();
        let Some((_, on_event)) = EVENTS.iter().find(|(name, _)| *name == kind) else {
            return Flow::Forward;
        };
        on_event(self, value)
    }
    fn clear_session(&self) {
        self.avatar_epoch.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut known) = self.threads.lock() {
            known.clear();
        }
        if let Ok(mut account) = self.active_account.lock() {
            *account = None;
        }
        if let Ok(mut requests) = self.pending.lock() {
            requests.clear();
        }
        if let Ok(mut requests) = self.pending_direct.lock() {
            requests.clear();
        }
        if let Ok(mut items) = self.attachments.lock() {
            items.clear();
        }
    }
    fn on_disconnect(&mut self, _value: &mut Value) -> Flow {
        self.clear_session();
        self.member_profiles.clear();
        Flow::Forward
    }
    fn on_connected(&mut self, value: &mut Value) -> Flow {
        let host = &self.host;
        let attempt_id = &self.attempt_id;
        let expected_account = &self.expected_account;
        let active_account = &self.active_account;
        let account = value
            .get("accountId")
            .and_then(Value::as_str)
            .filter(|id| {
                !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_digit())
            })
            .map(str::to_owned);
        if expected_account
            .as_ref()
            .is_some_and(|expected| account.as_ref() != Some(expected))
        {
            host.emit(json!({"type":"error", "code":"restore_failed", "attemptId":attempt_id, "message":"Phiên đã lưu không khớp tài khoản. Hãy kết nối lại bằng mã QR."}));
            return Flow::Stop;
        }
        if let Ok(mut current_account) = active_account.lock() {
            *current_account = account.clone();
        }
        if host.intent_foreground {
            if let (Some(account), Ok(mut shown)) = (account.as_ref(), host.foreground.lock()) {
                *shown = Some(account.clone());
            }
        }
        host.emit(json!({"type":"connected", "attemptId":attempt_id}));
        if let Some(account) = account {
            self.connected_cache(value, account);
        } else {
            host.emit(json!({"type":"cache_error", "attemptId":attempt_id}));
            host.emit(json!({"type":"session_warning", "attemptId":attempt_id}));
        }
        Flow::Consumed
    }
    fn connected_cache(&self, value: &Value, account: String) {
        let host = &self.host;
        let cache = &self.cache;
        let attempt_id = &self.attempt_id;
        let expected_account = &self.expected_account;
        clear_signed_out(&host.data_root, &account);
        let store = get_store_at(&host.data_root, &cache, true)
            .and_then(|s| s.ok_or("Không mở được cache.".to_owned()));
        if expected_account.is_none() {
            let saved = value
                .get("credentials")
                .filter(|value| !value.is_null())
                .is_some_and(|credentials| {
                    crate::zalo::vault::save(&account, credentials)
                        .and_then(|_| crate::zalo::vault::set_current(&account))
                        .is_ok()
                });
            if !saved {
                host.emit(json!({"type":"session_warning", "attemptId":attempt_id}));
            }
            // Other accounts keep their saved sessions so the user can switch between them.
        }
        host.emit(json!({"type":"session_cleanup_ok", "attemptId":attempt_id}));
        let saved = store.and_then(|store| {
            let snapshot = store
                .zalo_cache(Some(&account))
                .map_err(|_| "Không đọc được cache.".to_owned())?;
            store
                .upsert_zalo_cache(&account, None, &[], &[], false)
                .map_err(|_| "Không lưu được cache.".to_owned())?;
            Ok(snapshot)
        });
        match saved {
            Ok(Some(snapshot)) => {
                host.emit(json!({"type":"cache", "attemptId":attempt_id, "cache":snapshot_json(snapshot)}));
            }
            Ok(None) => {
                host.emit(json!({"type":"cache", "attemptId":attempt_id, "cache":{"accountName":null,"groups":[],"messages":[]}}));
            }
            Err(_) => {
                host.emit(json!({"type":"cache_error", "attemptId":attempt_id}));
            }
        }
    }
    fn on_profile(&mut self, value: &mut Value) -> Flow {
        let avatar = value
            .get("profile")
            .and_then(|p| p.get("avatarUrl"))
            .and_then(Value::as_str)
            .filter(|u| allowed_avatar_url(u).is_some())
            .map(str::to_owned);
        let name = value
            .get("profile")
            .and_then(|p| p.get("name"))
            .and_then(Value::as_str)
            .filter(|n| !n.is_empty() && n.chars().count() <= 120)
            .map(str::to_owned);
        let display_name = value
            .get("profile")
            .and_then(|p| p.get("displayName"))
            .and_then(Value::as_str)
            .filter(|n| n.len() <= 480)
            .map(str::to_owned);
        let zalo_name = value
            .get("profile")
            .and_then(|p| p.get("zaloName"))
            .and_then(Value::as_str)
            .filter(|n| n.len() <= 480)
            .map(str::to_owned);
        let status_text = value
            .get("profile")
            .and_then(|p| p.get("statusText"))
            .and_then(|v| {
                if v.is_null() {
                    Some(None)
                } else {
                    v.as_str()
                        .filter(|n| n.len() <= 1200)
                        .map(|s| Some(s.to_owned()))
                }
            });
        self.cache_profile(display_name, zalo_name, &status_text);
        *value = json!({"type": "profile", "profile": {"name": name}});
        if let Some(status) = status_text {
            value["profile"]["statusText"] = json!(status);
        }
        if let Some(avatar) = avatar {
            self.update_avatar(avatar);
        }

        Flow::Forward
    }
    fn update_avatar(&self, avatar: String) {
        let host = &self.host;
        let generation = self.generation;
        let attempt_id = &self.attempt_id;
        let active_generation = &self.active_generation;
        let avatar_epoch = &self.avatar_epoch;
        let active_account = &self.active_account;
        let avatar_host = host.clone();
        let avatar_attempt = attempt_id.clone();
        let avatar_generation = Arc::clone(&active_generation);
        let profile_epoch = avatar_epoch.fetch_add(1, Ordering::SeqCst) + 1;
        let current_epoch = Arc::clone(&avatar_epoch);
        let avatar_account = Arc::clone(&active_account);
        lumina_providers::cli::runtime().spawn(async move {
            if let Some(data) = avatar_data(&avatar).await {
                if let Ok(current) = avatar_generation.lock() {
                    if *current == generation
                        && current_epoch.load(Ordering::SeqCst) == profile_epoch
                    {
                        let mut event =
                            json!({"type":"avatar", "attemptId":avatar_attempt, "image":data});
                        // Ghi rõ ảnh thuộc tài khoản nào để giao diện không gán nhầm sang tài khoản đang chọn.
                        if let Some(account) = avatar_account
                            .lock()
                            .ok()
                            .and_then(|a| a.clone())
                            .filter(|a| {
                                !a.is_empty()
                                    && a.len() <= 128
                                    && a.bytes().all(|b| b.is_ascii_digit())
                            })
                        {
                            event["account"] = json!(account);
                        }
                        avatar_host.emit(event);
                    }
                }
            }
        });
    }
    fn cache_profile(
        &self,
        display_name: Option<String>,
        zalo_name: Option<String>,
        status_text: &Option<Option<String>>,
    ) {
        let host = &self.host;
        let attempt_id = &self.attempt_id;
        let active_account = &self.active_account;
        let cache = &self.cache;
        if display_name.is_some() || zalo_name.is_some() || status_text.is_some() {
            // Nhả khóa tài khoản trước khi emit: emit của worker nền cũng khóa nó (khóa không tái nhập, sẽ tự treo).
            let profile_account = active_account.lock().ok().and_then(|a| a.clone());
            if let Some(account) = profile_account.as_ref() {
                if let Ok(Some(store)) = get_store_at(&host.data_root, &cache, true) {
                    if store
                        .upsert_zalo_profile(
                            account,
                            display_name.as_deref(),
                            zalo_name.as_deref(),
                            status_text.as_ref().map(|v| v.as_deref()),
                        )
                        .is_err()
                    {
                        host.emit(json!({"type":"cache_error", "attemptId":attempt_id}));
                    }
                }
            }
        }
    }
    fn remember_thread(&mut self, message: &Value) {
        let (Some(id), Some(group)) = (message["threadId"].as_str(), message["group"].as_bool())
        else {
            return;
        };
        if group {
            self.remember_group_senders(message);
        }
        if valid_account_id(id) {
            if let Ok(mut known) = self.threads.lock() {
                known.insert((id.to_owned(), group));
            }
        }
    }
    fn remember_group_senders(&mut self, message: &Value) {
        if self.member_profiles.len() < 1000 {
            if let Some(verified) = sanitize_message(message) {
                self.remember_mentions(&verified);
            }
        }
        if message["self"] == false && self.member_profiles.len() < 1000 {
            if let Some(peer) = message["senderId"]
                .as_str()
                .filter(|id| valid_account_id(id))
            {
                self.member_profiles.insert(peer.to_owned());
            }
        }
    }
    fn remember_mentions(&mut self, message: &Value) {
        let Some(mentions) = message["mentions"].as_array() else {
            return;
        };
        for mention in mentions
            .iter()
            .take(1000usize.saturating_sub(self.member_profiles.len()))
        {
            if let Some(uid) = mention["uid"].as_str() {
                self.member_profiles.insert(uid.to_owned());
            }
        }
    }
    fn on_message(&mut self, value: &mut Value) -> Flow {
        if let Some(message) = value.get("message") {
            self.remember_thread(message);
        }
        self.prepare_attachment(value);
        let Some(mut message) = value.get("message").and_then(sanitize_message) else {
            return Flow::Consumed;
        };
        if value["message"]["historical"] == true {
            message["historical"] = json!(true);
        }
        *value = json!({"type":"message", "message":message});

        Flow::Forward
    }
    fn on_phone_sync(&mut self, value: &mut Value) -> Flow {
        let host = &self.host;
        let attempt_id = &self.attempt_id;
        let active_account = &self.active_account;
        let Some(account) = active_account.lock().ok().and_then(|guard| guard.clone()) else {
            return Flow::Consumed;
        };
        if value["type"] == "phone_batch" {
            self.import_phone_batch(value, &account);
            return Flow::Consumed;
        }
        let Some(mut status @ ("preparing" | "waiting" | "loading" | "done" | "partial" | "error")) =
            value["state"].as_str()
        else {
            return Flow::Consumed;
        };
        if status == "preparing" {
            self.imported = 0;
            self.import_failed = false;
        }
        if matches!(status, "done" | "partial") {
            status = self.import_status(status, &account);
        }
        let code = if status == "error" {
            value["code"].as_str().filter(|code| {
                matches!(
                    *code,
                    "PHONE_REJECTED"
                        | "PHONE_CANCELLED"
                        | "PHONE_BUSY"
                        | "PHONE_STORAGE"
                        | "PHONE_LOGGED_OUT"
                        | "PHONE_TIMEOUT"
                        | "PHONE_RUNTIME"
                        | "PHONE_DATA"
                        | "PHONE_DOWNLOAD"
                        | "PHONE_PROVIDER"
                        | "PHONE_FAILED"
                )
            })
        } else {
            None
        };
        if status != self.phone_status {
            eprintln!(
                "[zalo-phone-sync] state={status} code={}",
                code.unwrap_or("none")
            );
            self.phone_status = status.to_owned();
        }
        host.emit(json!({"type":"phone_sync","state":status,"count":self.imported,"code":code,"attemptId":attempt_id}));
        Flow::Consumed
    }
    fn import_status<'a>(&self, mut status: &'a str, account: &str) -> &'a str {
        let host = &self.host;
        let attempt_id = &self.attempt_id;
        let cache = &self.cache;
        if self.import_failed {
            status = "partial";
        }
        if self.imported > 0 {
            if let Some(snapshot) = get_store_at(&host.data_root, &cache, true)
                .ok()
                .flatten()
                .and_then(|store| store.zalo_cache(Some(account)).ok().flatten())
            {
                host.emit(
                    json!({"type":"cache","attemptId":attempt_id,"cache":snapshot_json(snapshot)}),
                );
            } else {
                status = "partial";
            }
        }
        status
    }
    fn import_phone_batch(&mut self, value: &Value, account: &str) {
        let host = &self.host;
        let cache = &self.cache;
        let Some(batch) = value["messages"].as_array().filter(|b| b.len() <= 50) else {
            self.import_failed = true;
            return;
        };
        let rows: Vec<_> = batch
            .iter()
            .filter_map(sanitize_message)
            .filter_map(|v| parse_message(&v))
            .filter(|m| {
                m.group
                    || m.sender_id.as_deref() == Some(if m.own { account } else { &m.thread_id })
            })
            .collect();
        self.import_failed |= rows.len() != batch.len();
        match get_store_at(&host.data_root, &cache, true)
            .ok()
            .flatten()
            .and_then(|store| store.import_zalo_history(account, &rows).ok())
        {
            Some(n) => self.imported += n,
            None => self.import_failed = true,
        }
    }
    fn on_message_sync(&mut self, value: &mut Value) -> Flow {
        let host = &self.host;
        let attempt_id = &self.attempt_id;
        if let (Some(status @ ("loading" | "done" | "partial")), Some(count)) =
            (value["state"].as_str(), value["count"].as_u64())
        {
            host.emit(
                json!({"type":"message_sync","state":status,"count":count,"attemptId":attempt_id}),
            );
        }
        Flow::Consumed
    }
    fn on_direct(&mut self, value: &mut Value) -> Flow {
        let threads = &self.threads;
        let active_account = &self.active_account;
        let pending_direct = &self.pending_direct;
        let Some(id) = value
            .get("threadId")
            .and_then(Value::as_str)
            .filter(|id| {
                !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_digit())
            })
            .map(str::to_owned)
        else {
            return Flow::Consumed;
        };
        let was_pending = pending_direct
            .lock()
            .map(|mut requests| requests.remove(&id))
            .unwrap_or(false);
        if !was_pending
            || active_account
                .lock()
                .map(|a| a.is_none() || a.as_deref() == Some(id.as_str()))
                .unwrap_or(true)
        {
            return Flow::Consumed;
        }
        let event_type = value.get("type").and_then(Value::as_str).unwrap_or("");
        if event_type == "direct_verified" {
            if let Ok(mut known) = threads.lock() {
                known.insert((id.clone(), false));
            } else {
                return Flow::Consumed;
            }
            *value = json!({"type":"direct_verified", "threadId":id});
        } else {
            let code = value
                .get("code")
                .and_then(Value::as_str)
                .filter(|code| {
                    matches!(
                        *code,
                        "DIRECT_REQUEST"
                            | "DIRECT_SESSION"
                            | "DIRECT_FORMAT"
                            | "DIRECT_IDENTITY"
                            | "DIRECT_INCOMPLETE"
                            | "DIRECT_UNAVAILABLE"
                            | "DIRECT_BLOCKED"
                            | "DIRECT_TIMEOUT"
                    )
                })
                .unwrap_or("DIRECT_REQUEST");
            *value = json!({"type":"direct_verify_error", "threadId":id, "code":code});
        }

        Flow::Forward
    }
    fn on_suggestions(&mut self, value: &mut Value) -> Flow {
        let host = &self.host;
        let suggest_host = host.clone();
        let suggestions = value.clone();
        lumina_providers::cli::runtime().spawn(async move {
            if let Some(event) = stickers::suggestion_event(&suggestions).await {
                suggest_host.emit(event);
            }
        });
        Flow::Consumed
    }
    fn on_thread_profiles(&mut self, value: &mut Value) -> Flow {
        let active_account = &self.active_account;
        let Some(profiles) = value
            .get("profiles")
            .and_then(Value::as_array)
            .filter(|p| p.len() <= 100)
        else {
            return Flow::Consumed;
        };
        let account = active_account.lock().ok().and_then(|a| a.clone());
        let Some(account) = account else {
            return Flow::Consumed;
        };
        for profile in profiles {
            self.update_thread_profile(profile, &account);
        }
        Flow::Consumed
    }
    fn update_thread_profile(&self, profile: &Value, account: &String) {
        let host = &self.host;
        let attempt_id = &self.attempt_id;
        let threads = &self.threads;
        let (Some(id), Some(group)) = (
            profile.get("id").and_then(Value::as_str).filter(|id| {
                !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_digit())
            }),
            profile.get("group").and_then(Value::as_bool),
        ) else {
            return;
        };
        if (group || !self.member_profiles.contains(id))
            && !threads
                .lock()
                .map(|known| known.contains(&(id.to_owned(), group)))
                .unwrap_or(false)
        {
            return;
        }
        let name = profile
            .get("name")
            .and_then(Value::as_str)
            .filter(|n| !n.is_empty() && n.chars().count() <= 120);
        let gender = profile["gender"]
            .as_str()
            .filter(|g| !group && matches!(*g, "male" | "female"));
        let send_restricted = profile
            .get("sendRestricted")
            .and_then(Value::as_bool)
            .filter(|_| group);
        if name.is_some() || gender.is_some() || send_restricted.is_some() {
            host.emit(
                json!({"type":"thread_profile", "attemptId":attempt_id, "threadId":id,
                    "group":group, "name":name, "gender":gender, "sendRestricted":send_restricted}),
            );
        }
        // A group with no picture of its own shows up to three member portraits, like the Zalo app: fetched here, never by the page.
        self.thread_collage(profile, account, id, group);
        self.thread_avatar(profile, account, id, group);
    }
    fn thread_avatar(&self, profile: &Value, account: &str, id: &str, group: bool) {
        let host = &self.host;
        let generation = self.generation;
        let attempt_id = &self.attempt_id;
        let active_generation = &self.active_generation;
        let active_account = &self.active_account;
        let profile_seen = &self.profile_seen;
        let avatar_slots = &self.avatar_slots;
        let Some(url) = profile
            .get("avatarUrl")
            .and_then(Value::as_str)
            .filter(|u| allowed_avatar_url(u).is_some())
            .map(str::to_owned)
        else {
            return;
        };
        let key = (id.to_owned(), group);
        let should_fetch = profile_seen
            .lock()
            .map(|mut seen| {
                if seen.len() >= 100 {
                    false
                } else {
                    seen.insert(key.clone())
                }
            })
            .unwrap_or(false);
        if !should_fetch {
            return;
        }
        let avatar_host = host.clone();
        let avatar_attempt = attempt_id.clone();
        let avatar_generation = Arc::clone(&active_generation);
        let avatar_account = Arc::clone(&active_account);
        let expected_account = account.to_owned();
        let avatar_key = key.clone();
        let slots = Arc::clone(&avatar_slots);
        let seen = Arc::clone(&profile_seen);
        lumina_providers::cli::runtime().spawn(async move {
                let Ok(_permit) = slots.acquire_owned().await else {
                    return;
                };
                let data = avatar_data(&url).await.filter(|data| data.len() <= 180_000);
                if data.is_none() {
                    if let Ok(mut seen) = seen.lock() {
                        seen.remove(&avatar_key);
                    }
                }
                if let Some(data) = data {
                    with_active_owner(&avatar_generation, generation, &avatar_account, &expected_account, || {
                                crate::zalo::profile_images::save_profile_image_at(
                                    &avatar_host.data_root,
                                    &format!("zalo:{expected_account}"),
                                    &format!(
                                        "{}:{}",
                                        if avatar_key.1 { "g" } else { "u" },
                                        avatar_key.0
                                    ),
                                    &data,
                                );
                                avatar_host.emit(json!({"type":"thread_avatar", "attemptId":avatar_attempt, "threadId":avatar_key.0, "group":avatar_key.1, "image":data}));
                    });
                }
            });
    }
    fn member_avatars(profile: &Value, group: bool) -> Vec<String> {
        if group {
            profile
                .get("memberAvatars")
                .and_then(Value::as_array)
                .map(|list| {
                    list.iter()
                        .filter_map(Value::as_str)
                        .filter(|u| allowed_avatar_url(u).is_some())
                        .take(3)
                        .map(str::to_owned)
                        .collect()
                })
                .unwrap_or_default()
        } else {
            Vec::new()
        }
    }
    fn thread_collage(&self, profile: &Value, account: &str, id: &str, group: bool) {
        let collage_seen = &self.collage_seen;
        let collage = Self::member_avatars(profile, group);
        if collage.len() >= 2 {
            let count = profile
                .get("memberCount")
                .and_then(Value::as_u64)
                .filter(|count| *count <= 100_000);
            let first_time = collage_seen
                .lock()
                .map(|mut seen| seen.len() < 300 && seen.insert(format!("{account}:{id}")))
                .unwrap_or(false);
            if first_time {
                self.spawn_collage(collage, count, account, id);
            }
        }
    }
    fn spawn_collage(&self, collage: Vec<String>, count: Option<u64>, account: &str, id: &str) {
        let host = &self.host;
        let generation = self.generation;
        let attempt_id = &self.attempt_id;
        let active_generation = &self.active_generation;
        let active_account = &self.active_account;
        let avatar_slots = &self.avatar_slots;
        let (collage_host, collage_attempt, collage_generation) = (
            host.clone(),
            attempt_id.clone(),
            Arc::clone(&active_generation),
        );
        let (collage_account, expected_owner, slots, thread_id) = (
            Arc::clone(&active_account),
            account.to_owned(),
            Arc::clone(&avatar_slots),
            id.to_owned(),
        );
        lumina_providers::cli::runtime().spawn(async move {
                        let mut images = Vec::new();
                        for url in collage {
                            let Ok(_permit) = Arc::clone(&slots).acquire_owned().await
                            else {
                                return;
                            };
                            if let Some(data) =
                                avatar_data(&url).await.filter(|data| data.len() <= 60_000)
                            {
                                images.push(data);
                            }
                        }
                        if images.len() < 2 {
                            return;
                        }
                        let current = collage_generation
                            .lock()
                            .map(|current| *current == generation)
                            .unwrap_or(false);
                        let same_owner = collage_account
                            .lock()
                            .map(|owner| owner.as_deref() == Some(expected_owner.as_str()))
                            .unwrap_or(false);
                        if current && same_owner {
                            collage_host.emit(json!({"type":"thread_collage", "attemptId":collage_attempt, "threadId":thread_id, "group":true, "images":images, "count":count}));
                        }
                    });
    }
    fn on_friend_names(&mut self, value: &mut Value) -> Flow {
        let host = &self.host;
        let attempt_id = &self.attempt_id;
        let Some(list) = value
            .get("names")
            .and_then(Value::as_array)
            .filter(|list| list.len() <= 1500)
        else {
            return Flow::Consumed;
        };
        let names: Vec<Value> = list
            .iter()
            .filter_map(|entry| {
                let id = entry
                    .get("id")?
                    .as_str()
                    .filter(|id| valid_account_id(id))?;
                let name = entry
                    .get("name")?
                    .as_str()
                    .filter(|name| !name.is_empty() && name.chars().count() <= 120)?;
                Some(json!({"id": id, "name": name}))
            })
            .collect();
        host.emit(json!({"type":"friend_names", "attemptId":attempt_id, "names":names}));
        Flow::Consumed
    }
    fn on_friends(&mut self, value: &mut Value) -> Flow {
        let Some(ids) = value
            .get("ids")
            .and_then(Value::as_array)
            .filter(|ids| ids.len() <= 5000)
        else {
            return Flow::Consumed;
        };
        let ids = ids
            .iter()
            .filter_map(Value::as_str)
            .filter(|id| valid_account_id(id))
            .map(str::to_owned)
            .collect::<Vec<_>>();
        *value = json!({"type":"friends", "ids":ids});

        Flow::Forward
    }
    fn on_groups(&mut self, value: &mut Value) -> Flow {
        let threads = &self.threads;
        let Some(groups) = value.get("groups").and_then(Value::as_array) else {
            return Flow::Consumed;
        };
        if groups.len() > 500 {
            return Flow::Consumed;
        }
        let mut cleaned = Vec::new();
        let Ok(mut known) = threads.lock() else {
            return Flow::Consumed;
        };
        for group in groups {
            let Some(id) = group.get("id").and_then(Value::as_str).filter(|id| {
                !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_digit())
            }) else {
                continue;
            };
            let name = group
                .get("name")
                .and_then(Value::as_str)
                .filter(|name| !name.is_empty() && name.chars().count() <= 120);
            cleaned.push(json!({"id": id, "name": name}));
        }
        // A list is a point-in-time snapshot: live messages can arrive while
        // group metadata is loading. Never revoke live evidence from it.
        let partial = true;
        for group in &cleaned {
            if let Some(id) = group.get("id").and_then(Value::as_str) {
                known.insert((id.to_owned(), true));
            }
        }
        let empty = value.get("empty").and_then(Value::as_bool) == Some(true)
            && cleaned.is_empty()
            && partial;
        let complete = value
            .get("complete")
            .and_then(Value::as_bool)
            .unwrap_or(true);
        *value = json!({"type":"groups", "groups":cleaned, "partial":partial, "empty":empty, "complete":complete});

        Flow::Forward
    }
    fn on_group_history(&mut self, value: &mut Value) -> Flow {
        let threads = &self.threads;
        let Some(id) = value.get("threadId").and_then(Value::as_str) else {
            return Flow::Consumed;
        };
        if !threads
            .lock()
            .map(|known| known.contains(&(id.to_owned(), true)))
            .unwrap_or(false)
        {
            return Flow::Consumed;
        }
        if value.get("type").and_then(Value::as_str) == Some("group_history") {
            let Some(messages) = value
                .get("messages")
                .and_then(Value::as_array)
                .filter(|messages| messages.len() <= 50)
            else {
                return Flow::Consumed;
            };
            let id = id.to_owned();
            self.cache_history_quotes(&id, messages);
            let messages = sanitize_group_history(&id, messages);
            for message in &messages {
                self.remember_mentions(message);
            }
            *value = json!({"type":"group_history", "threadId":id, "messages":messages});
        }

        Flow::Forward
    }
    fn cache_history_quotes(&self, id: &str, messages: &[Value]) {
        let active_account = &self.active_account;
        if let Some(account) = active_account.lock().ok().and_then(|a| a.clone()) {
            for message in messages {
                if let (Some(quote), Some(message_id)) = (
                    message.get("quote"),
                    message.get("id").and_then(Value::as_str),
                ) {
                    if message_id.bytes().all(|b| b.is_ascii_digit()) {
                        crate::zalo::quotes::put(
                            &account,
                            crate::zalo::quotes::key(true, id, message_id),
                            quote.clone(),
                        );
                    }
                }
            }
        }
    }
    fn prepare_attachment(&mut self, value: &mut Value) {
        let host = &self.host;
        let attempt_id = &self.attempt_id;
        let active_account = &self.active_account;
        let attachments = &self.attachments;
        let preview_seen = &self.preview_seen;
        self.cache_quote(value);
        let raw = value
            .get_mut("message")
            .and_then(Value::as_object_mut)
            .and_then(|message| message.remove("attachment"));
        if let Some((attachment, allowed)) = raw.as_ref().and_then(incoming_attachment) {
            let message = value.get("message");
            let id = message
                .and_then(|m| m.get("id"))
                .and_then(Value::as_str)
                .filter(|id| {
                    !id.is_empty() && id.len() <= 128 && id.bytes().all(|c| c.is_ascii_digit())
                });
            let thread = message
                .and_then(|m| m.get("threadId"))
                .and_then(Value::as_str)
                .filter(|id| {
                    !id.is_empty() && id.len() <= 128 && id.bytes().all(|c| c.is_ascii_digit())
                });
            let group = message
                .and_then(|m| m.get("group"))
                .and_then(Value::as_bool);
            if let (Some(id), Some(thread), Some(group), Some(account)) = (
                id,
                thread,
                group,
                active_account.lock().ok().and_then(|a| a.clone()),
            ) {
                let key = (thread.to_owned(), group, id.to_owned());
                let available = allowed
                    && attachments
                        .lock()
                        .map(|mut items| {
                            if items.len() >= 100 && !items.contains_key(&key) {
                                if let Some(old) = items.keys().next().cloned() {
                                    items.remove(&old);
                                }
                            }
                            items.insert(key.clone(), attachment.clone());
                            true
                        })
                        .unwrap_or(false);
                host.emit(attachment_public(
                    &attachment,
                    available,
                    &attempt_id,
                    thread,
                    group,
                    id,
                ));
                let voice =
                    available && attachment.kind == "file" && attachment.filename == "voice.m4a";
                let first_preview = (voice
                    || ((available || attachment.thumb.is_some()) && attachment.kind == "image"))
                    && preview_seen
                        .lock()
                        .map(|mut seen| seen.insert(key.clone()))
                        .unwrap_or(false);
                if first_preview {
                    self.spawn_attachment_preview(attachment, raw, account, key, voice);
                }
            }
        }
    }
    fn spawn_attachment_preview(
        &self,
        attachment: IncomingAttachment,
        raw: Option<Value>,
        account: String,
        key: (String, bool, String),
        voice: bool,
    ) {
        let host = &self.host;
        let generation = self.generation;
        let attempt_id = &self.attempt_id;
        let active_generation = &self.active_generation;
        let active_account = &self.active_account;
        let avatar_slots = &self.avatar_slots;
        let sprite = raw.as_ref().and_then(|a| a.get("animation")).cloned();
        let preview_host = host.clone();
        let preview_attempt = attempt_id.clone();
        let preview_generation = Arc::clone(&active_generation);
        let preview_account = Arc::clone(&active_account);
        let preview_key = key.clone();
        let slots = Arc::clone(&avatar_slots);
        lumina_providers::cli::runtime().spawn(async move {
                        let Ok(_permit) = slots.acquire_owned().await else {
                            return;
                        };
                        let image = attachment_preview(sprite,voice,&attachment).await;
                        with_active_owner(&preview_generation, generation, &preview_account, &account, || {
                                    let event = if let Some(image) = image {
                                        json!({"type":"attachment_preview", "attemptId":preview_attempt, "threadId":preview_key.0, "group":preview_key.1, "messageId":preview_key.2, "image":image})
                                    } else {
                                        json!({"type":"attachment_preview_error", "attemptId":preview_attempt, "threadId":preview_key.0, "group":preview_key.1, "messageId":preview_key.2})
                                    };
                                    preview_host.emit(event);
                        });
                    });
    }
    fn cache_quote(&self, value: &mut Value) {
        let active_account = &self.active_account;
        if let Some(quote) = value
            .get_mut("message")
            .and_then(Value::as_object_mut)
            .and_then(|message| message.remove("quote"))
        {
            if let (Some(account), Some(message)) = (
                active_account.lock().ok().and_then(|a| a.clone()),
                value.get("message"),
            ) {
                if let (Some(thread), Some(group), Some(id)) = (
                    message.get("threadId").and_then(Value::as_str),
                    message.get("group").and_then(Value::as_bool),
                    message.get("id").and_then(Value::as_str),
                ) {
                    if thread.bytes().all(|b| b.is_ascii_digit())
                        && id.bytes().all(|b| b.is_ascii_digit())
                    {
                        crate::zalo::quotes::put(
                            &account,
                            crate::zalo::quotes::key(group, thread, id),
                            quote,
                        );
                    }
                }
            }
        }
    }
    fn acknowledged(&self, value: &Value) -> Option<ZaloCachedMessage> {
        if !matches!(value["type"].as_str(), Some("sent" | "send_error")) {
            return None;
        }
        let request = value["requestId"].as_str()?;
        let mut message = self.pending.lock().ok()?.remove(request)?;
        if value["type"] != "sent" {
            return None;
        }
        message.id = value["messageId"].as_str()?.to_owned();
        Some(message)
    }
    fn mark_synced(&self, value: &Value, account: &str) {
        let host = &self.host;
        // A finished sync is remembered even when the account has no groups, so a restart does not load them again ("Đang tải nhóm…").
        if value.get("type").and_then(Value::as_str) == Some("groups")
            && value.get("complete").and_then(Value::as_bool) == Some(true)
        {
            if let Some(marker) = groups_marker(&host.data_root, account) {
                let _ = std::fs::write(marker, b"1");
            }
        }
    }
    fn cache_messages(value: &Value) -> Vec<ZaloCachedMessage> {
        match value.get("type").and_then(Value::as_str) {
            Some("message") => value
                .get("message")
                .and_then(parse_message)
                .into_iter()
                .collect::<Vec<_>>(),
            Some("group_history") => value
                .get("messages")
                .and_then(Value::as_array)
                .map(|items| items.iter().filter_map(parse_message).collect())
                .unwrap_or_default(),
            _ => Vec::new(),
        }
    }
    fn cache_event(
        &self,
        value: &Value,
        acknowledged: Option<ZaloCachedMessage>,
    ) -> Result<(), String> {
        let account = self
            .active_account
            .lock()
            .map_err(|_| "Không quản lý được cache.".to_owned())?;
        let Some(account) = account.as_deref() else {
            return Ok(());
        };
        let host = &self.host;
        let cache = &self.cache;
        let groups = if value.get("type").and_then(Value::as_str) == Some("groups") {
            parse_groups(&value)
        } else {
            Vec::new()
        };
        self.mark_synced(value, account);
        let mut messages = Self::cache_messages(value);
        if let Some(message) = acknowledged {
            messages.push(message);
        }
        if !groups.is_empty()
            || !messages.is_empty()
            || value.get("type").and_then(Value::as_str) == Some("groups")
        {
            get_store_at(&host.data_root, &cache, true)
                .and_then(|s| s.ok_or("Không mở được cache.".to_owned()))
                .and_then(|s| {
                    s.upsert_zalo_cache(
                        account,
                        None,
                        &groups,
                        &messages,
                        value.get("type").and_then(Value::as_str) == Some("groups")
                            && value.get("partial").and_then(Value::as_bool) == Some(false),
                    )
                    .map_err(|_| "Không lưu được cache.".to_owned())
                })
        } else {
            Ok(())
        }
    }
    fn forward(&mut self, mut value: Value) {
        let host = &self.host;
        let attempt_id = &self.attempt_id;
        let acknowledged = self.acknowledged(&value);
        let cache_result = self.cache_event(&value, acknowledged);
        if cache_result.is_err() {
            host.emit(json!({"type":"cache_error", "attemptId":attempt_id}));
        }
        if matches!(
            value.get("type").and_then(Value::as_str),
            Some(
                "reaction"
                    | "reaction_error"
                    | "undo"
                    | "undo_error"
                    | "delivery"
                    | "login"
                    | "message"
                    | "connected"
                    | "friends"
                    | "friends_error"
                    | "disconnected"
                    | "profile"
                    | "error"
                    | "sent"
                    | "send_error"
                    | "groups_loading"
                    | "groups"
                    | "groups_error"
                    | "group_history"
                    | "group_history_done"
                    | "group_history_error"
                    | "direct_verified"
                    | "direct_verify_error"
            )
        ) {
            if let Some(object) = value.as_object_mut() {
                object.insert("attemptId".into(), json!(attempt_id));
            }
            host.emit(value);
        }
    }
    fn stopped(&mut self) {
        if let Ok(current) = self.active_generation.lock() {
            if *current == self.generation {
                self.clear_session();
                self.host
                    .emit(json!({"type":"stopped", "attemptId":self.attempt_id}));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn capture(worker: &ZaloWorker) -> (WorkerEvents, Arc<Mutex<Vec<Value>>>) {
        let emitted = Arc::new(Mutex::new(Vec::new()));
        let output = emitted.clone();
        let host = ZaloHost {
            data_root: std::path::PathBuf::new(),
            foreground: Arc::default(),
            intent_foreground: false,
            emit: Arc::new(move |event| output.lock().unwrap().push(event)),
        };
        (
            WorkerEvents::new(host, 0, "a".into(), None, worker),
            emitted,
        )
    }

    #[test]
    fn routes_local_replies_once_and_filters_forwarded_friends() {
        let (mut events, output) = capture(&ZaloWorker::default());
        let mut names = json!({"type":"friend_names","names":[{"id":"17","name":"An"},{"id":"invalid","name":"B"}]});
        assert!(matches!(events.handle(&mut names), Flow::Consumed));
        let mut friends = json!({"type":"friends","ids":["17","invalid"],"extra":"discard"});
        assert!(matches!(events.handle(&mut friends), Flow::Forward));
        events.forward(friends);
        assert_eq!(
            *output.lock().unwrap(),
            vec![
                json!({"type":"friend_names","names":[{"id":"17","name":"An"}],"attemptId":"a"}),
                json!({"type":"friends","ids":["17"],"attemptId":"a"})
            ]
        );
    }

    #[test]
    fn mismatched_restore_stops_before_persisting_or_forwarding() {
        let worker = ZaloWorker::default();
        let (mut events, output) = capture(&worker);
        events.expected_account = Some("17".into());
        let mut connected = json!({"type":"connected","accountId":"18"});
        assert!(matches!(events.handle(&mut connected), Flow::Stop));
        assert!(worker.4.lock().unwrap().is_none());
        let emitted = output.lock().unwrap();
        assert_eq!(emitted.len(), 1);
        assert_eq!(emitted[0]["code"], "restore_failed");
    }
}
