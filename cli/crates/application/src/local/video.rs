//! Ghép các clip video đã tạo thành một tệp MP4 bằng ffmpeg có sẵn trên máy.
//!
//! Không dùng shell: ffmpeg chạy với danh sách tham số cố định, dữ liệu clip đi qua tệp tạm
//! trong thư mục riêng và được xóa sau khi xong. Tệp kết quả lưu ở thư mục Videos/Movies của người dùng.

use base64::Engine;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const MAX_CLIPS: usize = 40;
const MAX_CLIP_BYTES: usize = 80 * 1024 * 1024;
pub(super) const MAX_TOTAL_BYTES: usize = 500 * 1024 * 1024;
const STEP_TIMEOUT: Duration = Duration::from_secs(300);

struct JobState {
    status: &'static str,
    error: Option<String>,
    done: usize,
    total: usize,
    path: Option<String>,
}

fn jobs() -> &'static Mutex<HashMap<String, Arc<Mutex<JobState>>>> {
    static JOBS: OnceLock<Mutex<HashMap<String, Arc<Mutex<JobState>>>>> = OnceLock::new();
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ClipIn {
    data: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ExportPoll {
    status: &'static str,
    error: Option<String>,
    done: usize,
    total: usize,
    path: Option<String>,
}

fn valid_request_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

fn find_ffmpeg() -> Option<PathBuf> {
    let name = if cfg!(windows) {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    dirs.extend(
        ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]
            .iter()
            .map(PathBuf::from),
    );
    if let Some(home) = home_dir() {
        dirs.push(home.join(".local/bin"));
    }
    dirs.into_iter().map(|d| d.join(name)).find(|p| p.is_file())
}

fn output_dir() -> Result<PathBuf, String> {
    let home = home_dir().ok_or_else(|| "Không xác định được thư mục người dùng.".to_owned())?;
    let base = if cfg!(target_os = "macos") {
        home.join("Movies")
    } else if home.join("Videos").is_dir() {
        home.join("Videos")
    } else {
        home.join("Downloads")
    };
    let dir = base.join("Lumina Veyra");
    std::fs::create_dir_all(&dir).map_err(|_| "Không tạo được thư mục lưu video.".to_owned())?;
    Ok(dir)
}

fn safe_name(title: &str) -> String {
    let cleaned: String = title
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == ' ' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim().chars().take(60).collect::<String>();
    if trimmed.is_empty() {
        "video".to_owned()
    } else {
        trimmed
    }
}

fn size_for(ratio: &str) -> Result<(u32, u32), String> {
    const SIZES: &[(&str, (u32, u32))] = &[
        ("9:16", (720, 1280)),
        ("4:5", (720, 900)),
        ("16:9", (1280, 720)),
        ("4:3", (960, 720)),
        ("1:1", (720, 720)),
    ];
    SIZES
        .iter()
        .find_map(|(key, size)| (*key == ratio).then_some(*size))
        .ok_or_else(|| "Khung hình không hợp lệ.".to_owned())
}

fn run_ffmpeg(ffmpeg: &Path, args: &[String]) -> Result<(), String> {
    let mut child = Command::new(ffmpeg)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Không chạy được ffmpeg.".to_owned())?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                return if status.success() {
                    Ok(())
                } else {
                    Err("ffmpeg xử lý thất bại.".to_owned())
                }
            }
            Ok(None) if started.elapsed() > STEP_TIMEOUT => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("ffmpeg chạy quá lâu nên đã dừng.".to_owned());
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(120)),
            Err(_) => return Err("Không theo dõi được ffmpeg.".to_owned()),
        }
    }
}

