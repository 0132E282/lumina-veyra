//! Opens my.telegram.org for the user to sign in, then reads the API ID and API hash shown on their own "App configuration" page.
//! The window keeps nothing on disk, gets no native command access, and never submits a form: creating an app stays the user's click.
use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const LABEL: &str = "telegram-api";
const HOST: &str = "my.telegram.org";
const RESULT_PATH: &str = "/lumina-result";

/// The page reports by navigating to a marker address, which is cancelled here and never loaded.
const READER: &str = r#"(() => {
  if (location.hostname !== 'my.telegram.org' || window.top !== window) return;
  const value = (name, pattern) => {
    for (const label of document.querySelectorAll('label')) {
      if (!label.textContent.includes(name)) continue;
      const found = label.parentElement?.textContent.replace(label.textContent, '').trim().match(pattern);
      if (found) return found[0];
    }
    return null;
  };
  const read = () => {
    if (location.pathname !== '/apps') {
      // Signed in but not on the app page yet: the home page shows a logout link.
      if (location.pathname === '/' && document.querySelector('a[href*="logout"]')) location.replace('/apps');
      return;
    }
    const id = value('api_id', /^\d{3,12}/);
    const hash = value('api_hash', /^[0-9a-f]{32}/);
    if (id && hash) location.href = `/lumina-result#${id}.${hash}`;
  };
  addEventListener('DOMContentLoaded', read);
})();"#;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TelegramApi {
    api_id: String,
    api_hash: String,
}

fn parse(fragment: &str) -> Option<TelegramApi> {
    let (id, hash) = fragment.split_once('.')?;
    let id_ok = (3..=12).contains(&id.len()) && id.bytes().all(|byte| byte.is_ascii_digit());
    let hash_ok = hash.len() == 32 && hash.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte));
    (id_ok && hash_ok).then(|| TelegramApi { api_id: id.into(), api_hash: hash.into() })
}

/// Returns `None` when the user closes the window before the values appear.
#[tauri::command]
pub async fn telegram_fetch_api(app: AppHandle) -> Result<Option<TelegramApi>, String> {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.set_focus();
        return Err("Cửa sổ lấy API Telegram đang mở.".into());
    }
    let (sender, mut receiver) = tokio::sync::mpsc::channel::<Option<TelegramApi>>(1);
    let found = sender.clone();
    let url = format!("https://{HOST}/auth?to=apps").parse().map_err(|_| "Địa chỉ không hợp lệ.")?;
    let window = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::External(url))
        .title("Lấy API Telegram · Lumina")
        .inner_size(900.0, 760.0)
        .incognito(true)
        .initialization_script(READER)
        .on_navigation(move |url| {
            if url.scheme() != "https" || url.host_str() != Some(HOST) {
                return url.as_str() == "about:blank";
            }
            if url.path() != RESULT_PATH {
                return true;
            }
            if let Some(api) = url.fragment().and_then(parse) {
                let _ = found.try_send(Some(api));
            }
            false
        })
        .build()
        .map_err(|_| "Không mở được cửa sổ my.telegram.org.")?;
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            let _ = sender.try_send(None);
        }
    });
    let api = receiver.recv().await.flatten();
    let _ = window.close();
    Ok(api)
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn accepts_only_well_formed_credentials() {
        let hash = "0123456789abcdef0123456789abcdef";
        assert_eq!(parse(&format!("1234567.{hash}")).map(|api| api.api_id), Some("1234567".into()));
        for bad in ["", "1234567", "12ab.0123456789abcdef0123456789abcdef", "1234567.xyz"] {
            assert!(parse(bad).is_none());
        }
    }
}
