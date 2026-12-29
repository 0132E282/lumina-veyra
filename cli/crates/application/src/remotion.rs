//! Tạo video một cảnh bằng agent CLI (Claude Code hoặc Codex) + Remotion, không cần key API video.
//!
//! Ranh giới an toàn:
//! - Agent chỉ viết MỘT file `Scene.tsx` trong thư mục riêng của yêu cầu (Claude: chỉ Read/Write/Edit; Codex: sandbox workspace-write) và không chạy lệnh. App tự cài đặt và render với tham số cố định, không qua shell.
//! - Kích thước, fps, thời lượng do app ghi vào cấu hình; agent không đổi được.
//! - Prompt đi qua stdin, mỗi bước có hạn thời gian, mỗi lúc chỉ render một cảnh (khóa chung).
//! - Mã cảnh chạy trong trình duyệt headless của Remotion (không phải Node), rồi xuất MP4 vào timeline.

use base64::Engine;
use lumina_protocol::response_error;
use lumina_protocol::response_ok;
use lumina_protocol::response_serialized;
use lumina_protocol::EmptyInput;
use lumina_protocol::Request;
use lumina_protocol::Response;
use lumina_providers::cli::is_executable;
use lumina_providers::cli::search_dirs;
use serde::Deserialize;
use serde::Serialize;
use serde_json::json;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

const MAX_DESCRIPTION_CHARS: usize = 4000;
const MAX_REFERENCE_BYTES: usize = 6 * 1024 * 1024;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceImage {
    mime_type: String,
    data: String,
}

const MAX_SCENE_BYTES: u64 = 200 * 1024;
const MAX_VIDEO_BYTES: u64 = 80 * 1024 * 1024; // khớp giới hạn tải video lên của editor
const SETUP_TIMEOUT: Duration = Duration::from_secs(15 * 60);
const AGENT_TIMEOUT: Duration = Duration::from_secs(10 * 60);
const RENDER_TIMEOUT: Duration = Duration::from_secs(15 * 60);
const FPS: u32 = 30;
const MAX_JOBS: usize = 32;

#[derive(Default)]
struct State {
    status: &'static str, // running | done | error
    phase: &'static str,  // setup | agent | render | finished
    error: Option<String>,
    data: Option<String>,
}

struct Job {
    state: Mutex<State>,
    started: Instant,
}

fn jobs() -> &'static Mutex<HashMap<String, Arc<Job>>> {
    static JOBS: OnceLock<Mutex<HashMap<String, Arc<Job>>>> = OnceLock::new();
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Chỉ một cảnh được dựng mỗi lúc: cả hai dùng chung một thư mục Remotion.
fn studio_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn valid_request_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn find_tool(name: &str) -> Option<PathBuf> {
    let candidates: Vec<String> = if cfg!(windows) {
        vec![format!("{name}.exe"), format!("{name}.cmd")]
    } else {
        vec![name.to_owned()]
    };
    search_dirs()
        .into_iter()
        .flat_map(|dir| candidates.iter().map(move |candidate| dir.join(candidate)))
        .find(|path| is_executable(path))
}

fn tool_path(binary: &Path) -> Option<std::ffi::OsString> {
    let mut dirs: Vec<PathBuf> = binary
        .parent()
        .map(|parent| vec![parent.to_path_buf()])
        .unwrap_or_default();
    dirs.extend(search_dirs());
    std::env::join_paths(dirs).ok()
}

// ---------- template ----------

const PACKAGE_JSON: &str = r#"{
  "name": "lumina-remotion-studio",
  "private": true,
  "version": "1.0.0",
  "dependencies": {
    "@react-three/fiber": "^9.0.0",
    "@remotion/cli": "^4.0.0",
    "@remotion/three": "^4.0.0",
    "react": "^19.0.0",
    "react-dom": "^19.0.0",
    "remotion": "^4.0.0",
    "three": "^0.170.0"
  },
  "devDependencies": {
    "@types/react": "^19.0.0",
    "@types/three": "^0.170.0",
    "typescript": "^5.0.0"
  }
}
"#;
const TSCONFIG: &str = r#"{ "compilerOptions": { "target": "ES2020", "module": "ESNext", "moduleResolution": "bundler", "jsx": "react-jsx", "strict": true, "skipLibCheck": true, "resolveJsonModule": true, "noEmit": true } }
"#;
const INDEX_TS: &str = "import { registerRoot } from 'remotion';\nimport { Root } from './Root';\n\nregisterRoot(Root);\n";
const ROOT_TSX: &str = r#"import { Composition } from 'remotion';
import { Scene } from './Scene';
import config from './config.json';

