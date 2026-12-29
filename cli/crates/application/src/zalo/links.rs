use serde_json::{json, Value};

// Read only the provider card saved for this account and message. Never fetch the shared page.
fn details(content: &Value) -> Value {
    let raw = &content["params"];
    let params = raw
        .as_str()
        .and_then(|s| serde_json::from_str::<Value>(s).ok());
    let params = params.as_ref().unwrap_or(raw);
    let clean = |fields: &[&Value]| {
        fields
            .iter()
            .filter_map(|v| v.as_str())
            .map(str::trim)
            .find(|s| !s.is_empty() && !s.contains("://"))
            .unwrap_or_default()
            .chars()
            .take(500)
            .collect::<String>()
    };
    let mut title = clean(&[
        &params["title"],
        &params["mediaTitle"],
        &content["mediaTitle"],
        &content["title"],
    ]);
    let mut description = clean(&[
        &params["description"],
        &params["desc"],
        &content["description"],
        &content["desc"],
    ]);
    if title.is_empty() {
        title = clean(&[&content["description"]]);
    }
    if title == description {
        description.clear();
    }
    json!({"title": title, "description": description})
}

async fn preview_image(content: &Value) -> Option<String> {
    let thumb = content["thumb"].as_str().filter(|s| s.len() <= 4096)?;
    static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);
    let _slot = SLOTS.acquire().await.ok()?;
    super::avatar_data(thumb).await
}

pub async fn zalo_link_preview(account: String, thread: String, group: bool, id: String) -> Value {
    if [&account, &thread, &id]
        .iter()
        .any(|s| s.is_empty() || s.len() > 128 || !s.bytes().all(|b| b.is_ascii_digit()))
    {
        return Value::Null;
    }
    let Some(quote) = super::quotes::get(&account, &super::quotes::key(group, &thread, &id)) else {
        return Value::Null;
    };
    let content = &quote["content"];
    if quote["msgType"] != "chat.link"
        && !content["title"]
            .as_str()
            .is_some_and(|s| s.starts_with("https://") || s.starts_with("http://"))
    {
        return Value::Null;
    }
    let mut result = details(content);
    // Earlier workers flattened line breaks and truncated the visible caption at 200 characters.
    if let Some(caption) = content["title"]
        .as_str()
        .map(str::trim)
        .filter(|s| s.starts_with("https://") || s.starts_with("http://"))
    {
        result["caption"] = Value::String(caption.to_owned());
    }
    if let Some(image) = preview_image(content).await {
        result["image"] = Value::String(image);
    }
    result
}

#[test]
fn link_details_keep_only_provider_text() {
    let card = json!({"title":"https://example.org", "description":"Tour", "params":r#"{"desc":"4 days","private":"secret"}"#,"thumb":"https://example.org/secret"});
    assert_eq!(
        details(&card),
        json!({"title":"Tour","description":"4 days"})
    );
}

#[test]
fn recommended_card_uses_media_title_and_description() {
    let card = json!({"title":"https://example.org/tour", "description":"Four days", "params":r#"{"mediaTitle":"Tour"}"#});
    assert_eq!(
        details(&card),
        json!({"title":"Tour","description":"Four days"})
    );
}
