//! Multi-destination posting: one job per confirmed "Đăng", one independent result per destination, persisted history and the
//! in-app schedule. Source of truth is this Lumina file; nothing here is read back from Facebook.
//!
//! Rules: a destination is claimed (saved as `sending`) before anything leaves the machine, nothing is retried automatically,
//! and a scheduled time that passed while Lumina could not send is `missed` until the user asks for it.
mod linkedin;
mod store;

use crate::messenger;
use crate::messenger::Graph;
use crate::messenger::Media;
use crate::messenger::PostError;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    future::Future,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};
use store::{Job, Kind, MediaRef, State, Target};

const MEDIA_PROJECT: &str = "publishing-media";
const MAX_TARGETS: usize = 40;
/// How late the scheduler may still send. It only covers its own tick and a browser that is still starting.
const GRACE: i64 = 120;

const INVALID: &str = "Yêu cầu không hợp lệ.";
fn bad_schedule() -> String {
    format!(
        "Chọn thời gian cách hiện tại từ {} phút đến {} ngày.",
        lumina_config::publishing_limits().local_lead_minutes,
        lumina_config::publishing_limits().max_schedule_days
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SubmitRequest {
    draft_id: String,
    message: String,
    scheduled_at: Option<i64>,
    media: Vec<MediaRef>,
    targets: Vec<TargetRequest>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TargetRequest {
    kind: Kind,
    #[serde(default)]
    account: String,
    #[serde(default)]
    owner: String,
    #[serde(default)]
    page_name: Option<String>,
    label: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TargetRef {
    job_id: String,
    target_id: String,
    /// Người dùng đã tự kiểm tra và thấy bài có trên mạng xã hội.
    #[serde(default)]
    published: bool,
}

#[derive(Debug)]
struct Outcome {
    state: State,
    detail: String,
    post_id: Option<String>,
}

impl Outcome {
    fn new(state: State, detail: impl Into<String>) -> Self {
        Self {
            state,
            detail: detail.into(),
            post_id: None,
        }
    }
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|time| time.as_secs() as i64)
        .unwrap_or(0)
}

fn random_id() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| "Không tạo được mã bài đăng.")?;
    Ok(hex(&bytes))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Marks claims made by this process, so a later process can tell its own in-flight work from an interrupted one.
fn runner() -> &'static str {
    static RUNNER: OnceLock<String> = OnceLock::new();
    RUNNER.get_or_init(|| random_id().unwrap_or_else(|_| std::process::id().to_string()))
}

fn publishing_dir() -> Result<PathBuf, String> {
    Ok(lumina_common::host::app_data_dir()?.join("publishing"))
}

fn emit_update() {
    lumina_common::host::emit("publishing-update", json!({}));
}

pub async fn command(name: &str, input: Value) -> Result<Value, String> {
    lumina_common::host::attach_runtime();
    let dir = publishing_dir()?;
    let handle =
        lumina_protocol::service_handler(ROUTES, name).ok_or_else(|| INVALID.to_owned())?;
    handle((dir, input)).await
}

fn target_input(input: Value) -> Result<TargetRef, String> {
    serde_json::from_value(input).map_err(|_| INVALID.to_owned())
}

pub fn supports(name: &str) -> bool {
    lumina_protocol::service_handler(ROUTES, name).is_some()
}

const ROUTES: lumina_protocol::ServiceRoutes<(PathBuf, Value)> = &[
    ("publishing_linkedin_account", |args| {
        Box::pin(handle_publishing_linkedin_account(args))
    }),
    ("publishing_linkedin_connect", |args| {
        Box::pin(handle_publishing_linkedin_connect(args))
    }),
    ("publishing_linkedin_disconnect", |args| {
        Box::pin(handle_publishing_linkedin_disconnect(args))
    }),
    ("publishing_list", |args| {
        Box::pin(handle_publishing_list(args))
    }),
    ("publishing_submit", |args| {
        Box::pin(handle_publishing_submit(args))
    }),
    ("publishing_cancel", |args| {
        Box::pin(handle_publishing_cancel(args))
    }),
    ("publishing_run_missed", |args| {
        Box::pin(handle_publishing_run_missed(args))
    }),
    ("publishing_acknowledge", |args| {
        Box::pin(handle_publishing_acknowledge(args))
    }),
    ("publishing_delete", |args| {
        Box::pin(handle_publishing_delete(args))
    }),
];

async fn handle_publishing_linkedin_account(
    (_dir, _input): (PathBuf, Value),
) -> Result<Value, String> {
    linkedin::account(now())
}

async fn handle_publishing_linkedin_connect(
    (_dir, input): (PathBuf, Value),
) -> Result<Value, String> {
    linkedin::connect(input["token"].as_str().ok_or(INVALID)?, now()).await
}

async fn handle_publishing_linkedin_disconnect(
    (_dir, _input): (PathBuf, Value),
) -> Result<Value, String> {
    linkedin::disconnect().map(|_| Value::Null)
}

async fn handle_publishing_list((dir, _input): (PathBuf, Value)) -> Result<Value, String> {
    store::read(&dir).and_then(|jobs| serde_json::to_value(jobs).map_err(|_| INVALID.to_owned()))
}

async fn handle_publishing_submit((dir, input): (PathBuf, Value)) -> Result<Value, String> {
    let request: SubmitRequest = serde_json::from_value(input).map_err(|_| INVALID)?;
    if request
        .targets
        .iter()
        .any(|target| target.kind == Kind::Profile)
    {
        crate::social::restore();
    }
    for item in &request.media {
        load_media(item)?;
    }
    let job = create_job(&dir, request, now())?;
    start_sending(&dir, &job);
    emit_update();
    serde_json::to_value(job).map_err(|_| INVALID.to_owned())
}

fn start_sending(dir: &Path, job: &Job) {
    for target in job
        .targets
        .iter()
        .filter(|target| target.state == State::Sending)
    {
        start(dir.to_owned(), job.id.clone(), target.id.clone());
    }
}

async fn handle_publishing_cancel((dir, input): (PathBuf, Value)) -> Result<Value, String> {
    let target = target_input(input)?;
    move_target(
        &dir,
        &target,
        State::Queued,
        State::Cancelled,
        "Đã hủy lịch. Bài chưa được gửi.",
    )?;
    Ok(Value::Null)
}

async fn handle_publishing_run_missed((dir, input): (PathBuf, Value)) -> Result<Value, String> {
    let target = target_input(input)?;
    crate::social::restore();
    claim_missed(&dir, &target, now())?;
    start(dir, target.job_id, target.target_id);
    Ok(Value::Null)
}

async fn handle_publishing_acknowledge((dir, input): (PathBuf, Value)) -> Result<Value, String> {
    acknowledge(&dir, target_input(input)?).await?;
    Ok(Value::Null)
}

async fn handle_publishing_delete((dir, input): (PathBuf, Value)) -> Result<Value, String> {
    let id = input["jobId"].as_str().ok_or(INVALID)?.to_owned();
    store::update(&dir, |jobs| {
        let job = jobs
            .iter()
            .find(|job| job.id == id)
            .ok_or("Không tìm thấy bài trong lịch sử.")?;
        if job
            .targets
            .iter()
            .any(|target| matches!(target.state, State::Sending | State::Queued))
        {
            return Err("Hãy hủy lịch hoặc chờ gửi xong trước khi xóa.".into());
        }
        jobs.retain(|job| job.id != id);
        Ok(())
    })?;
    emit_update();
    Ok(Value::Null)
}

/// Staged files are named after their SHA-256, so what is sent is exactly what the user confirmed.
fn load_media(item: &MediaRef) -> Result<Vec<u8>, String> {
    const MISSING: &str = "Không đọc được tệp đính kèm. Hãy chọn lại ảnh hoặc video.";
    let bytes = lumina_workspace::project_store_blob_get(MEDIA_PROJECT, &item.blob)
        .map_err(|_| MISSING.to_owned())?;
    if bytes.len() != item.size || hex(&Sha256::digest(&bytes)) != item.blob {
        return Err(MISSING.into());
    }
    Ok(bytes)
}

fn fingerprint(message: &str, media: &[MediaRef]) -> String {
    let mut digest = Sha256::new();
    digest.update(message.as_bytes());
    for item in media {
        digest.update([0]);
        digest.update(item.blob.as_bytes());
    }
    hex(&digest.finalize())
}

struct PostContent<'a> {
    message: &'a str,
    has_text: bool,
    media: &'a [MediaRef],
    scheduled_at: Option<i64>,
    outside_window: bool,
    now: i64,
}