export const Root = () => <Composition id="Scene" component={Scene} width={config.width} height={config.height} fps={config.fps} durationInFrames={config.durationInFrames} />;
"#;
const PLACEHOLDER_SCENE: &str = "import { AbsoluteFill } from 'remotion';\n\nexport const Scene = () => <AbsoluteFill style={{ backgroundColor: '#111' }} />;\n";

fn write_if_missing(path: &Path, content: &str) -> Result<(), String> {
    if path.exists() {
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|_| "Không tạo được thư mục Remotion.".to_owned())?;
    }
    std::fs::write(path, content).map_err(|_| "Không ghi được tệp mẫu Remotion.".to_owned())
}

fn ensure_template(studio: &Path) -> Result<(), String> {
    // Mẫu cũ chưa có Three.js: ghi đè package.json (tệp do app tạo) để cảnh 3D chạy được.
    let package = studio.join("package.json");
    if std::fs::read_to_string(&package)
        .map(|text| !text.contains("@remotion/three"))
        .unwrap_or(false)
    {
        std::fs::write(&package, PACKAGE_JSON)
            .map_err(|_| "Không cập nhật được package.json của Remotion.".to_owned())?;
    }
    write_if_missing(&package, PACKAGE_JSON)?;
    write_if_missing(&studio.join("tsconfig.json"), TSCONFIG)?;
    write_if_missing(&studio.join("src/index.ts"), INDEX_TS)?;
    write_if_missing(&studio.join("src/Root.tsx"), ROOT_TSX)?;
    write_if_missing(&studio.join("src/Scene.tsx"), PLACEHOLDER_SCENE)?;
    // Bộ dựng 3D dùng chung do app quản lý: luôn cập nhật theo phiên bản app.
    let kit = studio.join("src/kit.tsx");
    if std::fs::read_to_string(&kit)
        .map(|text| text != KIT_SOURCE)
        .unwrap_or(true)
    {
        std::fs::write(&kit, KIT_SOURCE).map_err(|_| "Không ghi được bộ dựng 3D.".to_owned())?;
    }
    write_if_missing(
        &studio.join("src/config.json"),
        "{ \"width\": 1080, \"height\": 1920, \"fps\": 30, \"durationInFrames\": 150 }\n",
    )
}

// ---------- processes ----------

/// Chạy một lệnh với hạn thời gian; trả về stderr rút gọn khi lỗi.
fn run_limited(
    mut command: Command,
    stdin_text: Option<&str>,
    timeout: Duration,
    label: &str,
) -> Result<String, String> {
    command
        .env_remove("EVERAI_API_KEY")
        .stdin(if stdin_text.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|_| format!("Không chạy được {label}. Kiểm tra lại bản cài đặt."))?;
    if let (Some(text), Some(mut stdin)) = (stdin_text, child.stdin.take()) {
        let text = text.to_owned();
        thread::spawn(move || {
            let _ = stdin.write_all(text.as_bytes());
        });
    }
    let collect = |stream: Option<Box<dyn Read + Send>>| {
        thread::spawn(move || {
            let mut out = Vec::new();
            if let Some(mut stream) = stream {
                let _ = stream.by_ref().take(256 * 1024).read_to_end(&mut out);
                let mut sink = [0u8; 4096];
                while stream.read(&mut sink).map(|n| n > 0).unwrap_or(false) {}
            }
            String::from_utf8_lossy(&out).into_owned()
        })
    };
    let out_thread = collect(
        child
            .stdout
            .take()
            .map(|s| Box::new(s) as Box<dyn Read + Send>),
    );
    let err_thread = collect(
        child
            .stderr
            .take()
            .map(|s| Box::new(s) as Box<dyn Read + Send>),
    );
    let success = wait_for_command(&mut child, timeout, label)?;
    let out = out_thread.join().unwrap_or_default();
    let err = err_thread.join().unwrap_or_default();
    if success {
        return Ok(out);
    }
    let tail: String = lumina_common::boundaries::redact(err.trim())
        .chars()
        .rev()
        .take(400)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    Err(format!("{label} không thành công. {tail}")
        .trim()
        .to_owned())
}

