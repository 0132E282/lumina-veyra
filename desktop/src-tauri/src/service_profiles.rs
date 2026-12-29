// Remote pages have no IPC permissions. Each service/account pair gets a distinct cookie store.
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use std::time::Duration;

fn target(service: &str, id: &str) -> Result<(&'static str, [u8; 16]), String> {
    const SERVICE_URLS: &[(&str, &str)] = &[
        ("outlook", lumina_desktop_config::OUTLOOK_MAIL),
        ("instagram", lumina_desktop_config::INSTAGRAM_INBOX),
        ("whatsapp", lumina_desktop_config::WHATSAPP_WEB),
        ("tiktok", lumina_desktop_config::TIKTOK_HOME),
        ("x", lumina_desktop_config::X_HOME),
        ("canva", lumina_desktop_config::CANVA_HOME),
        ("figma", lumina_desktop_config::FIGMA_HOME),
        ("facebook", lumina_desktop_config::FACEBOOK_HOME),
        ("facebook_groups", lumina_desktop_config::FACEBOOK_GROUPS),
        ("facebook_groups_shared", lumina_desktop_config::FACEBOOK_GROUPS),
        ("messenger", lumina_desktop_config::FACEBOOK_MESSAGES),
        ("google", lumina_desktop_config::GEMINI_HOME),
        ("anthropic", lumina_desktop_config::CLAUDE_HOME),
        ("openai", lumina_desktop_config::CHATGPT_HOME),
    ];
    let url = SERVICE_URLS
        .iter()
        .find_map(|&(key, url)| (key == service).then_some(url))
        .ok_or("Dịch vụ không được hỗ trợ.")?;
    if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Mã hồ sơ không hợp lệ.".into());
    }
    let profile_service = if service == "facebook_groups_shared" {
        "facebook"
    } else {
        service
    };
    let hash = Sha256::digest(format!("veyra:{profile_service}:{id}"));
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
pub async fn open_service_profile(app: AppHandle, service: String, id: String) -> Result<(), String> {
    let (url, profile) = target(&service, &id)?;
    let label = format!("account-{service}-{id}");
    if let Some(window) = app.get_webview_window(&label) {
        if service == "instagram" {
            window.show().map_err(|_| "Không hiển thị được cửa sổ Instagram.")?;
            window.unminimize().map_err(|_| "Không mở lại được cửa sổ Instagram.")?;
        } else {
            let _ = window.show();
            let _ = window.unminimize();
        }
        return window.set_focus().map_err(|_| "Không mở được cửa sổ tài khoản.".into());
    }
    let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(url.parse().map_err(|_| "Địa chỉ không hợp lệ.")?))
        .title(format!("Veyra · {service}")).inner_size(1120., 800.);
    if !profiles_supported() { return Err("Cần macOS 14 trở lên để mở hồ sơ riêng.".into()); }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let builder = builder.profile_identifier(profile);
    #[cfg(target_os = "linux")]
    let builder = builder.data_directory(app.path().app_local_data_dir().map_err(|_| "Không mở được thư mục hồ sơ.")?.join(if service == "facebook_groups_shared" { format!("account-facebook-{id}") } else { label.clone() }));
    let window = builder.build().map_err(|_| "Không mở được cửa sổ đăng nhập.")?;
    if service == "instagram" {
        window.show().map_err(|_| "Không hiển thị được cửa sổ Instagram.")?;
        window.set_focus().map_err(|_| "Không đưa được cửa sổ Instagram lên trước.")?;
    }
    Ok(())
}

