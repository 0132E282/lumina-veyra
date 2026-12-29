//! Desktop backend commands for local files: video export (ffmpeg), sticker PNG, chat search and app icons.
mod chat_search;
mod video;

use base64::Engine;
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};

pub const COMMANDS: &[&str] = &[
    "video_export_available",
    "video_export_start",
    "video_export_poll",
    "reveal_export",
    "sticker_png",
    "chat_search",
    "app_icon",
];

/// Request body limit of the video export route: every clip together, as base64 inside JSON.
pub const MAX_EXPORT_BODY_BYTES: usize = video::MAX_TOTAL_BYTES / 3 * 4 + 1024 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EmptyInput {}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ExportStartInput {
    request_id: String,
    title: String,
    aspect_ratio: String,
    clips: Vec<video::ClipIn>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ExportPollInput {
    request_id: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PathInput {
    path: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StickerInput {
    data: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BundleInput {
    bundle: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct QueryInput {
    query: String,
}

fn parse<T: DeserializeOwned>(input: Value, message: &str) -> Result<T, String> {
    serde_json::from_value(input).map_err(|_| message.to_owned())
}

fn value<T: serde::Serialize>(data: T) -> Result<Value, String> {
    serde_json::to_value(data).map_err(|_| "Không mã hóa được phản hồi CLI.".to_owned())
}

/// `data` is the base64 of one raw RGBA frame; the answer is the base64 PNG.
fn sticker_png(data: &str) -> Result<Value, String> {
    let engine = base64::engine::general_purpose::STANDARD;
    let frame = engine
        .decode(data)
        .map_err(|_| "Dữ liệu sticker không hợp lệ.")?;
    if frame.len() != lumina_sticker::BYTES {
        return Err("Kích thước sticker không hợp lệ.".into());
    }
    let png = lumina_sticker::encode(&frame).map_err(|_| "Không tạo được sticker.")?;
    Ok(json!({ "data": engine.encode(png) }))
}

type LocalHandler = fn(Value) -> Result<Value, String>;

const LOCAL_HANDLERS: &[(&str, LocalHandler)] = &[
    ("video_export_available", |input| {
        parse::<EmptyInput>(input, "Input video_export_available không hợp lệ.")?;
        Ok(json!(video::video_export_available()))
    }),
    ("video_export_start", |input| {
        let input: ExportStartInput = parse(input, "Yêu cầu xuất video không hợp lệ.")?;
        video::video_export_start(
            input.request_id,
            input.title,
            input.aspect_ratio,
            input.clips,
        )?;
        Ok(json!({}))
    }),
    ("video_export_poll", |input| {
        let input: ExportPollInput = parse(input, "Yêu cầu kiểm tra xuất video không hợp lệ.")?;
        value(video::video_export_poll(input.request_id)?)
    }),
    ("reveal_export", |input| {
        let input: PathInput = parse(input, "Đường dẫn không hợp lệ.")?;
        video::reveal_export(input.path)?;
        Ok(json!({}))
    }),
    ("sticker_png", |input| {
        let input: StickerInput = parse(input, "Dữ liệu sticker không hợp lệ.")?;
        sticker_png(&input.data)
    }),
    ("chat_search", |input| {
        let input: QueryInput = parse(input, "Yêu cầu tìm kiếm không hợp lệ.")?;
        value(chat_search::chat_search(&input.query)?)
    }),
];

fn run(name: &str, input: Value) -> Result<Value, String> {
    let (_, handle) = LOCAL_HANDLERS
        .iter()
        .find(|(key, _)| *key == name)
        .ok_or_else(|| "Lệnh không được hỗ trợ.".to_owned())?;
    handle(input)
}

/// Every command here reads or writes files or runs a program, so it runs off the async workers.
pub async fn command(name: &str, input: Value) -> Result<Value, String> {
    if name == "app_icon" {
        let input: BundleInput = parse(input, "Đường dẫn ứng dụng không hợp lệ.")?;
        return value(lumina_tools::app_icons::app_icon(input.bundle).await?);
    }
    let name = name.to_owned();
    tokio::task::spawn_blocking(move || run(&name, input))
        .await
        .map_err(|_| "Không xử lý được yêu cầu.".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sticker_png_checks_the_frame_and_returns_a_png() {
        let engine = base64::engine::general_purpose::STANDARD;
        assert_eq!(
            sticker_png("!").unwrap_err(),
            "Dữ liệu sticker không hợp lệ."
        );
        assert_eq!(
            sticker_png("AAAA").unwrap_err(),
            "Kích thước sticker không hợp lệ."
        );
        let out = sticker_png(&engine.encode(vec![0; lumina_sticker::BYTES])).unwrap();
        assert!(engine
            .decode(out["data"].as_str().unwrap())
            .unwrap()
            .starts_with(b"\x89PNG"));
    }

    #[test]
    fn inputs_with_unknown_fields_are_rejected() {
        assert!(run(
            "video_export_poll",
            json!({ "requestId": "a", "path": "/" })
        )
        .is_err());
        assert!(run("chat_search", json!({})).is_err());
    }
}