fn wait_for_command(
    child: &mut std::process::Child,
    timeout: Duration,
    label: &str,
) -> Result<bool, String> {
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Ok(status.success()),
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(200)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("{label} chạy quá thời gian cho phép."));
            }
            Err(_) => return Err(format!("{label} bị gián đoạn.")),
        }
    }
}

fn node_command(npx: &Path, studio: &Path, args: &[&str]) -> Command {
    let mut command = Command::new(npx);
    command.args(args).current_dir(studio);
    if let Some(path) = tool_path(npx) {
        command.env("PATH", path);
    }
    command
}

fn ensure_dependencies(studio: &Path) -> Result<(), String> {
    let npm = find_tool("npm").ok_or("Chưa cài Node.js/npm. Hãy cài Node.js để dùng Remotion.")?;
    if !studio.join("node_modules/remotion").exists()
        || !studio.join("node_modules/@remotion/three").exists()
    {
        run_limited(
            node_command(&npm, studio, &["install", "--no-audit", "--no-fund"]),
            None,
            SETUP_TIMEOUT,
            "Cài Remotion (npm install)",
        )?;
    }
    // Tải trình duyệt headless của Remotion một lần; các lần sau chạy ngay.
    let npx = find_tool("npx").ok_or("Chưa cài Node.js/npx. Hãy cài Node.js để dùng Remotion.")?;
    run_limited(
        node_command(&npx, studio, &["remotion", "browser", "ensure"]),
        None,
        SETUP_TIMEOUT,
        "Chuẩn bị trình duyệt Remotion",
    )?;
    Ok(())
}

fn agent_command(provider: &str, job_dir: &Path, images: &[PathBuf]) -> Result<Command, String> {
    if !matches!(provider, "claude" | "codex") {
        return Err("Agent tạo video chưa được hỗ trợ.".to_owned());
    }
    let binary = find_tool(provider).ok_or_else(|| format!("Chưa cài {provider} trên máy này."))?;
    let mut command = Command::new(&binary);
    match provider {
        "claude" => {
            command
                .args([
                    "-p",
                    "--setting-sources",
                    "project",
                    "--tools",
                    "Read,Write,Edit",
                    "--permission-mode",
                    "acceptEdits",
                    "--no-session-persistence",
                    "--output-format",
                    "json",
                ])
                .env("CLAUDE_CODE_DISABLE_CLAUDE_MDS", "1");
        }
        _ => {
            command
                .args([
                    "exec",
                    "--sandbox",
                    "workspace-write",
                    "--skip-git-repo-check",
                    "--ephemeral",
                    "--color",
                    "never",
                    "-c",
                    "project_doc_max_bytes=0",
                    "-C",
                ])
                .arg(job_dir);
            for image in images {
                command.arg("-i").arg(image);
            }
            command.arg("-");
        }
    }
    command.current_dir(job_dir);
    if let Some(path) = tool_path(&binary) {
        command.env("PATH", path);
    }
    Ok(command)
}

const SCENE_PROMPT: &str = include_str!("../../../remotion-template/scene-prompt.txt");
const KIT_SOURCE: &str = include_str!("../../../remotion-template/kit.tsx");