type TargetStatus = (String, State, &'static str);
impl PostContent<'_> {
    fn page(&self, target: &TargetRequest) -> Result<TargetStatus, String> {
        if !messenger::vault::valid_page_id(&target.account) {
            return Err(INVALID.into());
        }
        if !self.has_text && self.media.is_empty() {
            return Err("Hãy nhập nội dung hoặc chọn ảnh, video.".into());
        }
        messenger::check_media(
            self.media
                .iter()
                .map(|item| (item.mime.as_str(), item.size)),
        )?;
        if self
            .scheduled_at
            .is_some_and(|due| !messenger::valid_page_schedule(due, self.now))
        {
            return Err(format!(
                "Page chỉ nhận lịch cách hiện tại từ {} phút đến {} ngày.",
                lumina_config::publishing_limits().page_lead_minutes,
                lumina_config::publishing_limits().max_schedule_days
            ));
        }
        Ok((
            format!("page:{}", target.account),
            State::Sending,
            "Đang gửi lên Page.",
        ))
    }
    fn profile(&self, target: &TargetRequest) -> Result<TargetStatus, String> {
        if target.owner.is_empty()
            || target.owner.len() > 30
            || !target.owner.bytes().all(|b| b.is_ascii_digit())
            || target.account.is_empty()
        {
            return Err("Chưa xác minh được tài khoản Facebook.".into());
        }
        if !self.has_text || !self.media.is_empty() {
            return Err("Đăng tự động bằng tài khoản cá nhân chỉ hỗ trợ văn bản.".into());
        }
        if target
            .page_name
            .as_ref()
            .is_some_and(|name| name.chars().count() > 100 || name.chars().any(char::is_control))
        {
            return Err("Tên Trang không hợp lệ.".into());
        }
        if self.outside_window {
            return Err(bad_schedule());
        }
        let key = format!(
            "profile:{}:{}",
            target.owner,
            target.page_name.as_deref().unwrap_or_default()
        );
        Ok(self.scheduled_status(key, "Đang mở Facebook và kiểm tra tài khoản."))
    }
    fn linkedin(&self, target: &TargetRequest) -> Result<TargetStatus, String> {
        if target.owner.is_empty() || target.owner.len() > 64 {
            return Err("Chưa kết nối tài khoản LinkedIn.".into());
        }
        if !self.has_text
            || self.message.chars().count()
                > lumina_config::publishing_limits().linked_in_post_chars
        {
            return Err(format!(
                "LinkedIn cần nội dung từ 1 đến {} ký tự.",
                lumina_config::publishing_limits().linked_in_post_chars
            ));
        }
        if self.media.len() > linkedin::MAX_IMAGES
            || self
                .media
                .iter()
                .any(|item| !matches!(item.mime.as_str(), "image/jpeg" | "image/png" | "image/gif"))
        {
            return Err("LinkedIn tự đăng chỉ nhận tối đa 20 ảnh JPG, PNG hoặc GIF.".into());
        }
        if self.outside_window {
            return Err(bad_schedule());
        }
        let key = format!("linkedin:{}", target.owner);
        Ok(self.scheduled_status(key, "Đang gửi lên LinkedIn."))
    }
    fn scheduled_status(&self, key: String, immediate: &'static str) -> TargetStatus {
        match self.scheduled_at {
            Some(_) => (key, State::Queued, "Chờ đến giờ. Cần để Lumina đang mở."),
            None => (key, State::Sending, immediate),
        }
    }
    fn target_status(&self, index: usize, target: &TargetRequest) -> Result<TargetStatus, String> {
        match target.kind {
            Kind::Page => self.page(target),
            Kind::Profile => self.profile(target),
            Kind::Linkedin => self.linkedin(target),
            Kind::Manual => Ok((
                format!("manual:{index}"),
                State::Manual,
                "Cần bạn tự đăng. Lumina không gửi bài này.",
            )),
        }
    }
    fn targets(&self, targets: Vec<TargetRequest>) -> Result<Vec<Target>, String> {
        let mut list: Vec<Target> = Vec::with_capacity(targets.len());
        let mut seen = HashSet::with_capacity(targets.len());
        for (index, mut target) in targets.into_iter().enumerate() {
            if target.label.is_empty() || target.label.chars().count() > 200 {
                return Err(INVALID.into());
            }
            target.page_name = target
                .page_name
                .map(|name| name.trim().to_owned())
                .filter(|name| !name.is_empty());
            let (key, state, detail) = self.target_status(index, &target)?;
            if !seen.insert(key.clone()) {
                return Err(format!("Nơi đăng bị chọn trùng: {}.", target.label));
            }
            list.push(Target {
                id: format!("{index}"),
                kind: target.kind,
                account: target.account,
                owner: target.owner,
                page_name: target.page_name,
                key,
                label: target.label,
                state,
                detail: detail.into(),
                post_id: None,
                runner: (state == State::Sending).then(|| runner().to_owned()),
                updated_at: self.now,
            });
        }
        Ok(list)
    }
}

