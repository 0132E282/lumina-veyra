//! Notification privacy policy (pure). Decides whether and what to show; it never sends anything.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Preview {
    Full,
    SenderOnly,
    Hidden,
}

#[derive(Debug, Clone)]
pub struct NotificationPolicy {
    pub do_not_disturb: bool,
    pub muted_accounts: Vec<String>,
    pub preview: Preview,
    /// When the app lock is engaged no content may appear on screen.
    pub app_locked: bool,
}

impl Default for NotificationPolicy {
    fn default() -> Self {
        // Privacy-first default: no body preview.
        Self { do_not_disturb: false, muted_accounts: vec![], preview: Preview::SenderOnly, app_locked: false }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct Rendered {
    pub title: String,
    pub body: String,
}

pub fn render(p: &NotificationPolicy, account_id: &str, sender: &str, text: &str) -> Option<Rendered> {
    if p.do_not_disturb || p.muted_accounts.iter().any(|a| a == account_id) {
        return None;
    }
    let generic = || Rendered { title: "Lumina Veyra".into(), body: "Có tin nhắn mới".into() };
    if p.app_locked {
        return Some(generic());
    }
    Some(match p.preview {
        Preview::Full => Rendered { title: sender.to_owned(), body: text.chars().take(120).collect() },
        Preview::SenderOnly => Rendered { title: sender.to_owned(), body: "Tin nhắn mới".into() },
        Preview::Hidden => generic(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dnd_mute_lock_and_preview_levels() {
        let mut p = NotificationPolicy::default();
        assert_eq!(render(&p, "a", "An", "secret body").unwrap().body, "Tin nhắn mới", "default hides the body");
        p.preview = Preview::Full;
        assert_eq!(render(&p, "a", "An", "hello").unwrap().body, "hello");
        p.app_locked = true;
        let r = render(&p, "a", "An", "hello").unwrap();
        assert!(!r.title.contains("An") && !r.body.contains("hello"), "locked app leaks nothing");
        p.app_locked = false;
        p.muted_accounts = vec!["a".into()];
        assert!(render(&p, "a", "An", "x").is_none());
        assert!(render(&p, "b", "An", "x").is_some());
        p.do_not_disturb = true;
        assert!(render(&p, "b", "An", "x").is_none());
    }
}