fn scene_prompt(
    description: &str,
    width: u32,
    height: u32,
    frames: u32,
    references: &[String],
    style: &str,
    font: &str,
) -> String {
    let font_note = if font.is_empty() {
        "Chọn một phông chữ hệ thống có dấu tiếng Việt hợp với phong cách (ví dụ Arial Rounded MT Bold, Avenir Next, Georgia, Courier New).".to_owned()
    } else {
        format!("Dùng đúng phông chữ \"{font}\" (font-family: \"{font}\", sans-serif) cho MỌI chữ trong cảnh; không tải phông ngoài.")
    };
    let style_note = if style.is_empty() {
        "Hoạt hình 3D mềm mại (dùng bộ kit.tsx).".to_owned()
    } else {
        style.to_owned()
    };
    let reference_note = if references.is_empty() {
        String::new()
    } else {
        format!("ẢNH THAM CHIẾU do người dùng cung cấp nằm trong thư mục hiện tại: {}. Hãy mở từng ảnh (công cụ Read) rồi dựng nhân vật/bối cảnh giống ảnh về hình dáng, màu sắc, trang phục và phong cách; mô tả bên dưới bổ sung chi tiết.\n\n", references.join(", "))
    };
    SCENE_PROMPT
        .replace("{WIDTH}", &width.to_string())
        .replace("{HEIGHT}", &height.to_string())
        .replace("{FPS}", &FPS.to_string())
        .replace("{FRAMES}", &frames.to_string())
        .replace("{SECONDS}", &format!("{:.1}", frames as f64 / FPS as f64))
        .replace("{STYLE}", &style_note)
        .replace("{FONT}", &font_note)
        .replace("{REFERENCES}", &reference_note)
        .replace("{DESCRIPTION}", description)
}

fn dimensions(aspect_ratio: &str) -> Result<(u32, u32), String> {
    const SIZES: &[(&str, (u32, u32))] = &[
        ("9:16", (1080, 1920)),
        ("4:5", (1080, 1350)),
        ("16:9", (1920, 1080)),
        ("4:3", (1440, 1080)),
        ("1:1", (1080, 1080)),
    ];
    SIZES
        .iter()
        .find_map(|(ratio, size)| (*ratio == aspect_ratio).then_some(*size))
        .ok_or_else(|| "Tỷ lệ khung hình không được hỗ trợ.".to_owned())
}

fn set_phase(job: &Job, phase: &'static str) {
    job.state.lock().unwrap().phase = phase;
}

fn write_reference_images(
    job_dir: &Path,
    references: &[ReferenceImage],
) -> Result<Vec<PathBuf>, String> {
    let mut reference_files = Vec::new();
    for (index, reference) in references.iter().enumerate() {
        let extension = match reference.mime_type.as_str() {
            "image/png" => "png",
            "image/jpeg" => "jpg",
            "image/webp" => "webp",
            _ => continue,
        };
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(&reference.data)
            .map_err(|_| "Ảnh tham chiếu không hợp lệ.".to_owned())?;
        if bytes.is_empty() || bytes.len() > MAX_REFERENCE_BYTES {
            return Err("Ảnh tham chiếu rỗng hoặc lớn hơn 6MB.".to_owned());
        }
        let path = job_dir.join(format!("ref-{}.{extension}", index + 1));
        std::fs::write(&path, bytes).map_err(|_| "Không ghi được ảnh tham chiếu.".to_owned())?;
        reference_files.push(path);
    }
    Ok(reference_files)
}

