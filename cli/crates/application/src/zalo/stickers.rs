// Kho sticker: đọc một bộ công khai trên stickers.zaloapp.com theo link người dùng dán.
use serde_json::{json, Value};
use std::io::Write;

/** Nhận cả link đầy đủ lẫn riêng mã bộ; chỉ lấy mã rồi tự dựng địa chỉ. */
pub fn pack_id(link: &str) -> Option<&str> {
    let link = link.trim();
    let id = match link.split_once("cid=") {
        Some((head, tail)) if head.starts_with(lumina_config::urls().zalo_stickers.as_str()) => {
            tail.split(['&', '#']).next()?
        }
        Some(_) => return None,
        None => link,
    };
    ((8..=40).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_hexdigit())).then_some(id)
}

/** Mã sticker (số) nằm trong địa chỉ ảnh: …?eid=99110&… */
fn sticker_id(url: &str) -> Option<u64> {
    url.split_once("eid=")?.1.split('&').next()?.parse().ok()
}

fn pack_name(html: &str) -> Option<String> {
    let block = html.split_once("class=\"info-sticker\"")?.1;
    let name = block.split_once("<h1>")?.1.split_once("</h1>")?.0;
    let name = name
        .replace("&amp;", "&")
        .trim()
        .chars()
        .take(80)
        .collect::<String>();
    (!name.is_empty()).then_some(name)
}

async fn page(client: &reqwest::Client, url: String) -> Result<String, String> {
    let failed = |_| "Không tải được bộ sticker. Kiểm tra mạng rồi thử lại.".to_owned();
    let response = client
        .get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(failed)?;
    if response.content_length().is_some_and(|n| n > 1_048_576) {
        return Err("Bộ sticker quá lớn.".into());
    }
    response.text().await.map_err(failed)
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .gzip(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|_| "Không kết nối được kho sticker.".to_owned())
}

/** Chợ sticker: các bộ công khai theo mục, ảnh bìa đã nhúng sẵn. */
async fn fetch_covers(items: &[&Value], covers: &mut std::collections::HashMap<String, String>) {
    // Tải ảnh bìa song song, mỗi ảnh một lần.
    let mut tasks = tokio::task::JoinSet::new();
    for item in items {
        let (Some(id), Some(url)) = (item["id"].as_str(), item["iconUrl"].as_str()) else {
            continue;
        };
        if covers.contains_key(id) {
            continue;
        }
        let (id, url) = (id.to_owned(), url.to_owned());
        tasks.spawn(async move { (id, super::avatar_data(&url).await) });
    }
    while let Some(done) = tasks.join_next().await {
        if let Ok((id, Some(cover))) = done {
            covers.insert(id, cover);
        }
    }
}

pub async fn zalo_sticker_store() -> Result<Value, String> {
    let list: Value = serde_json::from_str(
        &page(
            &client()?,
            format!("{}/sticker", lumina_config::urls().zalo_stickers.as_str()),
        )
        .await?,
    )
    .map_err(|_| "Zalo trả về danh mục không đọc được.".to_owned())?;
    let mut covers = std::collections::HashMap::<String, String>::new();
    let mut sections = Vec::new();
    for (key, title) in [
        ("hot", "Đang hot"),
        ("popular", "Phổ biến"),
        ("event", "Sự kiện"),
        ("all", "Tất cả"),
    ] {
        let limit = if key == "all" { 36 } else { 12 };
        let items: Vec<&Value> = list["value"][key]
            .as_array()
            .into_iter()
            .flatten()
            .take(limit)
            .collect();
        fetch_covers(&items, &mut covers).await;
        let packs: Vec<Value> = items
            .iter()
            .filter_map(|item| {
                let id = item["id"].as_str().filter(|id| pack_id(id).is_some())?;
                let name: String = item["name"].as_str()?.chars().take(80).collect();
                Some(json!({ "cid": id, "name": name, "cover": covers.get(id)? }))
            })
            .collect();
        if !packs.is_empty() {
            sections.push(json!({ "title": title, "packs": packs }));
        }
    }
    if sections.is_empty() {
        return Err("Chưa tải được chợ sticker. Kiểm tra mạng rồi thử lại.".into());
    }
    Ok(json!(sections))
}

