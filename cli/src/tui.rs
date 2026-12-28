//! Giao diện terminal của `lumina chat`: màn hình mở đầu và ô nhập.

use serde_json::Value;
use std::io::{self, IsTerminal, Write};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Once;

const VERSION: &str = env!("CARGO_PKG_VERSION");
const COMMIT: Option<&str> = option_env!("LUMINA_COMMIT");

const WING_LIGHT: &str = "38;5;177";
const WING: &str = "38;5;171";
const WING_DEEP: &str = "38;5;165";
const GEM: &str = "38;5;207";
const YELLOW: &str = "38;5;221";
const GREEN: &str = "38;5;78";
const GRAY: &str = "38;5;245";
const BOLD: &str = "1";

const WORDMARK: [&str; 5] = [
    "██     ██  ██ ██   ██ ██ ███  ██  ████ ",
    "██     ██  ██ ███ ███ ██ ████ ██ ██  ██",
    "██     ██  ██ ██ █ ██ ██ ██ ████ ██████",
    "██     ██  ██ ██   ██ ██ ██  ███ ██  ██",
    "██████  ████  ██   ██ ██ ██   ██ ██  ██",
];

/// Dấu hiệu của app: đôi cánh và viên ngọc, theo `desktop/src-tauri/icons/icon.svg`.
const MASCOT: [(&str, &str); 7] = [
    ("██          ██", WING_LIGHT),
    ("██    ▄▄    ██", GEM),
    ("███  ▀██▀  ███", WING_LIGHT),
    (" ███▄    ▄███ ", WING),
    ("  ▀███  ███▀  ", WING),
    ("    ▀█▄▄█▀    ", WING_DEEP),
    ("      ▀▀      ", WING_DEEP),
];

pub struct Screen {
    /// Có màu và được vẽ khung; tắt khi đầu ra bị chuyển hướng.
    rich: bool,
    color: bool,
    width: usize,
}

impl Screen {
    pub fn detect() -> Self {
        let rich = io::stdin().is_terminal()
            && io::stdout().is_terminal()
            && std::env::var_os("TERM").is_none_or(|term| term != "dumb")
            && cfg!(unix);
        Self {
            rich,
            color: rich && std::env::var_os("NO_COLOR").is_none(),
            width: if rich { terminal_width() } else { 80 },
        }
    }

    fn paint(&self, code: &str, text: &str) -> String {
        if self.color {
            format!("\x1b[{code}m{text}\x1b[0m")
        } else {
            text.to_owned()
        }
    }

    pub fn welcome(&self) {
        let version = match COMMIT {
            Some(commit) => format!("Phiên bản {VERSION} · Commit {commit}"),
            None => format!("Phiên bản {VERSION}"),
        };
        if self.rich && self.width >= 66 {
            self.banner();
        } else {
            println!("{}", self.paint(BOLD, "Lumina Veyra AI"));
        }
        println!("{version}\n");
        println!("Trò chuyện với AI ngay trong terminal. Nhập câu hỏi để bắt đầu hoặc /help");
        println!("để xem lệnh. AI có thể sai, hãy kiểm tra lại.\n");
    }

    fn banner(&self) {
        let inner = 62;
        println!("\n┌─{}─┐", " ".repeat(inner - 2));
        println!("  Chào mừng đến với");
        for (index, (mascot, color)) in MASCOT.iter().enumerate() {
            let word = index.checked_sub(1).and_then(|row| WORDMARK.get(row));
            let word = word.copied().unwrap_or("");
            println!(
                "  {}{}    {}",
                self.paint(WING, word),
                " ".repeat(40usize.saturating_sub(word.chars().count())),
                self.paint(color, mascot)
            );
        }
        println!("{:>42}", format!("CLI {VERSION}"));
        println!("└─{}─┘\n", " ".repeat(inner - 2));
    }

