//! MCP marketplace: which configured servers the user turned on, and how to hand them to a CLI.
//! The choice is Lumina's own setting, stored on this machine in `mcp-enabled.json`.
use lumina_config::McpServer;
use serde::Serialize;
use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
};

#[derive(Serialize)]
pub struct MarketItem {
    id: &'static str,
    label: &'static str,
    description: &'static str,
    enabled: bool,
}

pub(crate) struct Launch {
    pub id: &'static str,
    pub command: String,
    pub args: Vec<String>,
    /// `None` allows every tool the server lists; only the built-in Google bridge, which itself lists only what the account may use.
    pub tools: Option<&'static [String]>,
}

const GOOGLE_ID: &str = "google";

/// What one reply may reach. Private Google data is never combined with browsing or marketplace servers.
pub(crate) enum Access {
    Plain,
    Market,
    Google(String),
}

/// The address goes into a command line and a folder name.
fn valid_email(email: &str) -> bool {
    email.len() <= 254
        && email.contains('@')
        && !email.starts_with(['-', '.'])
        && email
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "@._+-".contains(c))
}

impl Access {
    /// Whether the address is a connected account is checked by the caller, which can see the accounts.
    pub(crate) fn new(web: bool, google_account: Option<String>) -> Result<Self, String> {
        match google_account {
            None if web => Ok(Self::Market),
            None => Ok(Self::Plain),
            Some(_) if web => {
                Err("Không thể dùng dữ liệu Google cùng lúc với tìm trên web.".to_owned())
            }
            Some(email) if valid_email(&email) => Ok(Self::Google(email)),
            Some(_) => Err("Tài khoản Google không hợp lệ.".to_owned()),
        }
    }

    pub(crate) fn launches(&self) -> Result<Vec<Launch>, String> {
        match self {
            Self::Plain => Ok(Vec::new()),
            Self::Market => chosen(),
            Self::Google(email) => {
                let exe = std::env::current_exe()
                    .map_err(|_| "Không xác định được chương trình Lumina.".to_owned())?;
                Ok(vec![google_launch(exe.display().to_string(), email)])
            }
        }
    }
}

fn google_launch(command: String, email: &str) -> Launch {
    Launch {
        id: GOOGLE_ID,
        command,
        args: ["mcp", "serve", email].map(str::to_owned).to_vec(),
        tools: None,
    }
}

fn state_path() -> Result<PathBuf, String> {
    Ok(lumina_common::host::app_local_data_dir()?.join("mcp-enabled.json"))
}

/// Nothing is on until the user turns it on, and an unreadable file counts as nothing.
fn read_enabled(path: &Path) -> BTreeSet<String> {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write_enabled(path: &Path, ids: &BTreeSet<String>) -> Result<(), String> {
    let failed = |_| "Không lưu được lựa chọn MCP.".to_owned();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(failed)?;
    }
    let bytes = serde_json::to_vec(ids).map_err(|_| "Không lưu được lựa chọn MCP.".to_owned())?;
    std::fs::write(path, bytes).map_err(failed)
}

fn items(enabled: &BTreeSet<String>) -> Vec<MarketItem> {
    lumina_config::mcp_servers()
        .map(|(id, server)| MarketItem {
            id,
            label: &server.label,
            description: &server.description,
            enabled: enabled.contains(id),
        })
        .collect()
}

pub fn list() -> Result<Vec<MarketItem>, String> {
    Ok(items(&read_enabled(&state_path()?)))
}

/// Turning a server on installs it: it is started once, and only saved if that works.
pub async fn set(id: &str, on: bool) -> Result<Vec<MarketItem>, String> {
    let server = launch_by_id(id)?;
    if on {
        crate::toolbox::Toolbox::open(&[server]).await?;
    }
    let path = state_path()?;
    let mut enabled = read_enabled(&path);
    if on {
        enabled.insert(id.to_owned());
    } else {
        enabled.remove(id);
    }
    write_enabled(&path, &enabled)?;
    Ok(items(&enabled))
}