/// Tải ảnh song song rồi xếp lại đúng thứ tự của bộ. Giao diện không tải ảnh từ ngoài nên nhúng sẵn.
async fn fetch_stickers(list: &Value) -> Vec<Value> {
    let mut tasks = tokio::task::JoinSet::new();
    for (order, item) in list["value"]
        .as_array()
        .into_iter()
        .flatten()
        .take(60)
        .enumerate()
    {
        let Some(url) = item["url"].as_str() else {
            continue;
        };
        let Some(number) = sticker_id(url) else {
            continue;
        };
        let url = url.to_owned();
        tasks.spawn(async move { (order, number, super::avatar_data(&url).await) });
    }
    let mut done = tasks.join_all().await;
    done.sort_by_key(|(order, ..)| *order);
    done.into_iter()
        .filter_map(|(_, number, preview)| Some(json!({ "id": number, "preview": preview? })))
        .collect()
}

pub async fn zalo_sticker_pack(link: String) -> Result<Value, String> {
    let id = pack_id(&link).ok_or("Dán link bộ sticker từ stickers.zaloapp.com.")?;
    let client = client()?;
    let base = lumina_config::urls().zalo_stickers.as_str();
    let (html, list) = tokio::try_join!(
        page(&client, format!("{base}/oa/detail?cid={id}")),
        page(&client, format!("{base}/cate-stickers?cid={id}")),
    )?;
    let list: Value = serde_json::from_str(&list)
        .map_err(|_| "Zalo trả về bộ sticker không đọc được.".to_owned())?;
    let stickers = fetch_stickers(&list).await;
    if stickers.is_empty() {
        return Err("Không thấy sticker nào trong bộ này.".into());
    }
    Ok(
        json!({ "cid": id, "name": pack_name(&html).unwrap_or_else(|| "Bộ sticker".into()), "stickers": stickers }),
    )
}

/** Hỏi worker sticker khớp từ khóa; kết quả về bằng sự kiện `sticker_suggestions`. */
pub(super) fn request_suggestions(state: &super::ZaloWorker, keyword: &str) -> Result<(), String> {
    if keyword.trim().is_empty() || keyword.chars().count() > 20 {
        return Err("Từ khóa sticker không hợp lệ.".into());
    }
    let mut worker = state.0.lock().map_err(|_| "Không thể quản lý phiên.")?;
    let stdin = worker
        .as_mut()
        .and_then(|child| child.stdin.as_mut())
        .ok_or("Zalo chưa kết nối.")?;
    writeln!(
        stdin,
        "{}",
        json!({"action":"sticker_suggest", "keyword":keyword})
    )
    .map_err(|_| "Zalo chưa kết nối.".to_owned())
}

pub(super) async fn suggestion_event(value: &Value) -> Option<Value> {
    let keyword = value["keyword"]
        .as_str()
        .filter(|k| k.chars().count() <= 20)?;
    let mut items = Vec::new();
    for item in value["items"].as_array()?.iter().take(12) {
        let (Some(id), Some(url)) = (item["id"].as_u64(), item["url"].as_str()) else {
            continue;
        };
        if let Some(preview) = super::avatar_data(url).await {
            items.push(json!({ "id": id, "preview": preview }));
        }
    }
    Some(json!({ "type":"sticker_suggestions", "keyword":keyword, "items":items }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_only_the_sticker_site_link() {
        assert_eq!(
            pack_id("https://stickers.zaloapp.com/oa/detail?cid=76de6c055040b91ee051"),
            Some("76de6c055040b91ee051")
        );
        assert_eq!(
            pack_id("76de6c055040b91ee051"),
            Some("76de6c055040b91ee051")
        );
        assert_eq!(
            pack_id("https://evil.example/?cid=76de6c055040b91ee051"),
            None
        );
        assert_eq!(pack_id("abc"), None);
        assert_eq!(
            sticker_id("https://x.zadn.vn/webpc?eid=99110&size=130"),
            Some(99110)
        );
        assert_eq!(
            pack_name("<h1>Zalo</h1><div class=\"info-sticker\"><h1>Zapy</h1>").as_deref(),
            Some("Zapy")
        );
    }
}
