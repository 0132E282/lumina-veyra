//! Instagram professional publishing gate (pure). Only professional accounts may publish; the provider
//! requires a publicly reachable media URL, which this app must not fabricate by hosting media itself.
use lumina_veyra_media::transfer::{check_public_media_url, UrlIssue};

#[derive(Debug, PartialEq, Eq)]
pub enum IgIssue {
    NotProfessional,
    MediaUrl(UrlIssue),
    ContainerExpired,
}

pub fn precheck(is_professional: bool, media_url: &str) -> Vec<IgIssue> {
    let mut v = vec![];
    if !is_professional { v.push(IgIssue::NotProfessional) }
    if let Err(u) = check_public_media_url(media_url) { v.push(IgIssue::MediaUrl(u)) }
    v
}

/// A created container is only usable until it expires; an expired one must be re-created, never published.
pub fn container_usable(created_ms: i64, now_ms: i64, ttl_ms: i64) -> Result<(), IgIssue> {
    if now_ms - created_ms > ttl_ms { Err(IgIssue::ContainerExpired) } else { Ok(()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn non_professional_localhost_and_expired_are_blocked() {
        assert_eq!(precheck(false, "https://cdn.example.com/a.mp4"), vec![IgIssue::NotProfessional]);
        assert_eq!(precheck(true, "http://localhost:8080/a.mp4"), vec![IgIssue::MediaUrl(UrlIssue::NotPublic)]);
        assert!(precheck(true, "https://cdn.example.com/a.mp4").is_empty());
        assert_eq!(container_usable(0, 10_000, 5_000), Err(IgIssue::ContainerExpired));
        assert!(container_usable(0, 1_000, 5_000).is_ok());
    }
}
