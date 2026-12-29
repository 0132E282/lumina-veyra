//! Tên (`og:title`) và ảnh xem trước (`og:image`, dạng data URL) của trang sản phẩm. Chỉ gọi tới các sàn đã biết;
//! trang chặn hoặc không có ảnh thì trả `None`.
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{redirect, Client, Response, Url};
use std::time::Duration;

const PAGES: [&str; 4] = ["lazada.vn", "tiki.vn", "shopee.vn", "chiaki.vn"];
const IMAGES: [&str; 6] = ["slatic.net", "lazcdn.com", "tikicdn.com", "susercontent.com", "chiaki.vn", "lazada.vn"];
const MAX_PAGE: usize = 3 * 1024 * 1024;
const MAX_IMAGE: usize = 2 * 1024 * 1024;

fn allowed(url: &Url, hosts: &[&str]) -> bool {
    url.scheme() == "https"
        && url.host_str().is_some_and(|host| {
            hosts.iter().any(|known| host == *known || host.ends_with(&format!(".{known}")))
        })
}

async fn get(address: &str, hosts: &'static [&'static str]) -> Option<Response> {
    let url = Url::parse(address).ok().filter(|url| allowed(url, hosts))?;
    let policy = redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() < 4 && allowed(attempt.url(), hosts) {
            attempt.follow()
        } else {
            attempt.stop()
        }
    });
    let client = Client::builder().timeout(Duration::from_secs(8)).redirect(policy).build().ok()?;
    let response = client.get(url).header("user-agent", "Mozilla/5.0 (link preview)").send().await.ok()?;
    response.status().is_success().then_some(response)
}

async fn body(mut response: Response, max: usize) -> Option<Vec<u8>> {
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        bytes.extend_from_slice(&chunk);
        if bytes.len() > max {
            return None;
        }
    }
    Some(bytes)
}

fn meta(html: &str, name: &str) -> Option<String> {
    let key = format!("{name}\"");
    let tag = html.split("<meta").skip(1).filter_map(|rest| rest.split('>').next()).find(|tag| tag.contains(&key))?;
    Some(tag.split("content=\"").nth(1)?.split('"').next()?.replace("&quot;", "\"").replace("&amp;", "&"))
}

async fn picture(address: &str) -> Option<String> {
    let address = match address.strip_prefix("//") {
        Some(rest) => format!("https://{rest}"),
        None => address.to_owned(),
    };
    let response = get(&address, &IMAGES).await?;
    let kind = response.headers().get("content-type")?.to_str().ok()?.to_owned();
    if !["image/jpeg", "image/png", "image/webp"].contains(&kind.as_str()) {
        return None;
    }
    Some(format!("data:{kind};base64,{}", STANDARD.encode(body(response, MAX_IMAGE).await?)))
}

#[derive(serde::Serialize)]
pub struct LinkMeta {
    title: Option<String>,
    image: Option<String>,
}

#[tauri::command]
pub async fn link_image(url: String) -> Option<LinkMeta> {
    let page = body(get(&url, &PAGES).await?, MAX_PAGE).await?;
    let html = String::from_utf8_lossy(&page).into_owned();
    let image = match meta(&html, "og:image") {
        Some(address) => picture(&address).await,
        None => None,
    };
    Some(LinkMeta { title: meta(&html, "og:title"), image })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_meta_and_limits_hosts() {
        let html = r#"<meta name="a" content="x"><meta property="og:image" content="//img.lazcdn.com/a.jpg?x=1&amp;y=2"/>"#;
        assert_eq!(meta(html, "og:image").as_deref(), Some("//img.lazcdn.com/a.jpg?x=1&y=2"));
        let url = |value: &str| Url::parse(value).unwrap();
        assert!(allowed(&url("https://www.lazada.vn/p"), &PAGES));
        assert!(!allowed(&url("https://lazada.vn.evil.com/p"), &PAGES));
        assert!(!allowed(&url("http://tiki.vn/p"), &PAGES));
    }
}
