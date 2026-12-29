//! Photos of mail senders. The webview may not load remote images, so they are fetched here and handed over as small data URLs.
//! Two sources, both public: Gravatar (looked up by the hash of the address; a person's own photo when they set one) and the
//! site icon of the sender's domain (for companies). Free-mail domains only use Gravatar. Misses are remembered for the session.
use lumina_storage::sha256_hex;
use std::{collections::HashMap, sync::Mutex, time::Duration};

static CACHE: Mutex<Option<HashMap<String, Option<String>>>> = Mutex::new(None);
const MAX_CACHE: usize = 800;
const MAX_BYTES: usize = 150 * 1024;
const FREE_MAIL: [&str; 12] = [
    "gmail.com",
    "googlemail.com",
    "outlook.com",
    "hotmail.com",
    "live.com",
    "msn.com",
    "yahoo.com",
    "yahoo.com.vn",
    "icloud.com",
    "me.com",
    "proton.me",
    "protonmail.com",
];

/// (gravatar url, favicon url) for an address, or None when it is not a plain address.
pub fn sources(address: &str) -> Option<(String, Option<String>)> {
    let address = address.trim().to_lowercase();
    if !crate::mail::valid_address(&address) {
        return None;
    }
    let domain = address.rsplit_once('@')?.1;
    let gravatar = format!(
        "{}{}?s=192&d=404",
        lumina_config::urls().gravatar_avatar.as_str(),
        sha256_hex(address.as_bytes())
    );
    let favicon = (!FREE_MAIL.contains(&domain) && crate::mail::valid_host(domain)).then(|| {
        format!(
            "{}?domain={domain}&sz=256",
            lumina_config::urls().google_favicon.as_str()
        )
    });
    Some((gravatar, favicon))
}

async fn fetch(client: &reqwest::Client, url: &str) -> Option<String> {
    use base64::Engine;
    let response = client.get(url).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    let kind = response
        .headers()
        .get("content-type")?
        .to_str()
        .ok()?
        .split(';')
        .next()?
        .trim()
        .to_owned();
    if !["image/jpeg", "image/png", "image/webp", "image/gif"].contains(&kind.as_str()) {
        return None;
    }
    let bytes = response.bytes().await.ok()?;
    (!bytes.is_empty() && bytes.len() <= MAX_BYTES).then(|| {
        format!(
            "data:{kind};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        )
    })
}

pub async fn mail_sender_avatar(address: String) -> Result<Option<String>, String> {
    let Some((gravatar, favicon)) = sources(&address) else {
        return Ok(None);
    };
    let key = address.trim().to_lowercase();
    if let Some(hit) = CACHE
        .lock()
        .ok()
        .and_then(|c| c.as_ref().and_then(|m| m.get(&key).cloned()))
    {
        return Ok(hit);
    }
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::limited(2))
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|_| "Không khởi tạo được kết nối.".to_owned())?;
    let mut found = fetch(&client, &gravatar).await;
    if found.is_none() {
        if let Some(url) = favicon {
            found = fetch(&client, &url).await;
        }
    }
    if let Ok(mut cache) = CACHE.lock() {
        let map = cache.get_or_insert_with(HashMap::new);
        if map.len() >= MAX_CACHE {
            map.clear();
        }
        map.insert(key, found.clone());
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::sources;
    #[test]
    fn sources_depend_on_the_domain_and_reject_junk() {
        let (g, f) = sources("Me@Gmail.com").unwrap();
        assert!(
            g.starts_with("https://www.gravatar.com/avatar/")
                && g.ends_with("?s=192&d=404")
                && f.is_none()
        );
        let (_, f) = sources("news@figma.com").unwrap();
        assert_eq!(
            f.as_deref(),
            Some("https://www.google.com/s2/favicons?domain=figma.com&sz=256")
        );
        assert!(sources("not an address").is_none());
        assert!(sources("a@b.com\r\nBcc: x@y.z").is_none());
    }
}