fn run(
    app_dir: PathBuf,
    job: Arc<Job>,
    request_id: String,
    provider: String,
    description: String,
    width: u32,
    height: u32,
    frames: u32,
    references: Vec<ReferenceImage>,
    style: String,
    font: String,
    narration: String,
    voice: String,
) -> Result<String, String> {
    let _guard = studio_lock()
        .lock()
        .map_err(|_| "Bộ dựng video đang bận.".to_owned())?;
    let studio = app_dir.join("remotion-studio");
    set_phase(&job, "setup");
    ensure_template(&studio)?;
    ensure_dependencies(&studio)?;

    set_phase(&job, "agent");
    let job_dir = studio.join("jobs").join(&request_id);
    std::fs::create_dir_all(&job_dir).map_err(|_| "Không tạo được thư mục làm việc.".to_owned())?;
    let _ = std::fs::remove_file(job_dir.join("Scene.tsx"));
    // Agent đọc kit.tsx để biết các thành phần có sẵn (chỉ đọc; bản dùng khi render nằm trong src/).
    std::fs::write(job_dir.join("kit.tsx"), KIT_SOURCE)
        .map_err(|_| "Không ghi được bộ dựng 3D cho agent.".to_owned())?;
    let reference_files = write_reference_images(&job_dir, &references)?;
    let reference_names: Vec<String> = reference_files
        .iter()
        .filter_map(|path| {
            path.file_name()
                .map(|name| name.to_string_lossy().into_owned())
        })
        .collect();
    let agent_output = run_limited(
        agent_command(&provider, &job_dir, &reference_files)?,
        Some(&scene_prompt(
            &description,
            width,
            height,
            frames,
            &reference_names,
            &style,
            &font,
        )),
        AGENT_TIMEOUT,
        if provider == "claude" {
            "Claude"
        } else {
            "Codex"
        },
    )?;
    let scene = job_dir.join("Scene.tsx");
    let meta = std::fs::metadata(&scene).map_err(|_| {
        let reason: String = lumina_common::boundaries::redact(agent_output.trim())
            .chars()
            .take(300)
            .collect();
        format!("Agent chưa viết tệp Scene.tsx. Hãy thử lại. {reason}")
            .trim()
            .to_owned()
    })?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_SCENE_BYTES {
        return Err("Tệp Scene.tsx của agent không hợp lệ.".to_owned());
    }
    let code = std::fs::read(&scene).map_err(|_| "Không đọc được Scene.tsx.".to_owned())?;
    std::fs::write(studio.join("src/Scene.tsx"), &code)
        .map_err(|_| "Không ghi được cảnh vào dự án Remotion.".to_owned())?;
    std::fs::write(studio.join("src/config.json"), format!("{{ \"width\": {width}, \"height\": {height}, \"fps\": {FPS}, \"durationInFrames\": {frames} }}\n")).map_err(|_| "Không ghi được cấu hình cảnh.".to_owned())?;

    set_phase(&job, "render");
    render_scene(&studio, &job_dir, &request_id, &narration, &voice)
}

fn render_scene(
    studio: &Path,
    job_dir: &Path,
    request_id: &str,
    narration: &str,
    voice: &str,
) -> Result<String, String> {
    let out_dir = studio.join("out");
    std::fs::create_dir_all(&out_dir).map_err(|_| "Không tạo được thư mục xuất.".to_owned())?;
    let output = out_dir.join(format!("{request_id}.mp4"));
    let npx = find_tool("npx").ok_or("Chưa cài Node.js/npx.")?;
    let output_arg = output.to_string_lossy().into_owned();
    run_limited(
        node_command(
            &npx,
            studio,
            &[
                "remotion",
                "render",
                "src/index.ts",
                "Scene",
                &output_arg,
                "--log=error",
                "--concurrency=2",
                "--gl=angle",
            ],
        ),
        None,
        RENDER_TIMEOUT,
        "Render Remotion",
    )?;
    let size = std::fs::metadata(&output)
        .map(|meta| meta.len())
        .map_err(|_| "Remotion không tạo ra tệp video.".to_owned())?;
    if size == 0 || size > MAX_VIDEO_BYTES {
        let _ = std::fs::remove_file(&output);
        return Err("Video render ra quá lớn hoặc rỗng (giới hạn 80MB).".to_owned());
    }
    // Lồng tiếng: đọc lời dẫn bằng giọng hệ thống rồi ghép vào video; lỗi thì giữ video không tiếng.
    let voiced = if narration.is_empty() || voice.is_empty() {
        None
    } else {
        add_voice(job_dir, &out_dir, &output, request_id, narration, voice)
    };
    let final_path = voiced.as_ref().unwrap_or(&output);
    let bytes =
        std::fs::read(final_path).map_err(|_| "Không đọc được video đã render.".to_owned())?;
    let _ = std::fs::remove_file(&output);
    if let Some(path) = voiced {
        let _ = std::fs::remove_file(path);
    }
    let _ = std::fs::remove_dir_all(job_dir);
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// Đọc `text` bằng `say` (macOS) rồi ghép tiếng vào video bằng ffmpeg; trả về tệp mới hoặc None nếu thiếu công cụ/lỗi.
fn add_voice(
    job_dir: &Path,
    out_dir: &Path,
    video: &Path,
    request_id: &str,
    text: &str,
    voice: &str,
) -> Option<PathBuf> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let ffmpeg = crate::media::find_ffmpeg()?;
    let speech = job_dir.join("voice.aiff");
    let mut say = Command::new("say");
    say.args(["-v", voice, "-o"])
        .arg(&speech)
        .arg("--")
        .arg(text);
    run_limited(say, None, Duration::from_secs(60), "Đọc lời dẫn").ok()?;
    let target = out_dir.join(format!("{request_id}-voice.mp4"));
    let mut mux = Command::new(ffmpeg);
    mux.args(["-y", "-i"])
        .arg(video)
        .arg("-i")
        .arg(&speech)
        .args([
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-af",
            "apad",
            "-shortest",
        ])
        .arg(&target);
    run_limited(mux, None, Duration::from_secs(120), "Ghép tiếng").ok()?;
    std::fs::metadata(&target)
        .ok()
        .filter(|meta| meta.len() > 0)
        .map(|_| target)
}

