//! Tools over Google's REST APIs, for services without an MCP server. `write` tools create or change user data and are
//! only listed for a writable account; none deletes. The other POST opens a temporary Photos Picker session.
use rmcp::model::{JsonObject, Tool, ToolAnnotations};
use serde_json::{json, Value};
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(60);

struct RestTool {
    service: &'static str,
    name: &'static str,
    description: &'static str,
    post: bool,
    /// Changes user data; takes the request body as the `body` argument.
    write: bool,
    /// `{name}` parts are required arguments.
    path: &'static str,
    fixed: &'static [(&'static str, &'static str)],
    /// Argument name, query parameter name, whether it is required.
    query: &'static [(&'static str, &'static str, bool)],
}

const fn get(
    service: &'static str,
    name: &'static str,
    description: &'static str,
    path: &'static str,
) -> RestTool {
    RestTool {
        service,
        name,
        description,
        post: false,
        write: false,
        path,
        fixed: &[],
        query: &[],
    }
}

const fn write(
    service: &'static str,
    name: &'static str,
    description: &'static str,
    path: &'static str,
) -> RestTool {
    RestTool {
        post: true,
        write: true,
        ..get(service, name, description, path)
    }
}

const PAGE: (&str, &str, bool) = ("page_token", "pageToken", false);

const TOOLS: &[RestTool] = &[
    write(
        "forms",
        "create_form",
        "Create a Google Form. body: {\"info\": {\"title\": ...}}.",
        "v1/forms",
    ),
    write(
        "forms",
        "update_form",
        "Add or change questions and settings. body: a Forms batchUpdate request.",
        "v1/forms/{form_id}:batchUpdate",
    ),
    write(
        "meet",
        "create_space",
        "Create a meeting space and get its link. body may be empty.",
        "v2/spaces",
    ),
    write(
        "meet",
        "end_conference",
        "End the conference running in a space.",
        "v2/spaces/{space}:endActiveConference",
    ),
    RestTool {
        fixed: &[("part", "snippet,status")],
        ..write(
            "youtube",
            "create_playlist",
            "Create a playlist. body: a playlist resource with snippet.title.",
            "youtube/v3/playlists",
        )
    },
    RestTool {
        fixed: &[("part", "snippet")],
        ..write(
            "youtube",
            "add_to_playlist",
            "Add a video to a playlist. body: a playlistItem resource.",
            "youtube/v3/playlistItems",
        )
    },
    RestTool {
        fixed: &[("part", "snippet")],
        ..write(
            "youtube",
            "comment",
            "Post a public comment on a video. body: a commentThread resource.",
            "youtube/v3/commentThreads",
        )
    },
    get(
        "forms",
        "get_form",
        "Questions and settings of one Google Form.",
        "v1/forms/{form_id}",
    ),
    RestTool {
        query: &[PAGE],
        ..get(
            "forms",
            "list_responses",
            "Responses to one Google Form.",
            "v1/forms/{form_id}/responses",
        )
    },
    get(
        "meet",
        "get_space",
        "One meeting space by its id or meeting code.",
        "v2/spaces/{space}",
    ),
    RestTool {
        query: &[("filter", "filter", false), PAGE],
        ..get(
            "meet",
            "list_conference_records",
            "Past and ongoing conferences, newest first.",
            "v2/conferenceRecords",
        )
    },
    RestTool {
        query: &[PAGE],
        ..get(
            "meet",
            "list_participants",
            "Who joined a conference.",
            "v2/conferenceRecords/{record_id}/participants",
        )
    },
    RestTool {
        query: &[PAGE],
        ..get(
            "meet",
            "list_transcripts",
            "Transcripts of a conference.",
            "v2/conferenceRecords/{record_id}/transcripts",
        )
    },
    RestTool {
        query: &[PAGE],
        ..get(
            "meet",
            "list_transcript_entries",
            "What was said, from one transcript.",
            "v2/conferenceRecords/{record_id}/transcripts/{transcript_id}/entries",
        )
    },
    RestTool {
        fixed: &[
            ("part", "snippet,statistics,contentDetails"),
            ("mine", "true"),
        ],
        ..get(
            "youtube",
            "my_channel",
            "The account's own YouTube channel.",
            "youtube/v3/channels",
        )
    },
    RestTool {
        fixed: &[
            ("part", "snippet,contentDetails"),
            ("mine", "true"),
            ("maxResults", "50"),
        ],
        query: &[PAGE],
        ..get(
            "youtube",
            "my_playlists",
            "The account's own playlists.",
            "youtube/v3/playlists",
        )
    },
    RestTool {
        fixed: &[("part", "snippet,contentDetails"), ("maxResults", "50")],
        query: &[("playlist_id", "playlistId", true), PAGE],
        ..get(
            "youtube",
            "playlist_items",
            "Videos in a playlist.",
            "youtube/v3/playlistItems",
        )
    },
    RestTool {
        fixed: &[("part", "snippet"), ("maxResults", "25")],
        query: &[("query", "q", true), PAGE],
        ..get(
            "youtube",
            "search",
            "Search public YouTube videos, channels and playlists.",
            "youtube/v3/search",
        )
    },
    RestTool {
        post: true,
        ..get(
            "photos",
            "create_session",
            "Start a photo selection. Give the user the returned pickerUri to open and choose photos.",
            "v1/sessions",
        )
    },
    get(
        "photos",
        "get_session",
        "Whether the user finished choosing (mediaItemsSet).",
        "v1/sessions/{session_id}",
    ),
    RestTool {
        fixed: &[("pageSize", "100")],
        query: &[("session_id", "sessionId", true), PAGE],
        ..get(
            "photos",
            "list_picked",
            "The photos and videos the user chose in a session.",
            "v1/mediaItems",
        )
    },
];

