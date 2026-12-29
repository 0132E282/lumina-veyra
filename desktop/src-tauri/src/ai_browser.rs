//! Chrome riêng của trợ lý: cửa sổ Chrome thường (không điều khiển tự động) để người dùng tự đăng nhập.
use std::path::{Path, PathBuf};

const SITES: &[(&str, &str)] = &[
    ("google", lumina_desktop_config::GOOGLE_HOME),
    ("outlook", lumina_desktop_config::OUTLOOK_MAIL),
    ("instagram", lumina_desktop_config::INSTAGRAM_INBOX),
    ("whatsapp", lumina_desktop_config::WHATSAPP_WEB),
    ("tiktok", lumina_desktop_config::TIKTOK_HOME),
    ("x", lumina_desktop_config::X_HOME),
    ("canva", lumina_desktop_config::CANVA_HOME),
    ("figma", lumina_desktop_config::FIGMA_HOME),
    ("shopee", lumina_desktop_config::SHOPEE_HOME),
    ("shopeefood", lumina_desktop_config::SHOPEE_FOOD_HOME),
    ("grab", lumina_desktop_config::GRAB_FOOD_HOME),
    ("lazada", lumina_desktop_config::LAZADA_HOME),
    ("tiki", lumina_desktop_config::TIKI_HOME),
    ("tiktokshop", lumina_desktop_config::TIKTOK_SHOP_LEGACY),
];

/// Dùng Google Chrome đã cài, với hồ sơ riêng của trợ lý.
fn chrome() -> Option<PathBuf> {
    Some(PathBuf::from("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"))
        .filter(|path| path.is_file())
}

fn site(service: &str) -> Result<&'static str, String> {
    SITES
        .iter()
        .find_map(|&(key, url)| (key == service).then_some(url))
        .ok_or_else(|| "Dịch vụ không được hỗ trợ.".to_owned())
}

#[tauri::command]
pub fn open_ai_browser(service: String) -> Result<(), String> {
    let url = site(&service)?;
    let browsers = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.browsers");
    let binary = chrome().ok_or("Máy này chưa cài Google Chrome.")?;
    // Một hồ sơ chung cho mọi trang, để đăng nhập Google một lần dùng được nhiều nơi.
    let profile = browsers.join("profile-veera");
    std::fs::create_dir_all(&profile).map_err(|_| "Không tạo được hồ sơ Chrome của trợ lý.")?;
    let mut flag = std::ffi::OsString::from("--user-data-dir=");
    flag.push(profile);
    std::process::Command::new(binary)
        .arg(flag)
        .arg("--no-first-run")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|_| "Không mở được Chrome.".to_owned())
}

#[test]
fn only_listed_sites_open() {
    assert_eq!(site("shopee").unwrap(), lumina_desktop_config::SHOPEE_HOME);
    assert!(site("https://example.com").is_err());
}
