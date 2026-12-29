//! Chrome riêng của trợ lý (hồ sơ `.browsers/profile-veera`): đọc và bấm trang qua DevTools trên máy.
//! Chrome được mở bình thường, không thêm cờ che giấu việc tự động hoá.
use serde_json::{json, Value};
use std::{
    net::TcpStream,
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, Instant},
};
use tungstenite::{stream::MaybeTlsStream, Message, WebSocket};

const START: Duration = Duration::from_secs(15);
const REPLY: Duration = Duration::from_secs(10);
const CLOSE_FIRST: &str =
    "Đóng hẳn cửa sổ Chrome của trợ lý (⌘Q) rồi thử lại, để app mở lại ở chế độ điều khiển được.";

type Socket = WebSocket<MaybeTlsStream<TcpStream>>;

fn browsers() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../.browsers")
}

fn chrome() -> Result<PathBuf, String> {
    let path = PathBuf::from("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
    path.is_file()
        .then_some(path)
        .ok_or_else(|| "Máy này chưa cài Google Chrome.".to_owned())
}

/// `DevToolsActivePort`: the port on the first line, the browser's socket path on the second.
fn endpoint(text: &str) -> Option<String> {
    let mut lines = text.lines();
    let port: u16 = lines.next()?.trim().parse().ok()?;
    let path = lines.next()?.trim();
    path.starts_with("/devtools/browser/")
        .then(|| format!("ws://127.0.0.1:{port}{path}"))
}

fn connect(file: &Path) -> Option<Socket> {
    let url = endpoint(&std::fs::read_to_string(file).ok()?)?;
    let (socket, _) = tungstenite::connect(url).ok()?;
    if let MaybeTlsStream::Plain(stream) = socket.get_ref() {
        stream.set_read_timeout(Some(REPLY)).ok()?;
    }
    Some(socket)
}

/// The running window when it can be driven, otherwise a new one.
fn open(home: &str) -> Result<Socket, String> {
    let profile = browsers().join("profile-veera");
    let file = profile.join("DevToolsActivePort");
    if let Some(socket) = connect(&file) {
        return Ok(socket);
    }
    let _ = std::fs::remove_file(&file);
    let mut flag = std::ffi::OsString::from("--user-data-dir=");
    flag.push(&profile);
    Command::new(chrome()?)
        .arg(flag)
        .args(["--remote-debugging-port=0", "--no-first-run", home])
        .spawn()
        .map_err(|_| "Không mở được Chrome.".to_owned())?;
    let deadline = Instant::now() + START;
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(250));
        if let Some(socket) = connect(&file) {
            return Ok(socket);
        }
    }
    Err(CLOSE_FIRST.into())
}

fn call(
    socket: &mut Socket,
    method: &str,
    params: Value,
    session: Option<&str>,
) -> Result<Value, String> {
    let lost = || "Mất kết nối tới Chrome của trợ lý.".to_owned();
    let mut request = json!({ "id": 1, "method": method, "params": params });
    if let Some(session) = session {
        request["sessionId"] = json!(session);
    }
    socket
        .send(Message::text(request.to_string()))
        .map_err(|_| lost())?;
    let deadline = Instant::now() + REPLY;
    while Instant::now() < deadline {
        let message = socket.read().map_err(|_| lost())?;
        let Ok(value) = serde_json::from_str::<Value>(message.to_text().unwrap_or_default()) else {
            continue;
        };
        if value["id"] == 1 {
            return Ok(value["result"].clone());
        }
    }
    Err(lost())
}

/// Only a tab of the shop itself is ever read or clicked.
fn on_shop(url: &str, hosts: &[&str]) -> bool {
    reqwest::Url::parse(url).is_ok_and(|url| {
        url.scheme() == "https"
            && url.host_str().is_some_and(|host| {
                hosts
                    .iter()
                    .any(|known| host == *known || host.ends_with(&format!(".{known}")))
            })
    })
}

fn tab(socket: &mut Socket, home: &str, hosts: &[&str]) -> Result<String, String> {
    let targets = call(socket, "Target.getTargets", json!({}), None)?;
    let found = targets["targetInfos"].as_array().and_then(|all| {
        all.iter().find(|target| {
            target["type"] == "page" && on_shop(target["url"].as_str().unwrap_or_default(), hosts)
        })
    });
    let id = match found {
        Some(target) => target["targetId"].clone(),
        None => {
            call(socket, "Target.createTarget", json!({ "url": home }), None)?["targetId"].clone()
        }
    };
    let attached = call(
        socket,
        "Target.attachToTarget",
        json!({ "targetId": id, "flatten": true }),
        None,
    )?;
    attached["sessionId"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "Không mở được tab của sàn.".to_owned())
}

/// Runs one expression in the shop's tab and returns its value.
pub(crate) fn eval(home: &str, hosts: &[&str], expression: &str) -> Result<Value, String> {
    let mut socket = open(home)?;
    let session = tab(&mut socket, home, hosts)?;
    let done = call(
        &mut socket,
        "Runtime.evaluate",
        json!({ "expression": expression, "returnByValue": true }),
        Some(&session),
    )?;
    Ok(done["result"]["value"].clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_local_browser_socket_and_the_shops_own_tabs() {
        assert_eq!(
            endpoint("9222\n/devtools/browser/ab").unwrap(),
            "ws://127.0.0.1:9222/devtools/browser/ab"
        );
        assert!(endpoint("x\n/devtools/browser/ab").is_none());
        assert!(endpoint("9222\n@evil").is_none());
        assert!(on_shop("https://shopee.vn/cart", &["shopee.vn"]));
        assert!(!on_shop("https://shopee.vn.evil.com/", &["shopee.vn"]));
        assert!(!on_shop("http://shopee.vn/", &["shopee.vn"]));
    }
}