// ---------- commands ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Providers {
    claude: bool,
    codex: bool,
    node: bool,
}

/// Máy có Claude/Codex và Node.js chưa (chỉ kiểm tra tệp cài đặt, không chạy thử).
pub fn remotion_gen_providers() -> Providers {
    Providers {
        claude: find_tool("claude").is_some(),
        codex: find_tool("codex").is_some(),
        node: find_tool("npm").is_some() && find_tool("npx").is_some(),
    }
}

fn scene_options(
    narration: Option<String>,
    voice: Option<String>,
    font: Option<String>,
    style: Option<String>,
) -> Result<(String, String, String, String), String> {
    let narration: String = narration
        .unwrap_or_default()
        .chars()
        .filter(|c| !c.is_control() || *c == '\n')
        .take(700)
        .collect::<String>()
        .trim()
        .to_owned();
    let voice = voice.unwrap_or_default().trim().to_owned();
    if voice.len() > 30 || !voice.chars().all(|c| c.is_ascii_alphanumeric() || c == ' ') {
        return Err("Giọng đọc không hợp lệ.".to_owned());
    }
    let font = font.unwrap_or_default().trim().to_owned();
    if font.len() > 60
        || !font
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == ' ' || c == '-')
    {
        return Err("Phông chữ không hợp lệ.".to_owned());
    }
    let style = style.unwrap_or_default().trim().to_owned();
    if style.chars().count() > 1500 {
        return Err("Chỉ dẫn phong cách quá dài.".to_owned());
    }
    Ok((narration, voice, font, style))
}

fn register_render_job(request_id: &str) -> Result<Arc<Job>, String> {
    let job = Arc::new(Job {
        state: Mutex::new(State {
            status: "running",
            phase: "setup",
            ..State::default()
        }),
        started: Instant::now(),
    });
    {
        let mut map = jobs().lock().unwrap();
        if map.len() >= MAX_JOBS {
            map.retain(|_, job| job.state.lock().unwrap().status == "running");
        }
        if map.len() >= MAX_JOBS {
            return Err("Đang có quá nhiều yêu cầu tạo chạy cùng lúc.".to_owned());
        }
        if map.contains_key(request_id) {
            return Err("Mã yêu cầu đã tồn tại.".to_owned());
        }
        map.insert(request_id.to_owned(), Arc::clone(&job));
    }
    Ok(job)
}