fn create_job(dir: &Path, request: SubmitRequest, now: i64) -> Result<Job, String> {
    let SubmitRequest {
        draft_id,
        message,
        scheduled_at,
        media,
        targets,
    } = request;
    if draft_id.is_empty()
        || draft_id.len() > 64
        || message.encode_utf16().count() > lumina_config::publishing_limits().facebook_post_utf16
    {
        return Err(INVALID.into());
    }
    if targets.is_empty() || targets.len() > MAX_TARGETS {
        return Err("Hãy chọn từ 1 đến 40 nơi đăng.".into());
    }
    let id = random_id()?;
    let content = PostContent {
        message: &message,
        media: &media,
        has_text: !message.trim().is_empty(),
        now,
        scheduled_at,
        outside_window: scheduled_at.is_some_and(|due| {
            due < now + lumina_config::publishing_limits().local_lead_minutes * 60
                || due > now + lumina_config::publishing_limits().max_schedule_days * 86400
        }),
    };
    let list = content.targets(targets)?;
    let job = Job {
        id,
        draft_id,
        fingerprint: fingerprint(&message, &media),
        message,
        media,
        created_at: now,
        scheduled_at,
        targets: list,
    };
    store::update(dir, |jobs| {
        for target in job
            .targets
            .iter()
            .filter(|target| target.kind != Kind::Manual)
        {
            if repeated(jobs, &job.fingerprint, &target.key, now) {
                return Err(format!("Nội dung này đã gửi, đang chờ hoặc chưa rõ kết quả ở \"{}\". Hãy kiểm tra lịch sử đăng trước.", target.label));
            }
        }
        jobs.push(job.clone());
        Ok(())
    })?;
    Ok(job)
}