/// The argument-less call `check` may make; services without one are not probed.
pub(super) fn probe_tool(service: &str) -> Option<&'static str> {
    match service {
        "meet" => Some("list_conference_records"),
        "youtube" => Some("my_channel"),
        _ => None,
    }
}

fn path_args(path: &str) -> impl Iterator<Item = &str> {
    path.split('{')
        .skip(1)
        .filter_map(|part| Some(part.split_once('}')?.0))
}

fn schema(tool: &RestTool) -> JsonObject {
    let query = tool.query.iter().map(|(name, _, _)| *name);
    let properties: JsonObject = path_args(tool.path)
        .chain(query)
        .map(|name| (name.to_owned(), json!({"type": "string"})))
        .chain(
            tool.write
                .then_some(("body".to_owned(), json!({"type": "object"}))),
        )
        .collect();
    let needed = tool.query.iter().filter(|q| q.2).map(|q| q.0);
    let required: Vec<&str> = path_args(tool.path).chain(needed).collect();
    let mut schema = JsonObject::new();
    schema.insert("type".into(), json!("object"));
    schema.insert("properties".into(), Value::Object(properties));
    schema.insert("required".into(), json!(required));
    schema
}

pub(super) fn tools(service: &str, writable: bool) -> Vec<Tool> {
    TOOLS
        .iter()
        .filter(|tool| tool.service == service && (writable || !tool.write))
        .map(|tool| {
            Tool::new(tool.name, tool.description, schema(tool))
                .with_annotations(ToolAnnotations::new().read_only(!tool.post))
        })
        .collect()
}

fn text<'a>(arguments: &'a JsonObject, name: &str) -> Option<&'a str> {
    arguments
        .get(name)
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
}

