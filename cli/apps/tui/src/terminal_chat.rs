use crate::tui;
use lumina_providers as ai;
use std::{
    io::{self, Write},
    sync::atomic::{AtomicU64, Ordering},
    thread,
    time::Duration,
};

#[derive(Clone)]
struct ChatTurn {
    role: &'static str,
    text: String,
}

const CHAT_CONTEXT_LIMIT: usize = 18_000;

fn chat_prompt(history: &[ChatTurn], current: &str) -> String {
    if current.chars().count() >= CHAT_CONTEXT_LIMIT {
        return current.to_owned();
    }

    let mut context = String::new();
    let mut context_chars = 0;
    for turn in history.iter().rev() {
        let entry = format!("{}: {}\n", turn.role, turn.text);
        let entry_chars = entry.chars().count();
        if context_chars + entry_chars + current.chars().count() + 32 > CHAT_CONTEXT_LIMIT {
            break;
        }
        context.insert_str(0, &entry);
        context_chars += entry_chars;
    }

    if context.is_empty() {
        current.to_owned()
    } else {
        format!("Lịch sử gần đây:\n{context}\nTin nhắn mới: {current}")
    }
}

fn show_chat_delta(text: &str, shown_chars: &mut usize) -> Result<(), String> {
    let char_count = text.chars().count();
    if char_count > *shown_chars {
        print!("{}", text.chars().skip(*shown_chars).collect::<String>());
        io::stdout().flush().map_err(|error| error.to_string())?;
        *shown_chars = char_count;
    }
    Ok(())
}

fn chat_turn(prompt: &str) -> Result<String, String> {
    static NEXT_JOB: AtomicU64 = AtomicU64::new(1);
    let job_id = format!(
        "lumina-{}-{}",
        std::process::id(),
        NEXT_JOB.fetch_add(1, Ordering::Relaxed)
    );
    ai::cli::ai_cli_start_backend(
        job_id.clone(),
        "claude".to_owned(),
        "default".to_owned(),
        None,
        prompt.to_owned(),
        None,
        None,
        None,
    )
    .map_err(|message| {
        format!(
            "{message}\nKiểm tra Claude Code CLI đã được cài và đăng nhập bằng `claude`, rồi thử lại."
        )
    })?;

    let mut shown_chars = 0;
    loop {
        let result = ai::cli::ai_cli_poll(job_id.clone())?;
        let state =
            serde_json::to_value(result).map_err(|_| "Không đọc được phản hồi AI.".to_owned())?;
        let text = state["text"].as_str().unwrap_or_default();
        show_chat_delta(text, &mut shown_chars)?;
        match state["status"].as_str().unwrap_or_default() {
            "done" => {
                if !text.is_empty() {
                    println!();
                }
                return Ok(text.to_owned());
            }
            "error" => {
                return Err(state["error"]
                    .as_str()
                    .unwrap_or("Yêu cầu AI thất bại.")
                    .to_owned())
            }
            "cancelled" => return Err("Đã dừng yêu cầu AI.".to_owned()),
            _ => thread::sleep(Duration::from_millis(250)),
        }
    }
}

const CHAT_ACTIONS: &[(&str, fn(&tui::Screen))] = &[
    ("/help", |_| {
        println!("Nhập tin nhắn để trò chuyện. Lệnh: /help, /login, /logout, /exit, /quit.\n")
    }),
    ("/login", tui::sign_in),
    ("/logout", tui::sign_out),
    ("", |_| {}),
];

pub fn run() -> io::Result<()> {
    let screen = tui::Screen::detect();
    screen.welcome();
    tui::connection_status(&screen);
    tui::account(&screen);
    screen.location();
    let mut history: Vec<ChatTurn> = Vec::new();
    loop {
        let Some(line) = screen.read_input()? else {
            println!("\nĐã đóng Lumina Veyra AI.");
            return Ok(());
        };
        let input = line.trim();
        if matches!(input, "/exit" | "/quit") {
            println!("Đã đóng Lumina Veyra AI.");
            return Ok(());
        }
        if let Some((_, handle)) = CHAT_ACTIONS.iter().find(|(name, _)| *name == input) {
            handle(&screen);
            continue;
        }

        let prompt = chat_prompt(&history, input);
        print!("Veyra › ");
        io::stdout().flush()?;
        match chat_turn(&prompt) {
            Ok(reply) => {
                history.push(ChatTurn {
                    role: "Bạn",
                    text: input.to_owned(),
                });
                history.push(ChatTurn {
                    role: "Veyra",
                    text: reply,
                });
            }
            Err(message) => eprintln!("\nVeyra › Lỗi: {message}"),
        }
        println!();
    }
}