/// The same content is already on its way to, possibly on, or recently posted to this account.
fn repeated(jobs: &[Job], fingerprint: &str, key: &str, now: i64) -> bool {
    jobs.iter()
        .filter(|job| job.fingerprint == fingerprint)
        .any(|job| {
            job.targets.iter().any(|target| {
                target.key == key
                    && match target.state {
                        State::Sending | State::Queued | State::Unknown => true,
                        State::Published | State::Scheduled => now - target.updated_at < 86400,
                        _ => false,
                    }
            })
        })
}

/// The user asked for this one explicitly; it is claimed once, so a second click does nothing.
fn claim_missed(dir: &Path, target: &TargetRef, now: i64) -> Result<(), String> {
    store::update(dir, |jobs| {
        let job = jobs
            .iter()
            .find(|job| job.id == target.job_id)
            .ok_or(INVALID)?;
        let item = job
            .targets
            .iter()
            .find(|item| item.id == target.target_id && item.state == State::Missed)
            .ok_or("Trạng thái đã thay đổi. Hãy xem lại lịch sử đăng.")?;
        if repeated(jobs, &job.fingerprint, &item.key, now) {
            return Err(
                "Nội dung này đã được gửi hoặc đang chờ ở nơi đăng này. Hãy kiểm tra lịch sử đăng."
                    .into(),
            );
        }
        let item = find_target(jobs, target).ok_or(INVALID)?;
        item.state = State::Sending;
        item.detail = "Đang gửi theo yêu cầu của bạn.".into();
        item.runner = Some(runner().to_owned());
        item.updated_at = now;
        Ok(())
    })?;
    emit_update();
    Ok(())
}

