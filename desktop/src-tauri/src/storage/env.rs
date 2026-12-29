//! Reads a few settings from a git-ignored TOML file so they do not have to be exported by hand.
//! Only the listed keys are accepted and a variable that is already set always wins.
use std::path::PathBuf;

const ALLOWED: [&str; 1] = ["EVERAI_API_KEY"];

/// The `[env]` table. A file that is not valid TOML yields nothing.
pub fn parse(text: &str) -> Vec<(String, String)> {
    let Ok(file) = toml::from_str::<toml::Table>(text) else {
        return Vec::new();
    };
    let Some(env) = file.get("env").and_then(toml::Value::as_table) else {
        return Vec::new();
    };
    ALLOWED
        .iter()
        .filter_map(|key| {
            let value = env.get(*key)?.as_str()?.trim();
            (!value.is_empty() && !value.chars().any(char::is_control))
                .then(|| ((*key).to_owned(), value.to_owned()))
        })
        .collect()
}

pub fn load() {
    let text = files()
        .iter()
        .find_map(|file| std::fs::read_to_string(file).ok());
    for (key, value) in text.as_deref().map(parse).unwrap_or_default() {
        if std::env::var_os(&key).is_none() {
            std::env::set_var(key, value);
        }
    }
}

/// Debug builds read `desktop/configs/local.toml` first; every build reads `desktop.toml` in the app data folder.
fn files() -> Vec<PathBuf> {
    let source = cfg!(debug_assertions)
        .then(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../configs/local.toml"));
    let data = dirs::data_dir().map(|dir| dir.join("app.luminaveyra.desktop/desktop.toml"));
    source.into_iter().chain(data).collect()
}

#[cfg(test)]
mod tests {
    use super::parse;
    #[test]
    fn reads_only_allowed_keys_of_the_env_table() {
        let got = parse("[env]\nEVERAI_API_KEY = \" key \"\nGOOGLE_CLIENT_ID = \"abc\"\n");
        assert_eq!(got, vec![("EVERAI_API_KEY".to_owned(), "key".to_owned())]);
        assert!(parse("[env]\nEVERAI_API_KEY = \"\"\n").is_empty());
        assert!(parse("EVERAI_API_KEY=abc").is_empty());
    }
}