    /// Dòng trạng thái: chấm xanh khi sẵn sàng, chấm vàng khi cần xử lý.
    pub fn status(&self, ready: bool, text: &str) {
        let dot = self.paint(if ready { GREEN } else { YELLOW }, "●");
        println!("{dot} {text}\n");
    }

    pub fn location(&self) {
        let Ok(dir) = std::env::current_dir() else {
            return;
        };
        let mut path = dir.display().to_string();
        if let Some(home) = dirs::home_dir() {
            if let Ok(rest) = dir.strip_prefix(home) {
                path = if rest.as_os_str().is_empty() {
                    "~".to_owned()
                } else {
                    format!("~/{}", rest.display())
                };
            }
        }
        match git_branch() {
            Some(branch) => println!(
                "{} {}",
                self.paint(BOLD, &path),
                self.paint(GRAY, &format!("[⎇ {branch}]"))
            ),
            None => println!("{}", self.paint(BOLD, &path)),
        }
    }

    /// Đọc một dòng trong ô nhập. Trả `None` khi hết đầu vào (Ctrl+D).
    pub fn read_input(&self) -> io::Result<Option<String>> {
        let mut out = io::stdout();
        let line_width = self.width.saturating_sub(4).clamp(20, 78);
        let rule = "─".repeat(line_width);
        if self.rich {
            // Vẽ trước cả khung rồi đưa con trỏ về dòng giữa.
            println!("╭{rule}╮");
            println!("│ > {}│", " ".repeat(line_width - 3));
            println!("╰{rule}╯");
            print!("{}", self.paint(GRAY, "  /help xem lệnh · /login đăng nhập · /exit thoát"));
            print!("\x1b[2A\r\x1b[4C");
        } else {
            print!("Bạn › ");
        }
        out.flush()?;

        let mut line = String::new();
        let read = io::stdin().read_line(&mut line)?;
        if self.rich {
            if read == 0 {
                print!("\n");
            }
            // Xóa gợi ý và vẽ lại cạnh dưới của khung.
            println!("\r\x1b[J╰{rule}╯");
        }
        Ok((read > 0).then_some(line))
    }
}

/// Trạng thái của Veyra AI (chạy qua Claude Code CLI), tài khoản Veyra và ứng dụng MCP.
pub fn connection_status(screen: &Screen) {
    let providers = serde_json::to_value(crate::ai::cli::ai_cli_detect()).unwrap_or_default();
    let claude = providers
        .as_array()
        .and_then(|list| list.iter().find(|item| item["id"] == "claude"));
    match claude {
        Some(item) if item["loggedIn"] == true => screen.status(true, "Veyra AI đã sẵn sàng"),
        Some(item) if item["installed"] == true => screen.status(
            false,
            "Veyra AI chưa sẵn sàng. Chạy `claude` để đăng nhập.",
        ),
        _ => screen.status(false, "Veyra AI chưa sẵn sàng: cần cài Claude Code CLI."),
    }

    let apps = serde_json::to_value(crate::ai::mcp::mcp_list()).unwrap_or_default();
    let enabled = apps.as_array().map_or(0, |list| {
        list.iter()
            .filter(|app| app["enabled"] != Value::Bool(false))
            .count()
    });
    if enabled > 0 {
        screen.status(true, &format!("{enabled} ứng dụng MCP đang bật"));
    }
}

/// Nạp `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` từ `.env` (thư mục hiện tại và hai cấp trên),
/// giống app desktop. Biến đã đặt sẵn được ưu tiên.
pub fn load_google_env() {
    const ALLOWED: [&str; 2] = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
    let Ok(cwd) = std::env::current_dir() else {
        return;
    };
    let Some(text) = cwd
        .ancestors()
        .take(3)
        .find_map(|dir| std::fs::read_to_string(dir.join(".env")).ok())
    else {
        return;
    };
    for line in text.lines() {
        let Some((key, value)) = line.trim().split_once('=') else {
            continue;
        };
        let (key, value) = (key.trim(), value.trim().trim_matches(['"', '\'']).trim());
        if ALLOWED.contains(&key)
            && !value.is_empty()
            && !value.chars().any(char::is_control)
            && std::env::var_os(key).is_none()
        {
            std::env::set_var(key, value);
        }
    }
}

