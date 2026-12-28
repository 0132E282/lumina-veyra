/// Redacts bearer tokens, key=value secrets, and user home paths from diagnostic text.
pub fn redact(input: &str) -> String {
    let mut out = Vec::new();
    for word in input.split_inclusive(char::is_whitespace) {
        let w = word.trim_end();
        let tail = &word[w.len()..];
        let lower = w.to_ascii_lowercase();
        let redacted = if let Some((key, _)) = w.split_once('=').filter(|(key, _)| {
            [
                "token",
                "secret",
                "password",
                "key",
                "authorization",
                "api_key",
                "apikey",
                "access_token",
                "refresh_token",
            ]
            .contains(&key.to_ascii_lowercase().as_str())
        }) {
            format!("{key}=<redacted>")
        } else if lower.starts_with("bearer") || w.starts_with("sk-") || w.starts_with("ya29.") {
            "<redacted>".to_owned()
        } else if w.starts_with("/Users/")
            || w.starts_with("/home/")
            || w.to_ascii_lowercase().starts_with("c:\\users\\")
        {
            "<path>".to_owned()
        } else {
            w.to_owned()
        };
        out.push(format!("{redacted}{tail}"));
    }
    out.concat().replace("<redacted> <redacted>", "<redacted>")
}