pub fn remotion_gen_start(
    request_id: String,
    provider: String,
    description: String,
    aspect_ratio: String,
    duration_seconds: u32,
    references: Option<Vec<ReferenceImage>>,
    style: Option<String>,
    font: Option<String>,
    narration: Option<String>,
    voice: Option<String>,
) -> Result<(), String> {
    let (narration, voice, font, style) = scene_options(narration, voice, font, style)?;
    let references = references.unwrap_or_default();
    if references.len() > 3 {
        return Err("Chỉ nhận tối đa 3 ảnh tham chiếu.".to_owned());
    }
    if !valid_request_id(&request_id) {
        return Err("Mã yêu cầu không hợp lệ.".to_owned());
    }
    let description = description.trim().to_owned();
    if description.is_empty() || description.chars().count() > MAX_DESCRIPTION_CHARS {
        return Err("Mô tả cảnh phải có từ 1 đến 4.000 ký tự.".to_owned());
    }
    let (width, height) = dimensions(&aspect_ratio)?;
    let frames = duration_seconds.clamp(2, 30) * FPS;
    if !matches!(provider.as_str(), "claude" | "codex") {
        return Err("Agent tạo video chưa được hỗ trợ.".to_owned());
    }
    let app_dir = dirs::data_dir()
        .ok_or_else(|| "Không tìm thấy thư mục dữ liệu ứng dụng.".to_owned())?
        .join("app.luminaveyra.desktop");

    let job = register_render_job(&request_id)?;
    thread::spawn(move || {
        let outcome = run(
            app_dir,
            Arc::clone(&job),
            request_id,
            provider,
            description,
            width,
            height,
            frames,
            references,
            style,
            font,
            narration,
            voice,
        );
        let mut state = job.state.lock().unwrap();
        state.phase = "finished";
        match outcome {
            Ok(data) => {
                state.status = "done";
                state.data = Some(data);
            }
            Err(message) => {
                state.status = "error";
                state.error = Some(message);
            }
        }
    });
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Poll {
    status: &'static str,
    phase: &'static str,
    error: Option<String>,
    mime_type: &'static str,
    data: Option<String>,
    elapsed_ms: u64,
}

pub fn remotion_gen_poll(request_id: String) -> Result<Poll, String> {
    let job = jobs()
        .lock()
        .unwrap()
        .get(&request_id)
        .cloned()
        .ok_or_else(|| "Không tìm thấy yêu cầu tạo.".to_owned())?;
    let state = job.state.lock().unwrap();
    Ok(Poll {
        status: state.status,
        phase: state.phase,
        error: state.error.clone(),
        mime_type: "video/mp4",
        data: state.data.clone(),
        elapsed_ms: job.started.elapsed().as_millis() as u64,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RemotionStartInput {
    request_id: String,
    provider: String,
    description: String,
    aspect_ratio: String,
    duration_seconds: u32,
    references: Option<Vec<ReferenceImage>>,
    style: Option<String>,
    font: Option<String>,
    narration: Option<String>,
    voice: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RemotionPollInput {
    request_id: String,
}

pub async fn handle_remotion_gen_providers(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    if serde_json::from_value::<EmptyInput>(input).is_err() {
        return response_error(
            request_id,
            "INVALID_INPUT",
            "Input remotion_gen_providers không hợp lệ.",
        );
    }
    response_serialized(request_id, remotion_gen_providers())
}

pub async fn handle_remotion_gen_start(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let input = match serde_json::from_value::<RemotionStartInput>(input) {
        Ok(input) => input,
        Err(_) => {
            return response_error(
                request_id,
                "INVALID_INPUT",
                "Yêu cầu tạo video Remotion không hợp lệ.",
            )
        }
    };
    match remotion_gen_start(
        input.request_id,
        input.provider,
        input.description,
        input.aspect_ratio,
        input.duration_seconds,
        input.references,
        input.style,
        input.font,
        input.narration,
        input.voice,
    ) {
        Ok(()) => response_ok(request_id, json!({})),
        Err(message) => response_error(request_id, "INVALID_INPUT", message),
    }
}

pub async fn handle_remotion_gen_poll(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let input = match serde_json::from_value::<RemotionPollInput>(input) {
        Ok(input) => input,
        Err(_) => {
            return response_error(
                request_id,
                "INVALID_INPUT",
                "Yêu cầu kiểm tra video Remotion không hợp lệ.",
            )
        }
    };
    match remotion_gen_poll(input.request_id) {
        Ok(poll) => response_serialized(request_id, poll),
        Err(message) => response_error(request_id, "INVALID_INPUT", message),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn size_and_duration_are_fixed_by_the_app() {
        assert_eq!(dimensions("9:16"), Ok((1080, 1920)));
        assert_eq!(dimensions("4:3"), Ok((1440, 1080)));
        assert!(dimensions("3:2").is_err());
        let prompt = scene_prompt("a", 1080, 1920, 150, &[], "", "");
        assert!(prompt.contains("1080x1920") && prompt.contains("150 khung hình"));
    }

    #[test]
    fn request_id_is_checked() {
        assert!(valid_request_id("abc-123"));
        assert!(!valid_request_id("../x"));
    }
}