/// Lúc mở chat: hiện tài khoản đã đăng nhập, chưa có thì mở trình duyệt để đăng nhập Google.
pub fn account(screen: &Screen) {
    let identity = crate::identity::status().unwrap_or_default();
    if let Some(email) = identity["user"]["email"].as_str() {
        screen.status(true, &format!("Đã đăng nhập Veyra: {email}"));
    } else if identity["configured"] != true {
        screen.status(
            false,
            "Chưa cấu hình đăng nhập Google (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET).",
        );
    } else if screen.rich {
        sign_in(screen);
    } else {
        screen.status(false, "Chưa đăng nhập Veyra. Gõ /login.");
    }
}

pub fn sign_in(screen: &Screen) {
    println!("Đang mở trình duyệt để đăng nhập Google… (Ctrl+C để bỏ qua)\n");
    match crate::ai::cli::runtime().block_on(sign_in_or_skip()) {
        Some(Ok(user)) => {
            let email = user["email"].as_str().unwrap_or_default();
            screen.status(true, &format!("Đã đăng nhập Veyra: {email}"));
        }
        Some(Err(message)) => screen.status(false, &message),
        None => screen.status(false, "Đã bỏ qua đăng nhập. Gõ /login để thử lại."),
    }
}

pub fn sign_out(screen: &Screen) {
    let result = crate::ai::cli::runtime().block_on(identity("identity_sign_out"));
    match result {
        Ok(_) => screen.status(true, "Đã đăng xuất Veyra."),
        Err(message) => screen.status(false, &message),
    }
}

async fn identity(command: &str) -> Result<Value, String> {
    crate::identity::dispatch(command, Value::Object(Default::default())).await
}

/// Chờ đăng nhập; `None` nếu người dùng bấm Ctrl+C.
async fn sign_in_or_skip() -> Option<Result<Value, String>> {
    // Sau khi tokio bắt Ctrl+C, tín hiệu không còn tự tắt chương trình, nên phải giữ
    // một tác vụ lắng nghe suốt phiên: đang đăng nhập thì bỏ qua, còn lại thì thoát.
    static SKIP: tokio::sync::Notify = tokio::sync::Notify::const_new();
    static SIGNING: AtomicBool = AtomicBool::new(false);
    static LISTENER: Once = Once::new();
    SIGNING.store(true, Ordering::SeqCst);
    LISTENER.call_once(|| {
        tokio::spawn(async {
            while tokio::signal::ctrl_c().await.is_ok() {
                if SIGNING.load(Ordering::SeqCst) {
                    SKIP.notify_waiters();
                } else {
                    println!();
                    std::process::exit(130);
                }
            }
        });
    });
    let result = tokio::select! {
        result = identity("identity_sign_in") => Some(result),
        () = SKIP.notified() => None,
    };
    SIGNING.store(false, Ordering::SeqCst);
    result
}

fn git_branch() -> Option<String> {
    let output = Command::new("git")
        .args(["branch", "--show-current"])
        .stderr(Stdio::null())
        .output()
        .ok()?;
    let branch = String::from_utf8(output.stdout).ok()?.trim().to_owned();
    (output.status.success() && !branch.is_empty()).then_some(branch)
}

fn terminal_width() -> usize {
    Command::new("stty")
        .arg("size")
        .stdin(Stdio::inherit())
        .stderr(Stdio::null())
        .output()
        .ok()
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .and_then(|size| size.split_whitespace().nth(1)?.parse().ok())
        .filter(|width| *width > 0)
        .unwrap_or(80)
}
