//! Several Claude or Codex sign-ins on one machine. `default` is the CLI's own folder (shared with its IDE);
//! every other account is a numbered folder the CLI is pointed at.
use std::path::{Path, PathBuf};
use std::process::Command;

pub(crate) const DEFAULT: &str = "default";

/// The folder name and the environment variable of a CLI that supports separate sign-ins.
fn kind(provider: &str) -> Option<(&'static str, &'static str)> {
    match provider {
        "claude" => Some(("claude", "CLAUDE_CONFIG_DIR")),
        "codex" => Some(("codex", "CODEX_HOME")),
        _ => None,
    }
}

fn root(provider: &str) -> Result<PathBuf, String> {
    let (name, _) = kind(provider).ok_or("Nhà cung cấp này không hỗ trợ nhiều tài khoản.")?;
    Ok(lumina_common::host::app_local_data_dir()?
        .join("cli-accounts")
        .join(name))
}

fn number(id: &str) -> Option<u32> {
    id.parse().ok().filter(|_| !id.starts_with('+'))
}

/// `default` first, then the added accounts in the order they were added.
fn ids_in(root: &Path) -> Vec<String> {
    let mut numbers: Vec<u32> = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .filter_map(|entry| number(entry.ok()?.file_name().to_str()?))
        .collect();
    numbers.sort_unstable();
    std::iter::once(DEFAULT.to_owned())
        .chain(numbers.iter().map(u32::to_string))
        .collect()
}

fn active_in(root: &Path) -> String {
    let saved = std::fs::read_to_string(root.join("active")).unwrap_or_default();
    ids_in(root)
        .into_iter()
        .find(|id| *id == saved.trim())
        .unwrap_or_else(|| DEFAULT.to_owned())
}

pub(crate) fn ids(provider: &str) -> Result<Vec<String>, String> {
    Ok(ids_in(&root(provider)?))
}

pub(crate) fn active(provider: &str) -> String {
    root(provider).map_or_else(|_| DEFAULT.to_owned(), |root| active_in(&root))
}

pub(crate) fn select(provider: &str, id: &str) -> Result<(), String> {
    let root = root(provider)?;
    if !ids_in(&root).iter().any(|known| known == id) {
        return Err("Không có tài khoản này.".to_owned());
    }
    std::fs::create_dir_all(&root)
        .and_then(|()| std::fs::write(root.join("active"), id))
        .map_err(|_| "Không lưu được tài khoản đang dùng.".to_owned())
}

/// Creates an empty account folder and makes it the one in use.
pub(crate) fn add(provider: &str) -> Result<(), String> {
    let root = root(provider)?;
    let next = ids_in(&root).iter().filter_map(|id| number(id)).max();
    let id = next.map_or(2, |last| last + 1).to_string();
    std::fs::create_dir_all(root.join(&id)).map_err(|_| "Không tạo được tài khoản mới.")?;
    select(provider, &id)
}

/// Deletes an added account's folder. The default folder belongs to the CLI and stays.
pub(crate) fn remove(provider: &str, id: &str) -> Result<(), String> {
    if number(id).is_none() {
        return Ok(());
    }
    std::fs::remove_dir_all(root(provider)?.join(id))
        .map_err(|_| "Không xóa được tài khoản.".to_owned())
}

/// Points a spawned `claude` or `codex` at one account.
pub(crate) fn apply(command: &mut Command, binary: &Path, id: &str) {
    let provider = binary.file_stem().and_then(|name| name.to_str());
    let Some((provider, variable)) = provider.and_then(kind) else {
        return;
    };
    if let (Some(_), Ok(root)) = (number(id), root(provider)) {
        command.env(variable, root.join(id));
    }
}

#[test]
fn accounts_list_default_first_and_ignore_other_entries() {
    let root = std::env::temp_dir().join(format!("lumina-accounts-{}", std::process::id()));
    for name in ["10", "2", "notes"] {
        std::fs::create_dir_all(root.join(name)).unwrap();
    }
    assert_eq!(ids_in(&root), ["default", "2", "10"]);
    assert_eq!(active_in(&root), "default");
    std::fs::write(root.join("active"), "10\n").unwrap();
    assert_eq!(active_in(&root), "10");
    std::fs::remove_dir_all(root).unwrap();
}