fn find_target<'a>(jobs: &'a mut [Job], target: &TargetRef) -> Option<&'a mut Target> {
    jobs.iter_mut()
        .find(|job| job.id == target.job_id)?
        .targets
        .iter_mut()
        .find(|item| item.id == target.target_id)
}

fn move_target(
    dir: &Path,
    target: &TargetRef,
    from: State,
    to: State,
    detail: &str,
) -> Result<(), String> {
    store::update(dir, |jobs| {
        let item = find_target(jobs, target)
            .filter(|item| item.state == from)
            .ok_or("Trạng thái đã thay đổi. Hãy xem lại lịch sử đăng.")?;
        item.state = to;
        item.detail = detail.into();
        item.runner = None;
        item.updated_at = now();
        Ok(())
    })?;
    emit_update();
    Ok(())
}

async fn acknowledge(dir: &Path, target: TargetRef) -> Result<(), String> {
    let jobs = store::read(dir)?;
    let job = jobs
        .iter()
        .find(|job| job.id == target.job_id)
        .ok_or(INVALID)?;
    let item = job
        .targets
        .iter()
        .find(|item| item.id == target.target_id && item.state == State::Unknown)
        .ok_or("Lượt đăng này không còn ở trạng thái chưa rõ.")?;
    if item.kind == Kind::Profile {
        crate::social::restore();
        if !profile_ready(&item.account, &item.owner) {
            return Err("Hãy đăng nhập lại đúng tài khoản Facebook đã đăng bài.".into());
        }
        // The personal session keeps its own marker for this text; no marker means there is nothing left to release.
        if let Err(message) =
            messenger::messenger_personal_post_ack(item.account.clone(), job.message.clone()).await
        {
            if !message.starts_with("Không tìm thấy lượt đăng") {
                return Err(message);
            }
        }
    }
    let (state, found) = if target.published {
        (State::Published, "đã được đăng")
    } else {
        (State::Failed, "chưa được đăng")
    };
    let detail = format!("Bạn đã xác nhận bài {found}. Trước đó: {}", item.detail);
    move_target(dir, &target, State::Unknown, state, &detail)
}

fn start(dir: PathBuf, job_id: String, target_id: String) {
    tokio::spawn(async move {
        if let Err(message) = send_target(&dir, &job_id, &target_id, deliver).await {
            eprintln!("Không lưu được kết quả đăng bài: {message}");
        }
    });
}

