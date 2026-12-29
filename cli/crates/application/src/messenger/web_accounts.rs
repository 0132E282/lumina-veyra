//! Web profiles of the account manager that run in the Lumina browser (sign-in only, no page script): channel and slot (the profile id) name their folder.
use lumina_tools::web_profile;
use lumina_tools::web_profile::Launch;
use lumina_tools::web_profile::Mode;
use std::sync::Arc;

const WEB_CHANNEL: &str = "messenger-web";
const WEB_HOSTS: &[&str] = &["facebook.com", "messenger.com"];

fn checked(id: &str) -> Result<(), String> {
    if !lumina_accounts::account_slot::hex_id(id) {
        return Err("Mã hồ sơ không hợp lệ.".into());
    }
    Ok(())
}

/// Opens the account's own Lumina browser on Messenger (the page is not read), or shows it again when it is already open.
pub async fn open(id: &str) -> Result<(), String> {
    checked(id)?;
    let slot = id.to_owned();
    tokio::task::spawn_blocking(move || {
        let launch = Launch {
            channel: WEB_CHANNEL,
            slot: &slot,
            url: lumina_config::urls().facebook_messages.as_str(),
            hosts: WEB_HOSTS,
            script: "",
            mode: Mode::Headed,
        };
        web_profile::ensure(&launch, Arc::new(|_| {}))?;
        web_profile::focus(WEB_CHANNEL, &slot)
    })
    .await
    .map_err(|_| "Không thể chạy Trình duyệt Lumina.")?
}

/// Closes the account's Lumina browser and deletes its profile (the login). False when the id has no Lumina browser profile.
pub async fn logout(id: &str) -> Result<bool, String> {
    checked(id)?;
    // Chrome profile folder of the time before the Lumina browser.
    let legacy = lumina_common::host::app_local_data_dir()?
        .join("messenger-chrome")
        .join(id);
    if legacy.exists() {
        std::fs::remove_dir_all(legacy).map_err(|_| "Không xóa được phiên Messenger riêng.")?;
    }
    if !web_profile::has_profile(WEB_CHANNEL, id) {
        return Ok(false);
    }
    let slot = id.to_owned();
    tokio::task::spawn_blocking(move || {
        web_profile::stop(WEB_CHANNEL, &slot);
        web_profile::remove_profile(WEB_CHANNEL, &slot, "Không xóa được phiên Messenger riêng.")
    })
    .await
    .map_err(|_| "Không đóng được Trình duyệt Lumina.")??;
    Ok(true)
}
