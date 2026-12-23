// Remote pages have no IPC permissions. Each service/account pair gets a distinct cookie store.
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

fn target(service: &str, id: &str) -> Result<(&'static str, [u8; 16]), String> {
    let url = match service {
        "outlook" => "https://outlook.live.com/mail/",
        "instagram" => "https://www.instagram.com/direct/inbox/",
        "whatsapp" => "https://web.whatsapp.com/",
        "facebook" => "https://www.facebook.com/",
        "facebook_groups" => "https://www.facebook.com/groups/",
        "messenger" => "https://www.facebook.com/messages/",
        "google" => "https://gemini.google.com/",
        "anthropic" => "https://claude.ai/",
        "openai" => "https://chatgpt.com/",
        _ => return Err("Dịch vụ không được hỗ trợ.".into()),
    };
    if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Mã hồ sơ không hợp lệ.".into());
    }
    let hash = Sha256::digest(format!("veyra:{service}:{id}"));
    let mut profile = [0; 16];
    profile.copy_from_slice(&hash[..16]);
    Ok((url, profile))
}

#[tauri::command]
pub async fn open_service_profile(app: AppHandle, service: String, id: String, playwright: Option<bool>) -> Result<(), String> {
    let (url, profile) = target(&service, &id)?;
    if service == "messenger" && playwright == Some(true) {
        return run_profile(&app, &id, false).await;
    }
    let label = format!("account-{service}-{id}");
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.show();
        let _ = window.unminimize();
        return window.set_focus().map_err(|_| "Không mở được cửa sổ tài khoản.".into());
    }
    let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(url.parse().map_err(|_| "Địa chỉ không hợp lệ.")?))
        .title(format!("Veyra · {service}")).inner_size(1120., 800.);
    #[cfg(target_os = "macos")]
    if !std::process::Command::new("/usr/bin/sw_vers").arg("-productVersion").output().ok()
        .and_then(|o| String::from_utf8(o.stdout).ok()).and_then(|s| s.split('.').next()?.parse::<u32>().ok()).is_some_and(|v| v >= 14) {
        return Err("Cần macOS 14 trở lên để mở hồ sơ riêng.".into());
    }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let builder = builder.profile_identifier(profile);
    #[cfg(target_os = "linux")]
    let builder = builder.data_directory(app.path().app_local_data_dir().map_err(|_| "Không mở được thư mục hồ sơ.")?.join(&label));
    builder.build().map(|_| ()).map_err(|_| "Không mở được cửa sổ đăng nhập.".into())
}

#[test]
fn accounts_are_isolated_and_urls_fixed() {
    let id = "a".repeat(32);
    let profile = target("facebook", &id).unwrap().1;
    assert_ne!(profile, target("facebook", &"b".repeat(32)).unwrap().1);
    assert_ne!(profile, target("instagram", &id).unwrap().1);
    assert!(target("https://example.com", &id).is_err());
    assert!(target("facebook", "../").is_err());
}

pub async fn logout_messenger_profile(app: &AppHandle, id: &str) -> Result<(), String> {
    let (_, profile) = target("messenger", id)?;
    if profile_dir(app, id)?.exists() {
        return run_profile(app, id, true).await;
    }
    let label = format!("account-messenger-{id}");
    if let Some(window) = app.get_webview_window(&label) {
        window.destroy().map_err(|_| "Không đóng được hồ sơ Messenger.")?;
    }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    return app.remove_profile(profile).await.map_err(|_| "Không xóa được phiên Messenger riêng.".into());
    #[cfg(target_os = "linux")]
    {
        let _ = profile;
        let path = app.path().app_local_data_dir().map_err(|_| "Không tìm được thư mục hồ sơ.")?.join(label);
        if path.exists() { std::fs::remove_dir_all(path).map_err(|_| "Không xóa được phiên Messenger riêng.")?; }
        Ok(())
    }
}

use std::{collections::HashMap, io::{BufRead, BufReader, Write}, path::PathBuf, process::{Child, Command, Stdio}, sync::{Mutex, OnceLock}};

fn profile_dir(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    target("messenger", id)?;
    Ok(app.path().app_local_data_dir().map_err(|_| "Không tìm được thư mục hồ sơ.")?.join("messenger-chrome").join(id))
}

async fn run_profile(app: &AppHandle, id: &str, logout: bool) -> Result<(), String> {
    static BROWSERS: OnceLock<Mutex<HashMap<PathBuf, Child>>> = OnceLock::new();
    let path = profile_dir(app, id)?;
    let root = if cfg!(debug_assertions) { PathBuf::from(env!("CARGO_MANIFEST_DIR")) }
        else { app.path().resource_dir().map_err(|_| "Không tìm thấy Playwright.")? };
    tauri::async_runtime::spawn_blocking(move || {
        let mut browsers = BROWSERS.get_or_init(Default::default).lock().map_err(|_| "Không quản lý được Chrome.")?;
        browsers.retain(|_, child| !matches!(child.try_wait(), Ok(Some(_))));
        if let Some(child) = browsers.get_mut(&path) {
            let input = child.stdin.as_mut().ok_or("Mất kết nối Chrome.")?;
            if !logout {
                return input.write_all(b"focus\n").map_err(|_| "Không mở lại được Chrome.".to_string());
            }
            input.write_all(b"close\n").map_err(|_| "Không đóng được Chrome.")?;
            child.wait().map_err(|_| "Không đóng được Chrome.")?;
            browsers.remove(&path);
        }
        if logout {
            return std::fs::remove_dir_all(&path).map_err(|_| "Không xóa được phiên Chrome.".to_string());
        }
        let mut child = Command::new(crate::zalo::find_node()).arg(root.join("messenger-profile.cjs")).arg(&path)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()
            .map_err(|_| "Không mở được Playwright. Cần Node.js trên máy.")?;
        let mut line = String::new();
        let mut output = BufReader::new(child.stdout.take().ok_or("Không kết nối được Playwright.")?);
        if output.read_line(&mut line).is_err() || line.trim() != "ready" {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Không mở được Messenger. Kiểm tra kết nối mạng và Chrome hoặc Chromium.".into());
        }
        browsers.insert(path, child);
        Ok(())
    }).await.map_err(|_| "Không thể chạy Playwright.")?
}