/// Sends one claimed destination and records its own result; a failure here never touches the others.
async fn send_target<F, Fut>(
    dir: &Path,
    job_id: &str,
    target_id: &str,
    send: F,
) -> Result<(), String>
where
    F: FnOnce(Arc<Job>, Target) -> Fut,
    Fut: Future<Output = Outcome>,
{
    let jobs = store::read(dir)?;
    let job = jobs
        .into_iter()
        .find(|job| job.id == job_id)
        .ok_or(INVALID)?;
    let target = job
        .targets
        .iter()
        .find(|item| item.id == target_id && item.state == State::Sending)
        .ok_or(INVALID)?
        .clone();
    let outcome = send(Arc::new(job), target).await;
    let reference = TargetRef {
        job_id: job_id.to_owned(),
        target_id: target_id.to_owned(),
        published: false,
    };
    store::update(dir, |jobs| {
        if let Some(item) = find_target(jobs, &reference) {
            item.state = outcome.state;
            item.detail = outcome.detail;
            item.post_id = outcome.post_id;
            item.runner = None;
            item.updated_at = now();
        }
        release_media(jobs, job_id);
        Ok(())
    })?;
    emit_update();
    Ok(())
}

/// Deletes the staged files of a job once no destination is still sending them.
fn release_media(jobs: &[Job], job_id: &str) {
    let Some(job) = jobs.iter().find(|job| job.id == job_id) else {
        return;
    };
    for item in &job.media {
        let busy = media_is_sending(jobs, &item.blob);
        if !busy && !cfg!(test) {
            lumina_workspace::project_store_blob_remove(MEDIA_PROJECT, &item.blob);
        }
    }
}

fn media_is_sending(jobs: &[Job], blob: &str) -> bool {
    jobs.iter()
        .filter(|other| other.media.iter().any(|media| media.blob == blob))
        .any(|other| {
            other
                .targets
                .iter()
                .any(|target| target.state == State::Sending)
        })
}

async fn deliver(job: Arc<Job>, target: Target) -> Outcome {
    match target.kind {
        Kind::Page => deliver_page(job, target).await,
        Kind::Profile => deliver_profile(job, target).await,
        Kind::Linkedin => deliver_linkedin(job, target).await,
        Kind::Manual => Outcome::new(State::Manual, "Cần bạn tự đăng."),
    }
}

async fn deliver_linkedin(job: Arc<Job>, target: Target) -> Outcome {
    let images: Result<Vec<_>, _> = job.media.iter().map(load_media).collect();
    let images = match images {
        Ok(images) => images,
        Err(message) => return Outcome::new(State::Failed, message),
    };
    match linkedin::publish(&target.owner, &job.message, images, now()).await {
        Ok(id) => Outcome {
            state: State::Published,
            detail: "LinkedIn đã nhận bài đăng.".into(),
            post_id: Some(id),
        },
        Err(linkedin::Failure::Failed(message)) => Outcome::new(State::Failed, message),
        Err(linkedin::Failure::Unknown(message)) => Outcome::new(State::Unknown, message),
    }
}

async fn deliver_page(job: Arc<Job>, target: Target) -> Outcome {
    match publish_page_job(&job, &target).await {
        Ok(id) => page_receipt(&job, id),
        Err(PostError::Failed(message)) => Outcome::new(State::Failed, message),
        Err(PostError::Unknown(message)) => Outcome::new(State::Unknown, message),
    }
}

async fn publish_page_job(job: &Job, target: &Target) -> Result<String, PostError> {
    let token = messenger::vault::load(&target.account)
        .map_err(PostError::Failed)?
        .ok_or_else(|| PostError::Failed("Chưa kết nối Page này.".into()))?;
    let mut files = Vec::with_capacity(job.media.len());
    for item in &job.media {
        files.push((item, load_media(item).map_err(PostError::Failed)?));
    }
    let media: Vec<Media> = files
        .iter()
        .map(|(item, bytes)| Media {
            mime: &item.mime,
            name: &item.name,
            bytes,
        })
        .collect();
    messenger::publish_page(
        &Graph::default(),
        &token,
        &target.account,
        &job.message,
        &media,
        job.scheduled_at,
    )
    .await
}

fn page_receipt(job: &Job, id: String) -> Outcome {
    Outcome {
        state: if job.scheduled_at.is_some() {
            State::Scheduled
        } else {
            State::Published
        },
        detail: if job.scheduled_at.is_some() {
            "Facebook đã xác nhận lịch và sẽ tự đăng. Sửa hoặc hủy trên Meta Business Suite.".into()
        } else if job.media.iter().any(|item| item.mime.starts_with("video/")) {
            "Facebook đã nhận video và đang xử lý.".into()
        } else {
            "Facebook đã nhận bài đăng.".into()
        },
        post_id: Some(id),
    }
}

