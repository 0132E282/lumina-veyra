//! Native LinkedIn sign-in window. Everything else (vault, account registry, Voyager calls) lives in the Lumina CLI
//! (`cli/src/linkedin`). The session cookies go straight from this process to the CLI on stdin and never reach the webview.
use serde_json::{json, Value};
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_shell::{process::CommandEvent, ShellExt};

const LOGIN_LABEL: &str = "linkedin-login";
const LOGIN_WAIT: Duration = Duration::from_secs(300);
const CLI_ERROR: &str = "Không khởi chạy được Lumina CLI.";

/// Opens LinkedIn's own login page in a window, waits until the member signs in, reads the session cookies natively
/// (including the HttpOnly li_at, which page scripts cannot see) and connects with them. The user types the password only on linkedin.com.
#[tauri::command]
pub async fn linkedin_connect_browser(app: AppHandle) -> Result<Value, String> {
    if let Some(old) = app.get_webview_window(LOGIN_LABEL) { let _ = old.close(); }
    let login = "https://www.linkedin.com/login".parse().map_err(|_| "Địa chỉ LinkedIn không hợp lệ.".to_owned())?;
    let site: tauri::Url = "https://www.linkedin.com/".parse().map_err(|_| "Địa chỉ LinkedIn không hợp lệ.".to_owned())?;
    let window = tauri::WebviewWindowBuilder::new(&app, LOGIN_LABEL, tauri::WebviewUrl::External(login))
        .title("Đăng nhập LinkedIn")
        .inner_size(520.0, 760.0)
        .on_navigation(|target| { let h = target.host_str().unwrap_or(""); target.scheme() == "about" || h == "linkedin.com" || h.ends_with(".linkedin.com") })
        .build()
        .map_err(|_| "Không mở được cửa sổ đăng nhập LinkedIn.".to_owned())?;
    let started = std::time::Instant::now();
    let found = loop {
        tokio::time::sleep(Duration::from_secs(1)).await;
        if app.get_webview_window(LOGIN_LABEL).is_none() { return Err("Đã đóng cửa sổ đăng nhập LinkedIn.".into()); }
        let cookies = window.cookies_for_url(site.clone()).unwrap_or_default();
        let get = |name: &str| cookies.iter().find(|c| c.name() == name).map(|c| c.value().to_owned()).filter(|v| !v.is_empty());
        if let (Some(li_at), Some(jsessionid)) = (get("li_at"), get("JSESSIONID")) { break (li_at, jsessionid); }
        if started.elapsed() > LOGIN_WAIT { let _ = window.close(); return Err("Hết thời gian chờ đăng nhập LinkedIn.".into()); }
    };
    let _ = window.close();
    connect_in_cli(&app, &found.0, &found.1).await
}

/// Runs `lumina linkedin-connect`, which verifies the session and saves it, and returns the account.
async fn connect_in_cli(app: &AppHandle, li_at: &str, jsessionid: &str) -> Result<Value, String> {
    let (mut events, mut child) = app
        .shell()
        .sidecar("lumina")
        .and_then(|command| command.args(["linkedin-connect"]).spawn())
        .map_err(|_| CLI_ERROR.to_owned())?;
    let line = format!("{}\n", json!({"liAt": li_at, "jsessionid": jsessionid}));
    if child.write(line.as_bytes()).is_err() {
        let _ = child.kill();
        return Err(CLI_ERROR.into());
    }
    let mut output = Vec::new();
    while let Some(event) = events.recv().await {
        if let CommandEvent::Stdout(bytes) = event { output.extend_from_slice(&bytes); }
    }
    parse_cli_reply(&output)
}

fn parse_cli_reply(output: &[u8]) -> Result<Value, String> {
    let mut reply: Value = serde_json::from_slice(output).map_err(|_| "Lumina CLI trả dữ liệu không hợp lệ.".to_owned())?;
    if let Some(error) = reply.get("error").and_then(Value::as_str) { return Err(error.to_owned()); }
    reply.get_mut("data").map(Value::take).ok_or_else(|| "Lumina CLI trả dữ liệu không hợp lệ.".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cli_reply_is_unwrapped() {
        assert_eq!(parse_cli_reply(b"{\"data\":{\"id\":\"an\",\"name\":\"An\"}}\n").unwrap(), json!({"id":"an","name":"An"}));
        assert_eq!(parse_cli_reply(b"{\"error\":\"x\"}\n").unwrap_err(), "x");
        assert!(parse_cli_reply(b"").is_err());
        assert!(parse_cli_reply(b"{}").is_err());
    }
}