fn s(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// Đưa mỗi clip về cùng kích thước, 30 fps, H.264 + AAC (thêm âm thanh im lặng nếu clip không có tiếng).
fn normalize(ffmpeg: &Path, input: &Path, output: &Path, w: u32, h: u32) -> Result<(), String> {
    let filter = format!("scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,fps=30,setsar=1");
    let common = |extra: Vec<String>| -> Vec<String> {
        let mut args: Vec<String> = ["-y", "-hide_banner", "-loglevel", "error"]
            .iter()
            .map(|a| (*a).to_owned())
            .collect();
        args.extend(extra);
        args.extend(
            [
                "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac",
                "-ar", "44100", "-ac", "2",
            ]
            .iter()
            .map(|a| (*a).to_owned()),
        );
        args.push(s(output));
        args
    };
    let with_audio = common(vec![
        "-i".into(),
        s(input),
        "-vf".into(),
        filter.clone(),
        "-map".into(),
        "0:v:0".into(),
        "-map".into(),
        "0:a:0".into(),
    ]);
    if run_ffmpeg(ffmpeg, &with_audio).is_ok() {
        return Ok(());
    }
    let silent = common(vec![
        "-i".into(),
        s(input),
        "-f".into(),
        "lavfi".into(),
        "-i".into(),
        "anullsrc=r=44100:cl=stereo".into(),
        "-vf".into(),
        filter,
        "-map".into(),
        "0:v:0".into(),
        "-map".into(),
        "1:a:0".into(),
        "-shortest".into(),
    ]);
    run_ffmpeg(ffmpeg, &silent)
}

fn do_export(
    state: &Arc<Mutex<JobState>>,
    ffmpeg: PathBuf,
    work: PathBuf,
    clips: Vec<Vec<u8>>,
    w: u32,
    h: u32,
    title: String,
) -> Result<String, String> {
    let mut normalized = Vec::new();
    for (index, bytes) in clips.iter().enumerate() {
        let input = work.join(format!("in{index}.mp4"));
        let output = work.join(format!("n{index}.mp4"));
        std::fs::write(&input, bytes).map_err(|_| "Không ghi được tệp tạm.".to_owned())?;
        normalize(&ffmpeg, &input, &output, w, h)
            .map_err(|e| format!("Clip {} không xử lý được: {e}", index + 1))?;
        normalized.push(output);
        state.lock().unwrap().done = index + 1;
    }
    let list: String = normalized
        .iter()
        .map(|p| format!("file '{}'\n", p.file_name().unwrap().to_string_lossy()))
        .collect();
    let list_path = work.join("list.txt");
    std::fs::write(&list_path, list).map_err(|_| "Không ghi được danh sách ghép.".to_owned())?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let out = output_dir()?.join(format!("{}-{stamp}.mp4", safe_name(&title)));
    let args: Vec<String> = [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
    ]
    .iter()
    .map(|a| (*a).to_owned())
    .chain([
        s(&list_path),
        "-c".into(),
        "copy".into(),
        "-movflags".into(),
        "+faststart".into(),
        s(&out),
    ])
    .collect();
    run_ffmpeg(&ffmpeg, &args)?;
    Ok(s(&out))
}

pub(super) fn video_export_available() -> bool {
    find_ffmpeg().is_some()
}

pub(super) fn video_export_start(
    request_id: String,
    title: String,
    aspect_ratio: String,
    clips: Vec<ClipIn>,
) -> Result<(), String> {
    if !valid_request_id(&request_id) {
        return Err("Mã yêu cầu không hợp lệ.".to_owned());
    }
    if clips.is_empty() || clips.len() > MAX_CLIPS {
        return Err("Số clip để ghép phải từ 1 đến 40.".to_owned());
    }
    let (w, h) = size_for(&aspect_ratio)?;
    let ffmpeg = find_ffmpeg().ok_or_else(|| {
        "Chưa tìm thấy ffmpeg trên máy. Cài ffmpeg (ví dụ `brew install ffmpeg`) rồi thử lại."
            .to_owned()
    })?;
    let mut decoded = Vec::with_capacity(clips.len());
    let mut total = 0usize;
    for clip in &clips {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(clip.data.as_bytes())
            .map_err(|_| "Dữ liệu clip không hợp lệ.".to_owned())?;
        total += bytes.len();
        if bytes.is_empty() || bytes.len() > MAX_CLIP_BYTES || total > MAX_TOTAL_BYTES {
            return Err("Clip quá lớn để ghép.".to_owned());
        }
        decoded.push(bytes);
    }
    let state = Arc::new(Mutex::new(JobState {
        status: "running",
        error: None,
        done: 0,
        total: decoded.len(),
        path: None,
    }));
    {
        let mut map = jobs().lock().unwrap();
        map.retain(|_, job| job.lock().unwrap().status == "running");
        if map.contains_key(&request_id) {
            return Err("Mã yêu cầu đã tồn tại.".to_owned());
        }
        map.insert(request_id.clone(), Arc::clone(&state));
    }
    let work = std::env::temp_dir().join(format!("lumina-veyra-export-{request_id}"));
    std::fs::create_dir_all(&work).map_err(|_| "Không tạo được thư mục tạm.".to_owned())?;
    std::thread::spawn(move || {
        let result = do_export(&state, ffmpeg, work.clone(), decoded, w, h, title);
        let _ = std::fs::remove_dir_all(&work);
        let mut st = state.lock().unwrap();
        match result {
            Ok(path) => {
                st.status = "done";
                st.path = Some(path);
            }
            Err(message) => {
                st.status = "error";
                st.error = Some(message);
            }
        }
    });
    Ok(())
}

pub(super) fn video_export_poll(request_id: String) -> Result<ExportPoll, String> {
    let state = jobs()
        .lock()
        .unwrap()
        .get(&request_id)
        .cloned()
        .ok_or_else(|| "Không tìm thấy yêu cầu xuất.".to_owned())?;
    let st = state.lock().unwrap();
    Ok(ExportPoll {
        status: st.status,
        error: st.error.clone(),
        done: st.done,
        total: st.total,
        path: st.path.clone(),
    })
}

/// Mở thư mục chứa tệp đã xuất; chỉ nhận tệp .mp4 nằm trong thư mục lưu của ứng dụng.
pub(super) fn reveal_export(path: String) -> Result<(), String> {
    let dir = output_dir()?;
    let target = PathBuf::from(&path);
    let canonical = target
        .canonicalize()
        .map_err(|_| "Không tìm thấy tệp.".to_owned())?;
    let dir = dir
        .canonicalize()
        .map_err(|_| "Không tìm thấy thư mục lưu.".to_owned())?;
    if !canonical.starts_with(&dir) || canonical.extension().and_then(|e| e.to_str()) != Some("mp4")
    {
        return Err("Đường dẫn không hợp lệ.".to_owned());
    }
    let status = if cfg!(target_os = "macos") {
        Command::new("open").arg("-R").arg(&canonical).status()
    } else if cfg!(windows) {
        Command::new("explorer")
            .arg(format!("/select,{}", canonical.display()))
            .status()
    } else {
        Command::new("xdg-open")
            .arg(canonical.parent().unwrap_or(&dir))
            .status()
    };
    status
        .map(|_| ())
        .map_err(|_| "Không mở được thư mục.".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_sizes_are_safe() {
        assert_eq!(safe_name("a/b:c"), "a_b_c");
        assert_eq!(safe_name("   "), "video");
        assert_eq!(size_for("9:16"), Ok((720, 1280)));
        assert!(size_for("5:4").is_err());
    }

    #[test]
    fn rejects_bad_requests() {
        assert!(video_export_start("../x".into(), "t".into(), "9:16".into(), vec![]).is_err());
        assert!(video_export_start("ok".into(), "t".into(), "9:16".into(), vec![]).is_err());
    }
}