/// An id becomes part of the URL path, so nothing that could point elsewhere is accepted.
fn valid_id(id: &str) -> bool {
    id.chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn fill_path(path: &str, arguments: &JsonObject) -> Result<String, String> {
    let mut filled = path.to_owned();
    for name in path_args(path) {
        let id = text(arguments, name)
            .filter(|id| valid_id(id))
            .ok_or_else(|| format!("Thiếu hoặc sai tham số {name}."))?;
        filled = filled.replace(&format!("{{{name}}}"), id);
    }
    Ok(filled)
}

fn query<'a>(
    tool: &RestTool,
    arguments: &'a JsonObject,
) -> Result<Vec<(&'static str, &'a str)>, String> {
    let mut pairs: Vec<(&'static str, &'a str)> = tool.fixed.to_vec();
    for (name, parameter, required) in tool.query {
        match text(arguments, name) {
            Some(value) => pairs.push((parameter, value)),
            None if *required => return Err(format!("Thiếu tham số {name}.")),
            None => {}
        }
    }
    Ok(pairs)
}

fn status_error(status: u16) -> String {
    match status {
        401 => "Phiên Google không còn hợp lệ. Hãy kết nối lại tài khoản.".into(),
        403 => "Google từ chối (403): bật API này trong Google Cloud, bật lại dịch vụ cho tài khoản, hoặc loại tài khoản không được hỗ trợ.".into(),
        404 => "Google không tìm thấy mục này.".into(),
        429 => "Google báo hết hạn mức.".into(),
        _ => format!("Google trả lỗi (HTTP {status})."),
    }
}

/// Reads the body up to `limit` bytes.
async fn body(mut response: reqwest::Response, limit: usize) -> Result<String, String> {
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Mất kết nối khi đọc dữ liệu Google.".to_owned())?
    {
        bytes.extend_from_slice(&chunk);
        if bytes.len() > limit {
            return Err("Kết quả quá lớn, hãy thu hẹp truy vấn.".into());
        }
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Sends exactly one request: no redirects and no retries.
pub(super) async fn call(
    root: &str,
    token: &str,
    service: &str,
    name: &str,
    arguments: &JsonObject,
    limit: usize,
) -> Result<String, String> {
    let tool = TOOLS
        .iter()
        .find(|tool| tool.service == service && tool.name == name)
        .ok_or("Công cụ không tồn tại.")?;
    let url = format!("{root}/{}", fill_path(tool.path, arguments)?);
    let pairs = query(tool, arguments)?;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(TIMEOUT)
        .build()
        .map_err(|_| "Không tạo được kết nối mạng.".to_owned())?;
    let request = if tool.post {
        let body = arguments.get("body").filter(|_| tool.write);
        client.post(url).json(body.unwrap_or(&json!({})))
    } else {
        client.get(url)
    };
    let response = request
        .query(&pairs)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| "Không kết nối được tới Google.".to_owned())?;
    if !response.status().is_success() {
        return Err(status_error(response.status().as_u16()));
    }
    body(response, limit).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn arguments(value: Value) -> JsonObject {
        value.as_object().unwrap().clone()
    }

    #[test]
    fn without_write_access_the_only_post_is_the_picker_session() {
        let read = TOOLS.iter().filter(|t| !t.write);
        let posts: Vec<_> = read.filter(|t| t.post).map(|t| t.name).collect();
        assert_eq!(posts, ["create_session"]);
        for (name, service) in lumina_config::google_optional_services() {
            assert_eq!(tools(name, false).is_empty(), service.mcp, "{name}");
        }
    }

    #[test]
    fn ids_cannot_leave_their_path_and_required_arguments_are_checked() {
        let path = "v1/forms/{form_id}/responses";
        let filled = fill_path(path, &arguments(json!({"form_id": "a_1-b"})));
        assert_eq!(filled.unwrap(), "v1/forms/a_1-b/responses");
        for bad in [
            json!({}),
            json!({"form_id": "../x"}),
            json!({"form_id": "a?b"}),
        ] {
            assert!(fill_path(path, &arguments(bad)).is_err());
        }
        let search = TOOLS.iter().find(|t| t.name == "search").unwrap();
        assert!(query(search, &arguments(json!({}))).is_err());
        let found = arguments(json!({"query": "a&b", "other": "x"}));
        assert!(query(search, &found).unwrap().contains(&("q", "a&b")));
    }
}
