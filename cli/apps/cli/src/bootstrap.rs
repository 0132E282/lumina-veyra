use lumina_application::linkedin;
use lumina_daemon::routes::commands::command_names;
use lumina_daemon::transport;
use lumina_protocol::SCHEMA_VERSION;
use lumina_tools::system::ping_data;
use lumina_tools::system::platform;
use lumina_tui::terminal_chat;
use serde_json::json;
use std::io;

fn print_ping(json_output: bool) {
    if json_output {
        println!("{}", ping_data());
    } else {
        println!("Lumina {} ({})", env!("CARGO_PKG_VERSION"), platform());
    }
}

fn print_commands(json_output: bool) {
    if json_output {
        println!(
            "{}",
            json!({ "schemaVersion": SCHEMA_VERSION, "commands": command_names() })
        );
    } else {
        for command in command_names() {
            println!("{command}");
        }
    }
}

const CLI_ACTIONS: &[(&str, fn(bool) -> io::Result<()>)] = &[
    ("ping", |json| {
        print_ping(json);
        Ok(())
    }),
    ("commands", |json| {
        print_commands(json);
        Ok(())
    }),
    ("chat", |_| terminal_chat::run()),
    ("serve", |_| transport::jsonl::run()),
    ("serve-http", |_| transport::http::run()),
    ("linkedin-connect", |_| {
        linkedin::connect_from_stdin().map_err(io::Error::other)
    }),
];

fn cli_args() -> (Option<String>, bool) {
    let mut args = std::env::args().skip(1);
    let mut json_output = false;
    let mut command = None;
    for arg in args.by_ref() {
        match arg.as_str() {
            "--json" => json_output = true,
            value if command.is_none() => command = Some(value.to_owned()),
            _ => {
                eprintln!("lumina: đối số không được hỗ trợ");
                std::process::exit(2);
            }
        }
    }
    (command, json_output)
}

pub(crate) fn run() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if matches!(args.first().map(String::as_str), Some("google" | "mcp")) {
        if let Err(error) = crate::google::run(&args) {
            eprintln!("lumina: {error}");
            std::process::exit(1);
        }
        return;
    }
    let (command, json_output) = cli_args();
    let Some((_, run)) = CLI_ACTIONS
        .iter()
        .find(|(name, _)| Some(*name) == command.as_deref())
    else {
        eprintln!("Usage: lumina [--json] <ping|commands|chat|serve|serve-http|google|mcp>");
        std::process::exit(2);
    };
    let result = run(json_output);
    if let Err(error) = result {
        eprintln!("lumina: {error}");
        std::process::exit(1);
    }
}