/// Signs out one saved service profile by clearing its local cookie store.
/// This does not revoke the provider session on other devices or browsers.
#[tauri::command]
pub async fn logout_service_profile(app: AppHandle, service: String, id: String) -> Result<(), String> {
    let (_, profile) = target(&service, &id)?;
    let labels = if matches!(service.as_str(), "facebook" | "facebook_groups_shared") {
        vec![
            format!("account-facebook-{id}"),
            format!("account-facebook_groups_shared-{id}"),
        ]
    } else {
        vec![format!("account-{service}-{id}")]
    };
    for label in &labels {
        if let Some(window) = app.get_webview_window(label) {
            window.destroy().map_err(|_| "Không đóng được cửa sổ tài khoản.")?;
        }
    }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    return app.remove_profile(profile).await.map_err(|_| "Không xóa được phiên web riêng trên máy này.".into());
    #[cfg(target_os = "linux")]
    {
        let _ = profile;
        let profile_dir = if service == "facebook_groups_shared" {
            format!("account-facebook-{id}")
        } else {
            labels[0].clone()
        };
        let path = app.path().app_local_data_dir().map_err(|_| "Không tìm được thư mục hồ sơ.")?.join(profile_dir);
        if path.exists() { std::fs::remove_dir_all(path).map_err(|_| "Không xóa được phiên web riêng trên máy này.")?; }
        Ok(())
    }
}

/// Only the authenticated web profile endpoint can confirm this window's session.
fn confirmed_instagram_account(body: &serde_json::Value) -> bool {
    body.get("status").and_then(serde_json::Value::as_str) == Some("ok")
        && body.get("form_data").and_then(serde_json::Value::as_object).is_some_and(|data| !data.is_empty())
}

fn instagram_login_redirect(location: &str) -> bool {
    reqwest::Url::parse(lumina_desktop_config::INSTAGRAM_HOME).ok().and_then(|base| base.join(location).ok())
        .is_some_and(|url| url.scheme() == "https" && url.host_str() == Some("www.instagram.com") && url.path().starts_with("/accounts/login"))
}

#[tauri::command]
pub async fn instagram_profile_status(app: AppHandle, id: String) -> Result<&'static str, String> {
    target("instagram", &id)?;
    let Some(window) = app.get_webview_window(&format!("account-instagram-{id}")) else {
        return Ok("closed");
    };
    let observed = tauri::async_runtime::spawn_blocking(move || {
        let url = window.url().map_err(|_| ())?;
        let cookies = window
            .cookies_for_url(lumina_desktop_config::INSTAGRAM_HOME.parse().map_err(|_| ())?)
            .map_err(|_| ())?;
        Ok::<_, ()>((url, cookies))
    })
    .await
    .map_err(|_| "Không kiểm tra được phiên Instagram.")?
    .map_err(|_| "Không kiểm tra được phiên Instagram.")?;
    let (url, cookies) = observed;
    if let Some(status) = instagram_page_status(&url) {
        return Ok(status);
    }
    let cookie_value = |name: &str| {
        cookies
            .iter()
            .find(|cookie| cookie.name() == name)
            .map(|cookie| cookie.value())
    };
    let (Some(session), Some(user_id)) = (cookie_value("sessionid"), cookie_value("ds_user_id"))
    else {
        return Ok("waiting");
    };
    if session.is_empty()
        || session.len() > 4096
        || !user_id.bytes().all(|byte| byte.is_ascii_digit())
        || user_id.is_empty()
        || session
            .bytes()
            .any(|byte| byte.is_ascii_control() || byte == b';')
    {
        return Ok("unverified");
    }
    let csrf = cookie_value("csrftoken").filter(|value| {
        !value.is_empty()
            && value.len() <= 128
            && value.bytes().all(|byte| byte.is_ascii_alphanumeric())
    });
    let response = instagram_account_request(session, user_id, csrf).await?;
    instagram_response_status(response).await
}

fn instagram_page_status(url: &tauri::Url) -> Option<&'static str> {
    if url.scheme() != "https" || url.host_str() != Some("www.instagram.com") {
        return Some("waiting");
    }
    if url.path().starts_with("/accounts/login") {
        return Some("login_required");
    }
    if ["/accounts/signup", "/challenge"]
        .iter()
        .any(|path| url.path().starts_with(path))
    {
        return Some("waiting");
    }
    None
}