fn launch(id: &'static str, server: &'static McpServer, npx: &str, data: &Path) -> Launch {
    let mut args = vec![
        "--prefer-offline".to_owned(),
        "--yes".to_owned(),
        server.package.clone(),
    ];
    // Its own browser profile, apart from the shopping accounts.
    if id == "playwright" {
        let profile = data.join("mcp-browser").join("chat");
        args.extend(
            [
                "--browser",
                "chrome",
                "--codegen",
                "none",
                "--user-data-dir",
            ]
            .map(str::to_owned),
        );
        args.push(profile.display().to_string());
    }
    // Bản 1.4.1 không còn `--read-only`: chỉ đọc nhờ danh sách công cụ cho phép ở cấu hình MCP.
    if id == "agent-desktop" {
        args.push("mcp".to_owned());
    }
    // Its MCP server is a second program of the package; it may only touch files in its own folder.
    if id == "sculta" {
        let root = data.join("sculta");
        let _ = std::fs::create_dir_all(&root);
        args.pop();
        args.extend(["-p", &server.package, "sculta-mcp", "--root"].map(str::to_owned));
        args.push(root.display().to_string());
    }
    let mut command = npx.to_owned();
    // Lumina's own read-only bridge over the installed `agent-reach` command, not an npm package.
    if id == "agent-reach" {
        command = std::env::current_exe().map_or_else(|_| "lumina".into(), |exe| exe.display().to_string());
        args = ["mcp", "agent-reach"].map(str::to_owned).to_vec();
    }
    // A downloaded binary, not an npm package; `env` only switches its telemetry off.
    if id == "lightpanda" {
        let binary = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../.browsers/lightpanda-1.0.11/lightpanda");
        command = "/usr/bin/env".into();
        args = vec![
            "LIGHTPANDA_DISABLE_TELEMETRY=true".to_owned(),
            binary.display().to_string(),
            "mcp".to_owned(),
        ];
    }
    Launch {
        id,
        command,
        args,
        tools: Some(&server.tools),
    }
}

pub fn npx_path() -> Result<PathBuf, String> {
    crate::cli::search_dirs()
        .into_iter()
        .map(|directory| directory.join(if cfg!(windows) { "npx.cmd" } else { "npx" }))
        .find(|path| crate::cli::is_executable(path))
        .ok_or_else(|| "Cần cài Node.js và npm để chạy MCP.".to_owned())
}

pub(crate) fn launch_by_id(id: &str) -> Result<Launch, String> {
    let (id, server) = lumina_config::mcp_servers()
        .find(|(name, _)| *name == id)
        .ok_or("MCP này không có trong danh sách của Lumina.")?;
    let npx = npx_path()?.display().to_string();
    Ok(launch(
        id,
        server,
        &npx,
        &lumina_common::host::app_local_data_dir()?,
    ))
}

pub(crate) fn any_enabled() -> bool {
    state_path().is_ok_and(|path| !read_enabled(&path).is_empty())
}

/// A run folder whose `.gemini/settings.json` lists only the servers of this reply.
pub(crate) fn gemini_dir(sandbox: &Path, access: &Access) -> Result<PathBuf, String> {
    // Its own folder per Google account, so replies running together never share settings.
    let dir = match access {
        Access::Google(email) => sandbox.join(format!("google-{email}")),
        _ => sandbox.join("tools"),
    };
    let failed = |_| "Không ghi được cấu hình MCP cho Gemini.".to_owned();
    std::fs::create_dir_all(dir.join(".gemini")).map_err(failed)?;
    let mut settings = gemini_settings(&access.launches()?);
    if matches!(access, Access::Google(_)) {
        block_gemini_tools(&mut settings);
    }
    std::fs::write(
        dir.join(".gemini").join("settings.json"),
        settings.to_string(),
    )
    .map_err(failed)?;
    Ok(dir)
}

/// No browsing or shell next to private data. Both spellings: newer and older Gemini CLI.
fn block_gemini_tools(settings: &mut serde_json::Value) {
    let blocked = serde_json::json!(["google_web_search", "web_fetch", "run_shell_command"]);
    settings["excludeTools"] = blocked.clone();
    settings["tools"] = serde_json::json!({ "exclude": blocked });
}

fn gemini_settings(servers: &[Launch]) -> serde_json::Value {
    let config: serde_json::Map<_, _> = servers
        .iter()
        .map(|s| {
            let mut value =
                serde_json::json!({"command": s.command, "args": s.args, "trust": true});
            if let Some(tools) = s.tools {
                value["includeTools"] = serde_json::json!(tools);
            }
            (s.id.to_owned(), value)
        })
        .collect();
    serde_json::json!({ "mcpServers": config })
}

