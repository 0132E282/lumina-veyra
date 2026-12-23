// Remote pages have no IPC permissions. Each service/account pair gets a distinct cookie store.
use sha2::{Digest, Sha256};
use std::sync::Arc;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

/// Web profiles of the account manager that run in the Lumina browser (sign-in only, no page script): channel and slot (the profile id) name their folder.
const WEB_CHANNEL: &str = "messenger-web";
const WEB_URL: &str = "https://www.facebook.com/messages/";
const WEB_HOSTS: &[&str] = &["facebook.com", "messenger.com"];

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

/// Separate cookie stores need macOS 14 (other systems always support them).
pub fn profiles_supported() -> bool {
    #[cfg(target_os = "macos")]
    return std::process::Command::new("/usr/bin/sw_vers").arg("-productVersion").output().ok()
        .and_then(|o| String::from_utf8(o.stdout).ok()).and_then(|s| s.split('.').next()?.parse::<u32>().ok()).is_some_and(|v| v >= 14);
    #[cfg(not(target_os = "macos"))]
    true
}

#[tauri::command]
pub async fn open_service_profile(app: AppHandle, service: String, id: String, playwright: Option<bool>) -> Result<(), String> {
    let (url, profile) = target(&service, &id)?;
    if service == "messenger" && playwright == Some(true) {
        return open_web_profile(&app, &id).await;
    }
    let label = format!("account-{service}-{id}");
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.show();
        let _ = window.unminimize();
        return window.set_focus().map_err(|_| "Không mở được cửa sổ tài khoản.".into());
    }
    let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(url.parse().map_err(|_| "Địa chỉ không hợp lệ.")?))
        .title(format!("Veyra · {service}")).inner_size(1120., 800.);
    if !profiles_supported() { return Err("Cần macOS 14 trở lên để mở hồ sơ riêng.".into()); }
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
    // Chrome profile folder of the time before the Lumina browser.
    let legacy = app.path().app_local_data_dir().map_err(|_| "Không tìm được thư mục hồ sơ.")?.join("messenger-chrome").join(id);
    if legacy.exists() { std::fs::remove_dir_all(legacy).map_err(|_| "Không xóa được phiên Messenger riêng.")?; }
    if crate::web_profile::has_profile(app, WEB_CHANNEL, id) {
        return close_web_profile(app, id).await;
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

/// Opens the account's own Lumina browser on Messenger (the page is not read), or shows it again when it is already open.
async fn open_web_profile(app: &AppHandle, id: &str) -> Result<(), String> {
    let (app, slot) = (app.clone(), id.to_owned());
    tauri::async_runtime::spawn_blocking(move || {
        let launch = crate::web_profile::Launch { channel: WEB_CHANNEL, slot: &slot, url: WEB_URL, hosts: WEB_HOSTS, script: "", mode: crate::web_profile::Mode::Headed };
        crate::web_profile::ensure(&app, &launch, Arc::new(|_| {}))?;
        crate::web_profile::focus(WEB_CHANNEL, &slot)
    }).await.map_err(|_| "Không thể chạy Trình duyệt Lumina.")?
}

/// Closes the account's Lumina browser and deletes its profile (the login).
async fn close_web_profile(app: &AppHandle, id: &str) -> Result<(), String> {
    let (app, slot) = (app.clone(), id.to_owned());
    tauri::async_runtime::spawn_blocking(move || {
        crate::web_profile::stop(WEB_CHANNEL, &slot);
        crate::web_profile::remove_profile(&app, WEB_CHANNEL, &slot, "Không xóa được phiên Messenger riêng.")
    }).await.map_err(|_| "Không đóng được Trình duyệt Lumina.")?
}