type Waiter = tokio::sync::oneshot::Sender<(String, String)>;
fn waiters() -> &'static Mutex<HashMap<String, Waiter>> {
    static WAITERS: OnceLock<Mutex<HashMap<String, Waiter>>> = OnceLock::new();
    WAITERS.get_or_init(Default::default)
}

/// One browser profile composes one post at a time.
fn slot_lock(slot: &str) -> Arc<tokio::sync::Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> = OnceLock::new();
    LOCKS
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .entry(slot.to_owned())
        .or_default()
        .clone()
}

/// The result of a personal-session attempt, reported by the page script or its watchdog.
pub fn personal_report(slot: &str, state: &str, message: &str) {
    let waiter = waiters().lock().ok().and_then(|mut all| all.remove(slot));
    if let Some(waiter) = waiter {
        let _ = waiter.send((state.to_owned(), message.to_owned()));
    }
}

/// The slot is signed in and still belongs to the Facebook account the user chose.
fn profile_ready(slot: &str, owner: &str) -> bool {
    messenger::messenger_personal_accounts()
        .iter()
        .any(|account| {
            account["slot"] == slot && account["connected"] == true && account["id"] == owner
        })
}

async fn deliver_profile(job: Arc<Job>, target: Target) -> Outcome {
    let lock = slot_lock(&target.account);
    let _guard = lock.lock().await;
    if let Err(outcome) = await_profile(&target).await {
        return outcome;
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    if let Ok(mut all) = waiters().lock() {
        all.insert(target.account.clone(), sender);
    }
    if let Err(message) = messenger::messenger_publish_personal(
        target.account.clone(),
        job.message.clone(),
        target.page_name.clone(),
    )
    .await
    {
        if let Ok(mut all) = waiters().lock() {
            all.remove(&target.account);
        }
        let state = if message.contains("chưa rõ kết quả") {
            State::Unknown
        } else {
            State::Failed
        };
        return Outcome::new(state, message);
    }
    profile_receipt(receiver).await
}

async fn await_profile(target: &Target) -> Result<(), Outcome> {
    // A browser that is still starting gets a short wait; a different or signed-out account never posts.
    let mut attempt = 0;
    loop {
        if profile_ready(&target.account, &target.owner) {
            return Ok(());
        }
        if attempt == 20 {
            return Err(Outcome::new(
                State::Failed,
                "Tài khoản đã chọn chưa đăng nhập hoặc đã đổi. Bài chưa được gửi.",
            ));
        }
        attempt += 1;
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
}

async fn profile_receipt(receiver: tokio::sync::oneshot::Receiver<(String, String)>) -> Outcome {
    match tokio::time::timeout(Duration::from_secs(100), receiver).await {
        Ok(Ok((state, message))) => Outcome::new(
            match state.as_str() {
                "failed" => State::Failed,
                "published" => State::Published,
                _ => State::Unknown,
            },
            message,
        ),
        _ => Outcome::new(
            State::Unknown,
            "Chưa xác định được bài đã đăng hay chưa. Hãy kiểm tra Facebook trước khi thử lại.",
        ),
    }
}

#[derive(Debug, PartialEq)]
enum DueAction {
    Wait,
    Fire,
    Missed,
}

fn due_action(due: i64, now: i64, started: i64, ready: bool) -> DueAction {
    if now < due {
        DueAction::Wait
    } else if due < started || now - due > GRACE {
        DueAction::Missed
    } else if ready {
        DueAction::Fire
    } else {
        DueAction::Wait
    }
}

/// Saves what became due and returns the destinations claimed for sending now.
fn claim_due(
    dir: &Path,
    now: i64,
    started: i64,
    ready: impl Fn(&Target) -> bool,
) -> Result<Vec<(String, String)>, String> {
    let mut claimed = Vec::new();
    let pending = store::read(dir)?.iter().any(|job| {
        job.targets.iter().any(|target| match target.state {
            State::Queued => job.scheduled_at.is_some_and(|due| due <= now),
            State::Sending => {
                target.runner.as_deref() != Some(runner()) && now - target.updated_at > 900
            }
            _ => false,
        })
    });
    if !pending {
        return Ok(claimed);
    }
    store::update(dir, |jobs| {
        interrupt(jobs, now, 900);
        for job in jobs.iter_mut() {
            let Some(due) = job.scheduled_at else {
                continue;
            };
            for target in job
                .targets
                .iter_mut()
                .filter(|target| target.state == State::Queued)
            {
                match due_action(due, now, started, ready(target)) {
                    DueAction::Wait => continue,
                    DueAction::Missed => {
                        target.state = State::Missed;
                        target.detail = "Đã lỡ giờ hẹn (ứng dụng đóng, máy ngủ hoặc tài khoản chưa sẵn sàng). Bài chưa được gửi.".into();
                    }
                    DueAction::Fire => {
                        target.state = State::Sending;
                        target.detail = "Đến giờ hẹn, đang gửi.".into();
                        target.runner = Some(runner().to_owned());
                        claimed.push((job.id.clone(), target.id.clone()));
                    }
                }
                target.updated_at = now;
            }
        }
        Ok(())
    })?;
    emit_update();
    Ok(claimed)
}

/// A claim left by another process that stopped mid-send may or may not have reached Facebook.
fn interrupt(jobs: &mut [Job], now: i64, older_than: i64) {
    for target in jobs.iter_mut().flat_map(|job| job.targets.iter_mut()) {
        if target.state == State::Sending
            && target.runner.as_deref() != Some(runner())
            && now - target.updated_at >= older_than
        {
            target.state = State::Unknown;
            target.detail =
                "Ứng dụng dừng khi đang gửi. Hãy kiểm tra Facebook trước khi đăng lại.".into();
            target.runner = None;
            target.updated_at = now;
        }
    }
}

fn has_state(jobs: &[Job], state: State) -> bool {
    jobs.iter()
        .any(|job| job.targets.iter().any(|target| target.state == state))
}

fn recover_scheduler(dir: &Path) {
    if store::read(dir).is_ok_and(|jobs| has_state(&jobs, State::Sending)) {
        if let Err(message) = store::update(dir, |jobs| {
            interrupt(jobs, now(), 0);
            Ok(())
        }) {
            eprintln!("{message}");
        }
    }
    // Nothing is mid-send now: drop files staged for posts that never started or were cut off.
    if store::read(dir).is_ok_and(|jobs| !has_state(&jobs, State::Sending)) {
        let _ = lumina_workspace::project_store_remove(MEDIA_PROJECT.to_owned());
    }
}

fn send_due_posts(dir: &Path, started: i64) {
    // Scheduled personal posts need their browser; bring it back before the time comes.
    if store::read(dir).is_ok_and(|jobs| has_state(&jobs, State::Queued)) {
        crate::social::restore();
    }
    match claim_due(dir, now(), started, |target| match target.kind {
        Kind::Linkedin => linkedin::ready(&target.owner, now()),
        _ => profile_ready(&target.account, &target.owner),
    }) {
        Ok(claimed) => {
            for (job, target) in claimed {
                start(dir.to_owned(), job, target);
            }
        }
        Err(message) => eprintln!("{message}"),
    }
}

/// Runs while the service runs. Only the process holding the scheduler lock sends due posts.
pub fn start_scheduler() {
    let started = now();
    tokio::spawn(async move {
        lumina_common::host::attach_runtime();
        let Ok(dir) = publishing_dir() else { return };
        let mut lock = None;
        loop {
            if lock.is_none() {
                lock = store::scheduler_lock(&dir);
                if lock.is_some() {
                    recover_scheduler(&dir);
                }
            }
            if lock.is_some() {
                send_due_posts(&dir, started);
            }
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
    });
}

#[cfg(test)]
mod tests;