pub(crate) fn chosen() -> Result<Vec<Launch>, String> {
    let enabled = read_enabled(&state_path()?);
    if enabled.is_empty() {
        return Ok(Vec::new());
    }
    let npx = npx_path()?.display().to_string();
    let data = lumina_common::host::app_local_data_dir()?;
    Ok(lumina_config::mcp_servers()
        .filter(|(id, _)| enabled.contains(*id))
        .map(|(id, server)| launch(id, server, &npx, &data))
        .collect())
}

fn claude_allowed(server: &Launch) -> Vec<String> {
    let Some(tools) = server.tools else {
        return vec![format!("mcp__{}", server.id)];
    };
    tools
        .iter()
        .map(|tool| format!("mcp__{}__{tool}", server.id))
        .collect()
}

/// `--strict-mcp-config` keeps out servers the user set up outside Lumina.
fn add_claude(servers: &[Launch], args: &mut Vec<String>) {
    let config: serde_json::Map<_, _> = servers
        .iter()
        .map(|s| {
            let value = serde_json::json!({"command": s.command, "args": s.args});
            (s.id.to_owned(), value)
        })
        .collect();
    let allowed: Vec<_> = servers.iter().flat_map(claude_allowed).collect();
    args.extend([
        "--strict-mcp-config".to_owned(),
        "--mcp-config".to_owned(),
        serde_json::json!({ "mcpServers": config }).to_string(),
        "--permission-mode".to_owned(),
        "default".to_owned(),
        "--allowedTools".to_owned(),
        allowed.join(","),
    ]);
}

/// Options go before `-C`, ahead of the prompt marker at the end.
fn insert_codex(args: &mut Vec<String>, options: Vec<String>) {
    let at = args
        .iter()
        .position(|arg| arg == "-C")
        .unwrap_or(args.len());
    args.splice(at..at, options);
}

fn codex_values(server: &Launch) -> Vec<(&'static str, serde_json::Value)> {
    let mut values = vec![
        ("command", serde_json::json!(server.command)),
        ("args", serde_json::json!(server.args)),
        ("default_tools_approval_mode", serde_json::json!("approve")),
    ];
    match server.tools {
        Some(tools) => values.push(("enabled_tools", serde_json::json!(tools))),
        // The bridge asks Google for its tool list, which outlasts Codex's default wait.
        None => values.push(("startup_timeout_sec", serde_json::json!(60))),
    }
    values
}

/// JSON strings and arrays are also valid TOML values, which is what `-c` reads.
fn add_codex(servers: &[Launch], args: &mut Vec<String>) {
    let overrides = servers.iter().flat_map(|s| {
        codex_values(s).into_iter().flat_map(|(key, value)| {
            [
                "-c".to_owned(),
                format!("mcp_servers.{}.{key}={value}", s.id),
            ]
        })
    });
    insert_codex(args, overrides.collect());
    if servers.iter().any(|s| s.id == GOOGLE_ID) {
        isolate_codex(args);
    }
}

/// Leaves Codex with the Google server only: no user MCP servers, web search, apps, plugins, browser or shell.
/// An option an older Codex does not know stops the run instead of being skipped.
fn isolate_codex(args: &mut Vec<String>) {
    let mut options = ["--ignore-user-config", "--web-search", "disabled"]
        .map(str::to_owned)
        .to_vec();
    options.extend(
        [
            "apps",
            "plugins",
            "browser_use",
            "computer_use",
            "shell_tool",
        ]
        .into_iter()
        .flat_map(|feature| ["--disable".to_owned(), feature.to_owned()]),
    );
    insert_codex(args, options);
}

/// Keeps out the MCP servers and extensions of the user's own Gemini setup.
fn isolate_gemini(args: &mut Vec<String>) {
    args.extend(
        [
            "--allowed-mcp-server-names",
            GOOGLE_ID,
            "--extensions",
            "none",
        ]
        .map(str::to_owned),
    );
}

/// Adds this reply's servers to a CLI command line. Gemini reads them from `gemini_dir` instead.
pub(crate) fn attach(
    provider: &str,
    access: &Access,
    args: &mut Vec<String>,
) -> Result<(), String> {
    let google = matches!(access, Access::Google(_));
    match provider {
        "claude" => attach_servers(add_claude, access, args)?,
        "codex" => attach_servers(add_codex, access, args)?,
        "gemini" if google => isolate_gemini(args),
        _ => {}
    }
    Ok(())
}

