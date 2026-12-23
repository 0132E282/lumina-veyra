//! Media transfer gate for providers that fetch media from a public URL. The app never hosts media
//! on its own (no hidden cloud, no tunnel): URLs pointing at this machine/private networks are rejected.
//! Temp transfer files are cleaned by TTL.

use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime};

#[derive(Debug, PartialEq, Eq)]
pub enum UrlIssue {
    NotHttps,
    /// localhost, loopback, private/link-local or non-FQDN host: unreachable by a provider.
    NotPublic,
    Malformed,
}

pub fn check_public_media_url(url: &str) -> Result<(), UrlIssue> {
    let rest = if let Some(r) = url.strip_prefix("https://") {
        r
    } else if url.starts_with("http://") {
        let host_part = &url[7..];
        // Plain http to a local host is reported as NotPublic (the more useful reason).
        return if host_is_public(host_part) { Err(UrlIssue::NotHttps) } else { Err(UrlIssue::NotPublic) };
    } else {
        return Err(UrlIssue::Malformed);
    };
    if rest.contains(['@', ' ', '\\']) {
        return Err(UrlIssue::Malformed); // userinfo / spaces: ambiguous host parsing
    }
    if host_is_public(rest) { Ok(()) } else { Err(UrlIssue::NotPublic) }
}

fn host_is_public(after_scheme: &str) -> bool {
    let authority = after_scheme.split(['/', '?', '#']).next().unwrap_or("");
    let host = if authority.starts_with('[') { return false } else { authority.split(':').next().unwrap_or("") }.to_ascii_lowercase();
    if host.is_empty() || host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local") || host.ends_with(".internal") || !host.contains('.') {
        return false;
    }
    if let Some(octets) = parse_ipv4(&host) {
        let [a, b, ..] = octets;
        return !(a == 10 || a == 127 || a == 0 || (a == 172 && (16..=31).contains(&b)) || (a == 192 && b == 168) || (a == 169 && b == 254) || a >= 224);
    }
    true
}

fn parse_ipv4(h: &str) -> Option<[u8; 4]> {
    let p: Vec<&str> = h.split('.').collect();
    if p.len() != 4 { return None }
    let mut o = [0u8; 4];
    for (i, s) in p.iter().enumerate() { o[i] = s.parse().ok()? }
    Some(o)
}

/// Removes regular files in `dir` older than `ttl`. Returns the count removed. Never recurses or follows links.
pub fn cleanup_ttl(dir: &Path, ttl: Duration, now: SystemTime) -> std::io::Result<usize> {
    let mut n = 0;
    for e in fs::read_dir(dir)? {
        let e = e?;
        let meta = fs::symlink_metadata(e.path())?;
        if !meta.is_file() { continue }
        if now.duration_since(meta.modified()?).map(|a| a > ttl).unwrap_or(false) {
            fs::remove_file(e.path())?;
            n += 1;
        }
    }
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_private_and_odd_urls_are_rejected() {
        for u in ["http://localhost:8000/a.mp4", "https://localhost/a", "https://127.0.0.1/a", "https://192.168.1.5/a", "https://10.0.0.2/a", "https://172.20.1.1/a", "https://169.254.1.1/a", "https://nas/a", "https://x.local/a", "https://[::1]/a"] {
            assert_eq!(check_public_media_url(u), Err(UrlIssue::NotPublic), "{u}");
        }
        assert_eq!(check_public_media_url("https://user@evil.com/a"), Err(UrlIssue::Malformed));
        assert_eq!(check_public_media_url("ftp://x.com/a"), Err(UrlIssue::Malformed));
        assert_eq!(check_public_media_url("http://cdn.example.com/a"), Err(UrlIssue::NotHttps));
        assert!(check_public_media_url("https://cdn.example.com/a.mp4").is_ok());
        assert!(check_public_media_url("https://8.8.8.8/a").is_ok());
    }

    #[test]
    fn ttl_cleanup_removes_only_old_files() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("old"), b"x").unwrap();
        fs::create_dir(d.path().join("sub")).unwrap();
        let future = SystemTime::now() + Duration::from_secs(7200);
        assert_eq!(cleanup_ttl(d.path(), Duration::from_secs(3600), SystemTime::now()).unwrap(), 0);
        assert_eq!(cleanup_ttl(d.path(), Duration::from_secs(3600), future).unwrap(), 1);
        assert!(d.path().join("sub").exists());
    }
}
