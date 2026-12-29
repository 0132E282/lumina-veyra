//! Per-machine settings and secrets, read at run time from a TOML file that is never committed.
use serde::Deserialize;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::OnceLock,
};

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Local {
    database: Database,
    env: BTreeMap<String, String>,
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Database {
    path: Option<PathBuf>,
}

/// Debug builds read `configs/local.toml` from the source tree first; every build reads `cli.toml` in the app data folder.
fn files() -> Vec<PathBuf> {
    let source = cfg!(debug_assertions)
        .then(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("../../configs/local.toml"));
    let data = dirs::data_dir().map(|dir| dir.join("app.luminaveyra.desktop/cli.toml"));
    source.into_iter().chain(data).collect()
}

fn parse(text: &str) -> Result<Local, String> {
    // The parser error quotes the offending line, which may hold a secret, so it is not passed on.
    toml::from_str(text).map_err(|_| "file cấu hình TOML không hợp lệ".to_owned())
}

fn local() -> &'static Local {
    static LOCAL: OnceLock<Local> = OnceLock::new();
    LOCAL.get_or_init(|| {
        files()
            .iter()
            .find_map(|file| std::fs::read_to_string(file).ok())
            .map(|text| parse(&text).expect("invalid CLI local config"))
            .unwrap_or_default()
    })
}

/// Exports `[env]`; a variable that is already set wins. Call before any thread is started.
pub fn apply_env() {
    for (key, value) in &local().env {
        if !value.is_empty() && std::env::var_os(key).is_none() {
            std::env::set_var(key, value);
        }
    }
}

fn pick(configured: Option<&Path>, default: PathBuf) -> PathBuf {
    configured
        .filter(|path| path.is_absolute())
        .map_or(default, Path::to_path_buf)
}

/// The configured database file, or `default` when none (or a relative one) is configured.
pub fn database_path(default: PathBuf) -> PathBuf {
    pick(local().database.path.as_deref(), default)
}

#[cfg(test)]
mod tests {
    use super::{parse, pick};
    use std::path::{Path, PathBuf};

    #[test]
    fn reads_database_and_env_and_rejects_unknown_tables() {
        let local = parse("[database]\npath = \"/tmp/a.db\"\n[env]\nKEY = \"v\"\n").unwrap();
        assert_eq!(local.database.path, Some(PathBuf::from("/tmp/a.db")));
        assert_eq!(local.env["KEY"], "v");
        assert!(parse("[other]\n").is_err());
    }

    #[test]
    fn only_an_absolute_database_path_replaces_the_default() {
        let default = PathBuf::from("/data/veyra.db");
        assert_eq!(pick(None, default.clone()), default);
        assert_eq!(
            pick(Some(Path::new("relative.db")), default.clone()),
            default
        );
        assert_eq!(
            pick(Some(Path::new("/x/y.db")), default),
            PathBuf::from("/x/y.db")
        );
    }
}
