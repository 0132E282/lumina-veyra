//! Server-sent events from the Claude and OpenAI APIs, turned into text as it arrives.
use eventsource_stream::Eventsource;
use futures_util::{Stream, StreamExt};
use serde_json::Value;

#[derive(Debug, PartialEq)]
pub(crate) enum Step {
    Text(String),
    Done,
    Fail,
    Skip,
}

pub(crate) fn anthropic_step(event: &Value) -> Step {
    match event["type"].as_str() {
        Some("content_block_delta") => text_step(&event["delta"]["text"]),
        Some("message_stop") => Step::Done,
        Some("error") => Step::Fail,
        _ => Step::Skip,
    }
}

pub(crate) fn openai_step(event: &Value) -> Step {
    match event["type"].as_str() {
        Some("response.output_text.delta") => text_step(&event["delta"]),
        Some("response.completed" | "response.incomplete") => Step::Done,
        Some("response.failed" | "error") => Step::Fail,
        _ => Step::Skip,
    }
}

fn text_step(value: &Value) -> Step {
    value
        .as_str()
        .map_or(Step::Skip, |text| Step::Text(text.to_owned()))
}

/// Reads events until the provider says it is done, handing each piece of text to `on_text`.
/// `on_text` returns `false` to stop early (the user cancelled, or the reply is already long enough).
pub(crate) async fn read<S, B, E>(
    body: S,
    step: fn(&Value) -> Step,
    provider: &str,
    mut on_event: impl FnMut(&Value),
    mut on_text: impl FnMut(&str) -> bool,
) -> Result<String, String>
where
    S: Stream<Item = Result<B, E>>,
    B: AsRef<[u8]>,
{
    let broken = || format!("Kết nối tới {provider} bị ngắt giữa chừng.");
    let mut events = std::pin::pin!(body.eventsource());
    let mut text = String::new();
    while let Some(event) = events.next().await {
        let event = event.map_err(|_| broken())?;
        let data = serde_json::from_str(&event.data).unwrap_or(Value::Null);
        on_event(&data);
        match step(&data) {
            Step::Text(piece) => {
                text.push_str(&piece);
                if !on_text(&piece) {
                    return Ok(text);
                }
            }
            Step::Done => return Ok(text),
            Step::Fail => return Err(format!("{provider} báo lỗi khi đang trả lời.")),
            Step::Skip => {}
        }
    }
    Err(broken())
}

#[cfg(test)]
mod tests {
    use super::{anthropic_step, openai_step, read};
    use std::convert::Infallible;

    /// Feeds the body in pieces of `size` bytes, so events and Vietnamese characters are cut apart.
    fn chunks(
        body: &str,
        size: usize,
    ) -> impl futures_util::Stream<Item = Result<Vec<u8>, Infallible>> {
        let pieces: Vec<_> = body
            .as_bytes()
            .chunks(size)
            .map(|c| Ok(c.to_vec()))
            .collect();
        futures_util::stream::iter(pieces)
    }

    fn run<T>(future: impl std::future::Future<Output = T>) -> T {
        crate::cli::runtime().block_on(future)
    }

    #[test]
    fn claude_text_arrives_piece_by_piece() {
        let body = "event: ping\ndata: {\"type\":\"ping\"}\n\n\
            data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"Chào \"}}\n\n\
            data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"bạn\"}}\n\n\
            data: {\"type\":\"message_stop\"}\n\n";
        let mut seen = Vec::new();
        let text = run(read(
            chunks(body, 3),
            anthropic_step,
            "Claude",
            |_| {},
            |piece| {
                seen.push(piece.to_owned());
                true
            },
        ));
        assert_eq!(text.as_deref(), Ok("Chào bạn"));
        assert_eq!(seen, ["Chào ", "bạn"]);
    }

    #[test]
    fn openai_stops_when_asked_and_reports_failures() {
        let body = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"a\"}\n\n\
            data: {\"type\":\"response.output_text.delta\",\"delta\":\"b\"}\n\n\
            data: {\"type\":\"response.failed\"}\n\n";
        let cancelled = run(read(
            chunks(body, 7),
            openai_step,
            "OpenAI",
            |_| {},
            |_| false,
        ));
        assert_eq!(cancelled.as_deref(), Ok("a"));
        assert!(run(read(
            chunks(body, 7),
            openai_step,
            "OpenAI",
            |_| {},
            |_| true
        ))
        .is_err());
    }

    #[test]
    fn a_stream_that_just_ends_is_an_error() {
        let body = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"a\"}\n\n";
        assert!(run(read(
            chunks(body, 64),
            openai_step,
            "OpenAI",
            |_| {},
            |_| true
        ))
        .is_err());
    }
}
