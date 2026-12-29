//! Events of the assistant's own Google Calendar, shown read-only on the Lumina calendar page.
use super::auth;
use serde_json::{json, Value};
use std::time::Duration;

const URL: &str = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Range {
    from: String,
    to: String,
}

/// The first connected full-access account is the assistant's; without one there is nothing to show.
pub(super) async fn list(range: Range) -> Result<Value, String> {
    let Some(account) = auth::accounts()?
        .into_iter()
        .find(|account| lumina_config::google_full_access(&account.email))
    else {
        return Ok(json!({ "account": null, "events": [] }));
    };
    let token = auth::access_token(&account.sub).await?;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "Không tạo được kết nối mạng.".to_owned())?;
    let response = client
        .get(URL)
        .query(&[
            ("timeMin", range.from.as_str()),
            ("timeMax", range.to.as_str()),
            ("singleEvents", "true"),
            ("orderBy", "startTime"),
            ("maxResults", "250"),
        ])
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| "Không kết nối được tới Google.".to_owned())?;
    if !response.status().is_success() {
        return Err(format!(
            "Google Calendar báo lỗi {}. Hãy kiểm tra Calendar API và kết nối lại tài khoản.",
            response.status().as_u16()
        ));
    }
    let body: Value = response
        .json()
        .await
        .map_err(|_| "Không đọc được lịch của Google.".to_owned())?;
    Ok(json!({ "account": account.email, "events": events(&body) }))
}

/// `start` is a date-time, or a bare date for an all-day event.
fn events(body: &Value) -> Vec<Value> {
    let items = body["items"].as_array().map(Vec::as_slice).unwrap_or_default();
    items
        .iter()
        .filter_map(|item| {
            let start = &item["start"];
            let at = start["dateTime"].as_str().or_else(|| start["date"].as_str())?;
            Some(json!({
                "id": item["id"].as_str()?,
                "title": item["summary"].as_str().unwrap_or("(Không có tiêu đề)"),
                "start": at,
                "link": item["hangoutLink"].as_str(),
            }))
        })
        .collect()
}

#[test]
fn timed_and_all_day_events_keep_their_start() {
    let body = json!({"items": [
        {"id": "a", "summary": "Họp", "start": {"dateTime": "2026-12-29T09:00:00+07:00"}},
        {"id": "b", "start": {"date": "2026-12-30"}},
        {"id": "c"}
    ]});
    let found = events(&body);
    assert_eq!(found.len(), 2);
    assert_eq!(found[1]["start"], "2026-12-30");
}