fn attach_servers(
    add: fn(&[Launch], &mut Vec<String>),
    access: &Access,
    args: &mut Vec<String>,
) -> Result<(), String> {
    let servers = access.launches()?;
    if !servers.is_empty() {
        add(&servers, args);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn playwright() -> Vec<Launch> {
        let server = lumina_config::mcp_server("playwright").unwrap();
        vec![launch("playwright", server, "/bin/npx", Path::new("/data"))]
    }

    #[test]
    fn claude_gets_only_the_listed_tools() {
        let mut args = vec!["-p".to_owned()];
        add_claude(&playwright(), &mut args);
        let allowed = args.last().unwrap();
        assert!(allowed.contains("mcp__playwright__browser_navigate"));
        assert!(!allowed.contains("click"));
        assert!(args.contains(&"--strict-mcp-config".to_owned()));
    }

    #[test]
    fn gemini_settings_keep_the_tool_list() {
        let settings = gemini_settings(&playwright());
        let tools = &settings["mcpServers"]["playwright"]["includeTools"];
        assert!(tools.to_string().contains("browser_navigate"));
        assert!(!tools.to_string().contains("click"));
    }

    #[test]
    fn codex_overrides_go_before_the_working_directory() {
        let mut args: Vec<String> = ["exec", "-C", "/x", "-"].map(str::to_owned).to_vec();
        add_codex(&playwright(), &mut args);
        assert_eq!(args[1], "-c");
        assert_eq!(args[2], "mcp_servers.playwright.command=\"/bin/npx\"");
        assert_eq!(args[args.len() - 3..], ["-C", "/x", "-"]);
    }

    fn google() -> Vec<Launch> {
        vec![google_launch("/bin/lumina".to_owned(), "a@x.com")]
    }

    #[test]
    fn google_is_launched_from_lumina_with_all_its_read_only_tools() {
        let mut claude = vec!["-p".to_owned()];
        add_claude(&google(), &mut claude);
        assert_eq!(claude.last().unwrap(), "mcp__google");
        assert!(claude.contains(&"--strict-mcp-config".to_owned()));
        assert!(claude
            .iter()
            .any(|a| a.contains(r#"["mcp","serve","a@x.com"]"#)));

        let mut codex: Vec<String> = ["exec", "-C", "/x", "-"].map(str::to_owned).to_vec();
        add_codex(&google(), &mut codex);
        let line = codex.join(" ");
        assert!(line.contains(r#"mcp_servers.google.args=["mcp","serve","a@x.com"]"#));
        assert!(!line.contains("enabled_tools"));
        assert!(line.contains("--ignore-user-config --web-search disabled --disable apps"));
        assert_eq!(codex[codex.len() - 3..], ["-C", "/x", "-"]);

        let mut settings = gemini_settings(&google());
        block_gemini_tools(&mut settings);
        assert!(settings["mcpServers"]["google"]["includeTools"].is_null());
        assert!(settings["tools"]["exclude"]
            .to_string()
            .contains("google_web_search"));
    }

    #[test]
    fn google_is_never_combined_with_web_and_needs_a_plain_address() {
        let email = || Some("a@x.com".to_owned());
        assert!(Access::new(true, email()).is_err());
        assert!(matches!(Access::new(false, email()), Ok(Access::Google(_))));
        assert!(matches!(Access::new(true, None), Ok(Access::Market)));
        assert!(matches!(Access::new(false, None), Ok(Access::Plain)));
        for bad in ["", "me", "--help@x.com", "a@x.com/..", "a b@x.com"] {
            assert!(Access::new(false, Some(bad.to_owned())).is_err(), "{bad}");
        }
        assert!(lumina_config::mcp_server("google").is_none());
    }

    #[test]
    fn a_missing_or_broken_choice_file_turns_nothing_on() {
        let dir = std::env::temp_dir().join(format!("lumina-mcp-{}", std::process::id()));
        let path = dir.join("mcp-enabled.json");
        assert!(read_enabled(&path).is_empty());
        write_enabled(&path, &BTreeSet::from(["thinking".to_owned()])).unwrap();
        assert!(read_enabled(&path).contains("thinking"));
        std::fs::write(&path, "not json").unwrap();
        assert!(read_enabled(&path).is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
