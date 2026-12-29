//! Native LinkedIn sign-in window. Everything else (vault, account registry, Voyager calls) lives in the Lumina CLI
//! (`cli/src/services/linkedin`). The session cookies go straight from this process to the CLI on stdin and never reach the webview.
use serde_json::{json, Value};
use std::time::Duration;
use std::{
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
};
use tauri::{AppHandle, Manager};

const LOGIN_LABEL: &str = "linkedin-login";
const LOGIN_WAIT: Duration = Duration::from_secs(300);
const CLI_ERROR: &str = "Không khởi chạy được Lumina CLI.";

/// Opens LinkedIn's own login page in a window, waits until the member signs in, reads the session cookies natively
/// (including the HttpOnly li_at, which page scripts cannot see) and connects with them. The user types the password only on linkedin.com.
#[tauri::command]
pub async fn linkedin_connect_browser(app: AppHandle) -> Result<Value, String> {
    if let Some(old) = app.get_webview_window(LOGIN_LABEL) {
        let _ = old.close();
    }
    let login = lumina_desktop_config::LINKED_IN_LOGIN
        .parse()
        .map_err(|_| "Địa chỉ LinkedIn không hợp lệ.".to_owned())?;
    let site: tauri::Url = lumina_desktop_config::LINKED_IN_HOME
        .parse()
        .map_err(|_| "Địa chỉ LinkedIn không hợp lệ.".to_owned())?;
    let window =
        tauri::WebviewWindowBuilder::new(&app, LOGIN_LABEL, tauri::WebviewUrl::External(login))
            .title("Đăng nhập LinkedIn")
            .inner_size(520.0, 760.0)
            .on_navigation(|target| {
                let h = target.host_str().unwrap_or("");
                target.scheme() == "about" || h == "linkedin.com" || h.ends_with(".linkedin.com")
            })
            .build()
            .map_err(|_| "Không mở được cửa sổ đăng nhập LinkedIn.".to_owned())?;
    let started = std::time::Instant::now();
    let found = loop {
        tokio::time::sleep(Duration::from_secs(1)).await;
        if app.get_webview_window(LOGIN_LABEL).is_none() {
            return Err("Đã đóng cửa sổ đăng nhập LinkedIn.".into());
        }
        let cookies = window.cookies_for_url(site.clone()).unwrap_or_default();
        let get = |name: &str| {
            cookies
                .iter()
                .find(|c| c.name() == name)
                .map(|c| c.value().to_owned())
                .filter(|v| !v.is_empty())
        };
        if let (Some(li_at), Some(jsessionid)) = (get("li_at"), get("JSESSIONID")) {
            break (li_at, jsessionid);
        }
        if started.elapsed() > LOGIN_WAIT {
            let _ = window.close();
            return Err("Hết thời gian chờ đăng nhập LinkedIn.".into());
        }
    };
    let _ = window.close();
    tauri::async_runtime::spawn_blocking(move || connect_in_cli(&found.0, &found.1))
        .await
        .map_err(|_| CLI_ERROR.to_owned())?
}

/// Runs `lumina linkedin-connect`, which verifies the session and saves it, and returns the account.
fn connect_in_cli(li_at: &str, jsessionid: &str) -> Result<Value, String> {
    let binary = installed_cli()?;
    let mut child = Command::new(binary)
        .arg("linkedin-connect")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| CLI_ERROR.to_owned())?;
    let line = format!("{}\n", json!({"liAt": li_at, "jsessionid": jsessionid}));
    let sent = child
        .stdin
        .take()
        .is_some_and(|mut pipe| pipe.write_all(line.as_bytes()).is_ok());
    if !sent {
        let _ = child.kill();
        let _ = child.wait();
        return Err(CLI_ERROR.into());
    }
    let output = child.wait_with_output().map_err(|_| CLI_ERROR.to_owned())?;
    parse_cli_reply(&output.stdout)
}

fn installed_cli() -> Result<PathBuf, String> {
    let selected = std::env::var_os("LUMINA_CLI_BINARY").map(PathBuf::from);
    let name = if cfg!(windows) {
        "lumina.exe"
    } else {
        "lumina"
    };
    let path = std::env::var_os("PATH").unwrap_or_default();
    let mut candidates = std::env::split_paths(&path)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(name));
    selected.or_else(|| candidates.find(|file| file.is_file()))
        .filter(|file| file.is_absolute() && file.is_file())
        .ok_or_else(|| "Cần cài Lumina CLI để kết nối LinkedIn. Đặt lumina trên PATH hoặc chọn đường dẫn tuyệt đối qua LUMINA_CLI_BINARY.".to_owned())
}

fn parse_cli_reply(output: &[u8]) -> Result<Value, String> {
    let mut reply: Value = serde_json::from_slice(output)
        .map_err(|_| "Lumina CLI trả dữ liệu không hợp lệ.".to_owned())?;
    if let Some(error) = reply.get("error").and_then(Value::as_str) {
        return Err(error.to_owned());
    }
    reply
        .get_mut("data")
        .map(Value::take)
        .ok_or_else(|| "Lumina CLI trả dữ liệu không hợp lệ.".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cli_reply_is_unwrapped() {
        assert_eq!(
            parse_cli_reply(b"{\"data\":{\"id\":\"an\",\"name\":\"An\"}}\n").unwrap(),
            json!({"id":"an","name":"An"})
        );
        assert_eq!(parse_cli_reply(b"{\"error\":\"x\"}\n").unwrap_err(), "x");
        assert!(parse_cli_reply(b"").is_err());
        assert!(parse_cli_reply(b"{}").is_err());
    }
}
