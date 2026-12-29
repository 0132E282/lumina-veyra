//! `publishing/jobs.json` in the app data folder: owner-only, written atomically, guarded by a file lock across processes.
use fs2::FileExt;
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::Path};

const MAX_JOBS: usize = 300;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Page,
    Profile,
    Linkedin,
    Manual,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Queued,
    Sending,
    Published,
    Scheduled,
    Unknown,
    Failed,
    Missed,
    Cancelled,
    Manual,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MediaRef {
    pub blob: String,
    pub name: String,
    pub mime: String,
    pub size: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub id: String,
    pub kind: Kind,
    /// Page id, or the personal account slot.
    pub account: String,
    /// Facebook account id of a personal destination, checked again before sending.
    pub owner: String,
    pub page_name: Option<String>,
    /// Account-scoped identity used to keep history apart and to refuse repeats.
    pub key: String,
    pub label: String,
    pub state: State,
    pub detail: String,
    pub post_id: Option<String>,
    pub runner: Option<String>,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String,
    pub draft_id: String,
    pub fingerprint: String,
    pub message: String,
    pub media: Vec<MediaRef>,
    pub created_at: i64,
    pub scheduled_at: Option<i64>,
    pub targets: Vec<Target>,
}

fn lock_file(dir: &Path, name: &str) -> Result<fs::File, String> {
    fs::create_dir_all(dir).map_err(|_| "Không tạo được thư mục đăng bài.")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))
            .map_err(|_| "Không bảo vệ được thư mục đăng bài.")?;
    }
    fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join(name))
        .map_err(|_| "Không khóa được lịch sử đăng.".into())
}

pub fn scheduler_lock(dir: &Path) -> Option<fs::File> {
    let file = lock_file(dir, "scheduler.lock").ok()?;
    FileExt::try_lock_exclusive(&file).ok()?;
    Some(file)
}

pub fn read(dir: &Path) -> Result<Vec<Job>, String> {
    match fs::read(dir.join("jobs.json")) {
        // A damaged file is reported, never replaced: it holds the schedule and what was already sent.
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| {
            "Lịch sử đăng bài bị hỏng; Lumina không gửi gì cho đến khi tệp được sửa.".into()
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(_) => Err("Không đọc được lịch sử đăng bài.".into()),
    }
}

fn finished(job: &Job) -> bool {
    job.targets.iter().all(|target| {
        !matches!(
            target.state,
            State::Queued | State::Sending | State::Missed | State::Unknown
        )
    })
}

/// Runs one read-change-write under the lock. Nothing is saved when `change` fails.
pub fn update(
    dir: &Path,
    change: impl FnOnce(&mut Vec<Job>) -> Result<(), String>,
) -> Result<(), String> {
    const FAILED: &str = "Không lưu được lịch sử đăng bài.";
    let lock = lock_file(dir, "jobs.lock")?;
    FileExt::lock_exclusive(&lock).map_err(|_| "Không khóa được lịch sử đăng.")?;
    let mut jobs = read(dir)?;
    change(&mut jobs)?;
    while jobs.len() > MAX_JOBS {
        let Some(index) = jobs.iter().position(finished) else {
            break;
        };
        jobs.remove(index);
    }
    let temp = dir.join("jobs.json.tmp");
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&temp).map_err(|_| FAILED)?;
    file.write_all(&serde_json::to_vec(&jobs).map_err(|_| FAILED)?)
        .and_then(|()| file.sync_all())
        .map_err(|_| FAILED)?;
    fs::rename(&temp, dir.join("jobs.json")).map_err(|_| FAILED.into())
}
