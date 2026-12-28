//! Publishing (or scheduling) a post on a connected Fanpage with its Page token.
use std::time::Duration;

fn valid_page_schedule(due: i64, now: i64) -> bool {
    due >= now.saturating_add(600) && due <= now.saturating_add(75 * 86400)
}

fn page_publish_form(message: &str, scheduled_at: Option<i64>) -> Vec<(&'static str, String)> {
    let mut form = vec![("message", message.to_owned())];
    if let Some(due) = scheduled_at {
        form.push(("published", "false".into()));
        form.push(("scheduled_publish_time", due.to_string()));
    }
    form
}

fn verified_page_schedule(post: &serde_json::Value, due: i64) -> bool {
    let time = post.get("scheduled_publish_time").and_then(|v| {
        v.as_i64().or_else(|| v.as_str().and_then(|s| s.parse().ok().or_else(|| super::parse_graph_time(s).map(|ms| ms / 1000))))
    });
    post.get("is_published").and_then(|v| v.as_bool()) == Some(false) && time == Some(due)
}

pub(crate) async fn facebook_publish_page(page_id: String, message: String, scheduled_at: Option<i64>) -> Result<String, String> {
    if !super::vault::valid_page_id(&page_id) || message.trim().is_empty() {
        return Err("Cần chọn Page hợp lệ và nhập nội dung.".into());
    }
    if let Some(due) = scheduled_at {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|_| "Không xác định được giờ hệ thống.")?.as_secs() as i64;
        if !valid_page_schedule(due, now) { return Err("Thời gian đăng phải cách hiện tại từ 10 phút đến 75 ngày.".into()); }
    }
    let token = super::vault::load(&page_id)?.ok_or_else(|| "Chưa kết nối Page này.".to_owned())?;
    let client = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(30)).build().map_err(|_| "Không thể khởi tạo kết nối.")?;
    let form = page_publish_form(&message, scheduled_at);
    // reqwest is built without its `form` feature: encode the body with the URL serializer.
    let mut body = reqwest::Url::parse("https://graph.facebook.com/").map_err(|_| "Không thể khởi tạo kết nối.")?;
    body.query_pairs_mut().extend_pairs(&form);
    let response = client.post(format!("https://graph.facebook.com/v24.0/{page_id}/feed"))
        .bearer_auth(token.trim())
        .header(reqwest::header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(body.query().unwrap_or_default().to_owned())
        .send().await
        .map_err(|_| "Chưa xác định bài đã được đăng hay chưa. Hãy kiểm tra Page trước khi thử lại.".to_owned())?;
    if !response.status().is_success() { return Err("Facebook từ chối yêu cầu hoặc xảy ra lỗi. Hãy kiểm tra quyền và Page trước khi thử lại.".into()); }
    let body: serde_json::Value = response.json().await.map_err(|_| "Chưa xác định kết quả. Hãy kiểm tra Page trước khi thử lại.".to_owned())?;
    let id = body.get("id").and_then(|v| v.as_str()).ok_or_else(|| "Chưa xác định kết quả. Hãy kiểm tra Page trước khi thử lại.".to_owned())?;
    if let Some(due) = scheduled_at {
        let valid_id = !id.is_empty() && id.chars().all(|ch| ch.is_ascii_digit() || ch == '_') && id.len() <= 100;
        if !valid_id { return Err("Facebook đã nhận yêu cầu nhưng chưa xác minh được lịch. Hãy kiểm tra Page trước khi thử lại.".into()); }
        let check = client.get(format!("https://graph.facebook.com/v24.0/{id}?fields=is_published,scheduled_publish_time"))
            .bearer_auth(token.trim()).send().await;
        let verified = match check {
            Ok(response) if response.status().is_success() => match response.json::<serde_json::Value>().await {
                Ok(post) => verified_page_schedule(&post, due),
                Err(_) => false,
            },
            _ => false,
        };
        if !verified { return Err(format!("Facebook đã nhận bài {id}, nhưng chưa xác minh được lịch. Hãy kiểm tra Page trước khi thử lại.")); }
    }
    Ok(id.to_owned())
}

#[cfg(test)]
mod page_schedule_tests {
    use super::{page_publish_form, valid_page_schedule, verified_page_schedule};
    use serde_json::json;

    #[test]
    fn schedule_window_and_provider_confirmation() {
        let now = 1_700_000_000;
        assert!(!valid_page_schedule(now + 599, now));
        assert!(valid_page_schedule(now + 600, now));
        assert!(valid_page_schedule(now + 75 * 86400, now));
        assert!(!valid_page_schedule(now + 75 * 86400 + 1, now));
        let due = 1_735_689_600;
        assert!(verified_page_schedule(&json!({"is_published": false, "scheduled_publish_time": due}), due));
        assert!(verified_page_schedule(&json!({"is_published": false, "scheduled_publish_time": "2025-01-01T00:00:00+0000"}), due));
        assert!(!verified_page_schedule(&json!({"is_published": true, "scheduled_publish_time": due}), due));
        assert!(!verified_page_schedule(&json!({"is_published": false, "scheduled_publish_time": due + 1}), due));
        assert!(!verified_page_schedule(&json!({"is_published": false}), due));
        assert_eq!(page_publish_form("text", None), vec![("message", "text".to_owned())]);
        assert_eq!(page_publish_form("text", Some(due)), vec![("message", "text".to_owned()), ("published", "false".to_owned()), ("scheduled_publish_time", due.to_string())]);
    }
}
