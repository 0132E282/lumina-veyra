//! Bản đóng gói tự chạy `lumina serve-http` nằm cạnh app. Khi phát triển, script dev chạy CLI.
use std::io::{BufRead, BufReader, Read};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

static SERVER: Mutex<Option<Child>> = Mutex::new(None);
static SESSION: Mutex<Option<String>> = Mutex::new(None);

/// Dòng báo sẵn sàng của CLI do chính app chạy; không bị CLI khác ghi đè như tệp phiên.
pub fn session() -> Option<String> {
    SESSION.lock().ok()?.clone()
}

/// Giữ dòng sẵn sàng, đọc hết phần còn lại để CLI không bị đứt ống.
fn watch(output: impl Read) {
    for line in BufReader::new(output).lines().map_while(Result::ok) {
        if !line.contains("lumina-service-ready") {
            continue;
        }
        if let Ok(mut session) = SESSION.lock() {
            *session = Some(line);
        }
    }
}

pub fn start() {
    if cfg!(debug_assertions) {
        return;
    }
    let Ok(app) = std::env::current_exe() else {
        return;
    };
    let cli = app.with_file_name("lumina");
    if !cli.is_file() {
        return;
    }
    let child = Command::new(cli)
        .arg("serve-http")
        .env("LUMINA_BROWSER_BINARY", app.with_file_name("lumina-browser"))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    match (child, SERVER.lock()) {
        (Ok(mut child), Ok(mut server)) => {
            if let Some(output) = child.stdout.take() {
                std::thread::spawn(move || watch(output));
            }
            *server = Some(child);
        }
        _ => eprintln!("Không chạy được Lumina CLI."),
    }
}

/// Thoát app thì dừng CLI do app chạy.
pub fn stop() {
    let child = SERVER.lock().ok().and_then(|mut server| server.take());
    if let Some(mut child) = child {
        let _ = child.kill();
        let _ = child.wait();
    }
}
