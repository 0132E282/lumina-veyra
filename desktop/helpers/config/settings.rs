use serde::Deserialize;
use std::sync::OnceLock;

/// The browser reads the native publishing constraint from the desktop project's preset.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishingLimits {
    pub facebook_post_utf16: usize,
}

pub fn publishing_limits() -> &'static PublishingLimits {
    static PUBLISHING: OnceLock<PublishingLimits> = OnceLock::new();
    PUBLISHING.get_or_init(|| {
        toml::from_str(include_str!("../../configs/publishing.toml")).expect("invalid desktop publishing limits")
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn threads_share_publishing_settings() {
        let on_worker = std::thread::spawn(super::publishing_limits).join().unwrap();
        assert!(std::ptr::eq(super::publishing_limits(), on_worker));
    }
}