async fn instagram_account_request(
    session: &str,
    user_id: &str,
    csrf: Option<&str>,
) -> Result<reqwest::Response, String> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| "Không tạo được kết nối Instagram.")?;
    let mut cookie_header = format!("sessionid={session}; ds_user_id={user_id}");
    if let Some(value) = csrf {
        cookie_header.push_str(&format!("; csrftoken={value}"));
    }
    let mut request = client
        .get(lumina_desktop_config::INSTAGRAM_EDIT_PROFILE)
        .header("Cookie", cookie_header)
        .header("X-IG-App-ID", "936619743392459")
        .header("X-Requested-With", "XMLHttpRequest")
        .header("User-Agent", "Mozilla/5.0");
    if let Some(value) = csrf {
        request = request.header("X-CSRFToken", value);
    }
    request
        .send()
        .await
        .map_err(|_| "Không xác minh được phiên Instagram; hãy thử lại.".to_owned())
}

async fn instagram_response_status(
    mut response: reqwest::Response,
) -> Result<&'static str, String> {
    if response.status().as_u16() == 401 {
        return Ok("login_required");
    }
    if response.status().is_redirection() {
        let login = response
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|value| value.to_str().ok())
            .is_some_and(instagram_login_redirect);
        return Ok(if login {
            "login_required"
        } else {
            "unverified"
        });
    }
    let successful = response.status().is_success();
    if response
        .content_length()
        .is_some_and(|length| length > 262_144)
    {
        return Ok("unverified");
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Không đọc được phản hồi Instagram.")?
    {
        if bytes.len() + chunk.len() > 262_144 {
            return Ok("unverified");
        }
        bytes.extend_from_slice(&chunk);
    }
    let value: serde_json::Value =
        serde_json::from_slice(&bytes).map_err(|_| "Không xác minh được phản hồi Instagram.")?;
    Ok(instagram_account_status(successful, &value))
}

fn instagram_account_status(successful: bool, value: &serde_json::Value) -> &'static str {
    if !successful {
        return if value.get("message").and_then(serde_json::Value::as_str) == Some("login_required")
        {
            "login_required"
        } else {
            "unverified"
        };
    }
    if confirmed_instagram_account(value) {
        "authenticated"
    } else {
        "unverified"
    }
}

#[test]
fn accounts_are_isolated_and_urls_fixed() {
    let id = "a".repeat(32);
    let profile = target("facebook", &id).unwrap().1;
    assert_ne!(profile, target("facebook", &"b".repeat(32)).unwrap().1);
    assert_ne!(profile, target("instagram", &id).unwrap().1);
    assert_eq!(profile, target("facebook_groups_shared", &id).unwrap().1);
    assert_ne!(profile, target("facebook_groups", &id).unwrap().1);
    assert_eq!(target("facebook_groups_shared", &id).unwrap().0, "https://www.facebook.com/groups/");
    assert_eq!(target("tiktok", &id).unwrap().0, "https://www.tiktok.com/");
    assert_eq!(target("x", &id).unwrap().0, "https://x.com/");
    assert_ne!(target("tiktok", &id).unwrap().1, target("x", &id).unwrap().1);
    assert!(target("https://example.com", &id).is_err());
    assert!(target("facebook", "../").is_err());
}

#[test]
fn instagram_confirmation_requires_authenticated_web_profile_response() {
    use serde_json::json;
    assert!(confirmed_instagram_account(&json!({"status":"ok","form_data":{"first_name":"example"}})));
    assert!(!confirmed_instagram_account(&json!({"status":"fail","form_data":{"first_name":"example"}})));
    assert!(!confirmed_instagram_account(&json!({"status":"ok","form_data":{}})));
    assert!(!confirmed_instagram_account(&json!({"status":"ok"})));
    assert!(instagram_login_redirect("/accounts/login/?next=%2F"));
    assert!(!instagram_login_redirect("https://elsewhere.example/accounts/login/"));
    assert!(!instagram_login_redirect("/challenge/"));
}

/// Removes the web view profile of a Messenger account of the account manager. The Lumina browser profile of the same id is removed by
/// the CLI first (`logout_messenger`), which asks for this only when it has none.
#[tauri::command]
pub async fn logout_messenger(app: AppHandle, id: String) -> Result<(), String> {
    let (_, profile) = target("messenger", &id)?;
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
