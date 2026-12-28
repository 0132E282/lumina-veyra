//! Reads a few settings from a `.env` file next to the project (development) so they do not have to be exported by hand.
//! Only the listed keys are accepted and a variable that is already set always wins.

const ALLOWED: [&str; 3] = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "EVERAI_API_KEY"];

/// `KEY=value` lines (comments, blank lines, optional quotes). Returns only allowed keys.
pub fn parse(text: &str) -> Vec<(String, String)> {
    text.lines().filter_map(|line| {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') { return None; }
        let (key, value) = line.split_once('=')?;
        let key = key.trim();
        let value = value.trim().trim_matches(|c| c == '"' || c == '\'').trim();
        (ALLOWED.contains(&key) && !value.is_empty() && !value.chars().any(char::is_control)).then(|| (key.to_owned(), value.to_owned()))
    }).collect()
}

pub fn load() {
    let cwd = std::env::current_dir().ok();
    // App mở từ Finder có thư mục làm việc là "/", nên thêm thư mục dữ liệu của app.
    let data = std::env::var_os("HOME").map(|home| std::path::PathBuf::from(home).join("Library/Application Support/app.luminaveyra.desktop"));
    let near = cwd.iter().flat_map(|dir| dir.ancestors().take(3)).map(std::path::Path::to_path_buf);
    for dir in near.chain(data) {
        let Ok(text) = std::fs::read_to_string(dir.join(".env")) else { continue };
        for (key, value) in parse(&text) { if std::env::var_os(&key).is_none() { std::env::set_var(key, value); } }
        return;
    }
}

#[cfg(test)]
mod tests {
    use super::parse;
    #[test]
    fn reads_only_allowed_keys_and_strips_quotes() {
        let got = parse("# note\nGOOGLE_CLIENT_ID=\"abc.apps.googleusercontent.com\"\nOTHER=1\n  GOOGLE_CLIENT_SECRET = sec  \nEVERAI_API_KEY=\n");
        assert_eq!(got, vec![("GOOGLE_CLIENT_ID".to_owned(), "abc.apps.googleusercontent.com".to_owned()), ("GOOGLE_CLIENT_SECRET".to_owned(), "sec".to_owned())]);
    }
}
