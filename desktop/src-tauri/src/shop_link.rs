//! Nhận tên tài khoản Shopee do tiện ích Chrome (`desktop/extensions/shopee-link`) gửi về.
//! Chỉ mở cổng trên 127.0.0.1 khi người dùng bấm lấy tên, đúng mã một lần, tự đóng sau 3 phút. Không nhận cookie hay mật khẩu.
use serde_json::Value;
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    sync::Mutex,
    time::{Duration, Instant},
};

const WAIT: Duration = Duration::from_secs(180);
const MAX_REQUEST: usize = 4096;
static PENDING: Mutex<Option<(TcpListener, String)>> = Mutex::new(None);

/// Trả về mã để dán vào tiện ích: `<cổng>-<mã một lần>`.
#[tauri::command]
pub fn shop_link_start() -> Result<String, String> {
    let failed = |_| "Không mở được cổng cục bộ.".to_owned();
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(failed)?;
    listener.set_nonblocking(true).map_err(failed)?;
    let port = listener.local_addr().map_err(failed)?.port();
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| "Không tạo được mã.".to_owned())?;
    let token: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    let code = format!("{port}-{token}");
    *PENDING.lock().map_err(|_| "Không tạo được mã.".to_owned())? = Some((listener, token));
    Ok(code)
}

#[tauri::command]
pub async fn shop_link_wait() -> Result<String, String> {
    let (listener, token) = PENDING.lock().ok().and_then(|mut pending| pending.take()).ok_or("Chưa tạo mã.")?;
    tauri::async_runtime::spawn_blocking(move || receive(&listener, &token, WAIT))
        .await
        .map_err(|_| "Không nhận được tên tài khoản.".to_owned())?
}

fn receive(listener: &TcpListener, token: &str, wait: Duration) -> Result<String, String> {
    let deadline = Instant::now() + wait;
    while Instant::now() < deadline {
        let Ok((mut stream, _)) = listener.accept() else {
            std::thread::sleep(Duration::from_millis(100));
            continue;
        };
        let name = read_request(&mut stream).and_then(|request| account_name(&request, token));
        let status = if name.is_some() { "200 OK" } else { "403 Forbidden" };
        let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        if let Some(name) = name {
            return Ok(name);
        }
    }
    Err("Hết thời gian chờ tiện ích. Hãy tạo mã mới.".into())
}

fn read_request(stream: &mut TcpStream) -> Option<String> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    let mut data = Vec::new();
    let mut chunk = [0u8; 1024];
    loop {
        let size = stream.read(&mut chunk).ok()?;
        if size == 0 || data.len() + size > MAX_REQUEST {
            return None;
        }
        data.extend_from_slice(&chunk[..size]);
        let text = String::from_utf8_lossy(&data);
        if let Some((head, body)) = text.split_once("\r\n\r\n") {
            let length: usize = header(head, "content-length")?.parse().ok()?;
            if body.len() >= length {
                return Some(text.into_owned());
            }
        }
    }
}

fn header<'a>(head: &'a str, name: &str) -> Option<&'a str> {
    head.lines().filter_map(|line| line.split_once(':')).find(|(key, _)| key.eq_ignore_ascii_case(name)).map(|(_, value)| value.trim())
}

/// Chỉ nhận POST từ tiện ích trình duyệt (trang web không giả được Origin này) kèm đúng mã.
fn account_name(request: &str, token: &str) -> Option<String> {
    let (head, body) = request.split_once("\r\n\r\n")?;
    if !head.starts_with("POST ") || !header(head, "origin")?.starts_with("chrome-extension://") {
        return None;
    }
    let body: Value = serde_json::from_str(body).ok()?;
    if body["token"].as_str()? != token {
        return None;
    }
    let name = body["name"].as_str()?.trim();
    (!name.is_empty() && name.chars().count() <= 64 && !name.chars().any(char::is_control)).then(|| name.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(origin: &str, body: &str) -> String {
        format!("POST / HTTP/1.1\r\nOrigin: {origin}\r\nContent-Length: {}\r\n\r\n{body}", body.len())
    }

    #[test]
    fn accepts_only_the_extension_with_the_right_token() {
        let body = r#"{"token":"abc","name":" shop_user "}"#;
        assert_eq!(account_name(&request("chrome-extension://x", body), "abc").as_deref(), Some("shop_user"));
        assert!(account_name(&request("https://evil.example", body), "abc").is_none());
        assert!(account_name(&request("chrome-extension://x", body), "other").is_none());
        assert!(account_name(&request("chrome-extension://x", r#"{"token":"abc","name":""}"#), "abc").is_none());
    }

    #[test]
    fn receives_a_name_over_loopback() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = listener.local_addr().unwrap();
        let sender = std::thread::spawn(move || {
            let mut stream = TcpStream::connect(address).unwrap();
            stream.write_all(request("chrome-extension://x", r#"{"token":"abc","name":"an"}"#).as_bytes()).unwrap();
            let mut reply = String::new();
            stream.read_to_string(&mut reply).unwrap();
            reply
        });
        assert_eq!(receive(&listener, "abc", Duration::from_secs(5)).unwrap(), "an");
        assert!(sender.join().unwrap().starts_with("HTTP/1.1 200"));
    }
}
