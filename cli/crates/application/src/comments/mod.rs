//! Comments on posts of a connected Facebook Page, through the official Graph API with the Page token saved by Messenger.
//! Facebook Page only: no other connection in the app has an official API for reading and moderating post comments.
//! "Handled" marks are Lumina's own data (stored per Page in the app data folder) and are never sent to Facebook.
mod marks;
#[cfg(test)]
mod tests;

use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

const MAX_RESPONSE: usize = 2 * 1024 * 1024;
const MAX_REPLY_CHARS: usize = 8000;
const PAGE_LIMIT: &str = "25";
const COMMENT_FIELDS: &str =
    "id,message,created_time,from,is_hidden,can_hide,can_remove,can_comment,can_like,user_likes,like_count,comment_count,permalink_url,attachment{type}";
const INVALID: &str = "Yêu cầu bình luận không hợp lệ.";
const BAD_DATA: &str = "Facebook trả về dữ liệu không đúng định dạng.";
const READ_NET_ERROR: &str = "Không kết nối được Facebook. Hãy kiểm tra mạng.";
const WRITE_UNKNOWN: &str =
    "Chưa xác định Facebook đã thực hiện hay chưa. Hãy làm mới và kiểm tra trước khi thử lại.";

/// What a request needs, so a refusal can name the permission.
#[derive(Clone, Copy)]
enum Need {
    Read,
    Manage,
}

fn permission_error(need: Need) -> String {
    let names = match need {
        Need::Read => "pages_read_engagement và pages_read_user_content",
        Need::Manage => "pages_manage_engagement (kèm pages_read_user_content)",
    };
    format!("Token Page thiếu quyền {names}, hoặc tài khoản không có tác vụ Kiểm duyệt (MODERATE) trên Page. Hãy tạo token mới có đủ quyền rồi kết nối lại Page trong Cài đặt.")
}

/// Short Vietnamese message for a Graph error; upstream text is never echoed.
fn map_error(status: u16, body: &[u8], need: Need) -> String {
    let parsed: Option<Value> = serde_json::from_slice(body).ok();
    let number = |key: &str| {
        parsed
            .as_ref()
            .and_then(|v| v.pointer(&format!("/error/{key}")))
            .and_then(Value::as_i64)
    };
    let Some(code) = number("code") else {
        return format!("Facebook từ chối yêu cầu (HTTP {status}).");
    };
    if code == 100 && number("error_subcode") == Some(33) {
        return "Không tìm thấy bài viết hoặc bình luận (có thể đã bị xóa), hoặc token thiếu quyền truy cập.".into();
    }
    graph_code_error(code, need)
}

fn graph_code_error(code: i64, need: Need) -> String {
    match code {
        190 => {
            "Token Page không hợp lệ hoặc đã hết hạn. Hãy kết nối lại Page trong Cài đặt.".into()
        }
        3 | 10 | 200..=299 => permission_error(need),
        368 => {
            "Facebook đang chặn thao tác này vì cho là vi phạm chính sách. Hãy thử lại sau.".into()
        }
        4 | 17 | 32 | 613 | 80001 => {
            "Facebook đang giới hạn tần suất yêu cầu. Hãy thử lại sau.".into()
        }
        _ => format!("Facebook từ chối yêu cầu (mã lỗi {code})."),
    }
}

struct Graph {
    base: String,
    token: String,
}

impl Graph {
    fn for_page(page_id: &str) -> Result<Self, String> {
        let token = crate::messenger::vault::load(page_id)?
            .ok_or_else(|| "Chưa kết nối Page này.".to_owned())?;
        Ok(Self {
            base: lumina_config::urls().facebook_page_api.as_str().into(),
            token: token.trim().to_owned(),
        })
    }

    /// One request, never retried: a failed write may already have reached Facebook.
    async fn call(
        &self,
        method: Method,
        path: &str,
        query: &[(&str, &str)],
        form: &[(&str, &str)],
        need: Need,
    ) -> Result<Value, String> {
        let write = method != Method::GET;
        let net_error = || if write { WRITE_UNKNOWN } else { READ_NET_ERROR }.to_owned();
        let mut url = reqwest::Url::parse(&format!("{}/{path}", self.base))
            .map_err(|_| INVALID.to_owned())?;
        if !query.is_empty() {
            url.query_pairs_mut().extend_pairs(query);
        }
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(20))
            .https_only(!cfg!(test))
            .build()
            .map_err(|_| "Không tạo được kết nối mạng.".to_owned())?;
        let mut request = client.request(method, url).bearer_auth(&self.token);
        if !form.is_empty() {
            let body = crate::messenger::form_body(form.iter().copied())
                .ok_or_else(|| INVALID.to_owned())?;
            request = request
                .header(
                    reqwest::header::CONTENT_TYPE,
                    "application/x-www-form-urlencoded",
                )
                .body(body);
        }
        let mut response = request.send().await.map_err(|_| net_error())?;
        let status = response.status();
        let mut bytes: Vec<u8> = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| net_error())? {
            if bytes.len() + chunk.len() > MAX_RESPONSE {
                return Err("Phản hồi từ Facebook quá lớn.".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        if write && status.is_server_error() {
            return Err(WRITE_UNKNOWN.into());
        }
        if !status.is_success() {
            return Err(map_error(status.as_u16(), &bytes, need));
        }
        serde_json::from_slice(&bytes).map_err(|_| {
            if write {
                WRITE_UNKNOWN.into()
            } else {
                BAD_DATA.to_owned()
            }
        })
    }

    async fn posts(&self, page_id: &str, after: Option<&str>) -> Result<Value, String> {
        let mut query = vec![("fields", "id,message,story,created_time,permalink_url,comments.filter(stream).limit(0).summary(true)"), ("limit", PAGE_LIMIT)];
        push_cursor(&mut query, after)?;
        let body = self
            .call(
                Method::GET,
                &format!("{page_id}/published_posts"),
                &query,
                &[],
                Need::Read,
            )
            .await?;
        let posts: Vec<Value> = list(&body)?.iter().filter_map(parse_post).collect();
        Ok(json!({"posts": posts, "after": next_cursor(&body)}))
    }

    /// Top-level comments, newest first, with the first page of each one's replies in the same request.
    async fn comments(
        &self,
        page_id: &str,
        post_id: &str,
        after: Option<&str>,
    ) -> Result<Value, String> {
        let fields = format!("{COMMENT_FIELDS},comments.limit({PAGE_LIMIT}){{{COMMENT_FIELDS}}}");
        let mut query = vec![
            ("fields", fields.as_str()),
            ("filter", "toplevel"),
            ("order", "reverse_chronological"),
            ("limit", PAGE_LIMIT),
        ];
        push_cursor(&mut query, after)?;
        let body = self
            .call(
                Method::GET,
                &format!("{post_id}/comments"),
                &query,
                &[],
                Need::Read,
            )
            .await?;
        let comments: Vec<Value> = list(&body)?
            .iter()
            .filter_map(|item| parse_comment(item, page_id))
            .collect();
        Ok(json!({"comments": comments, "after": next_cursor(&body)}))
    }

    async fn replies(
        &self,
        page_id: &str,
        comment_id: &str,
        after: Option<&str>,
    ) -> Result<Value, String> {
        let mut query = vec![("fields", COMMENT_FIELDS), ("limit", PAGE_LIMIT)];
        push_cursor(&mut query, after)?;
        let body = self
            .call(
                Method::GET,
                &format!("{comment_id}/comments"),
                &query,
                &[],
                Need::Read,
            )
            .await?;
        let replies: Vec<Value> = list(&body)?
            .iter()
            .filter_map(|item| parse_comment(item, page_id))
            .collect();
        Ok(json!({"replies": replies, "after": next_cursor(&body)}))
    }

    async fn reply(&self, comment_id: &str, message: &str) -> Result<Value, String> {
        let message = message.trim();
        if message.is_empty() {
            return Err("Nội dung trả lời đang trống.".into());
        }
        if message.chars().count() > MAX_REPLY_CHARS {
            return Err("Nội dung trả lời quá dài.".into());
        }
        let body = self
            .call(
                Method::POST,
                &format!("{comment_id}/comments"),
                &[],
                &[("message", message)],
                Need::Manage,
            )
            .await?;
        let id = body
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| valid_id(id))
            .ok_or_else(|| WRITE_UNKNOWN.to_owned())?;
        Ok(json!({"id": id, "message": message}))
    }

    async fn hide(&self, comment_id: &str, hidden: bool) -> Result<Value, String> {
        let value = if hidden { "true" } else { "false" };
        confirmed(
            self.call(
                Method::POST,
                comment_id,
                &[],
                &[("is_hidden", value)],
                Need::Manage,
            )
            .await?,
        )
    }

    async fn delete(&self, comment_id: &str) -> Result<Value, String> {
        confirmed(
            self.call(Method::DELETE, comment_id, &[], &[], Need::Manage)
                .await?,
        )
    }

    async fn like(&self, comment_id: &str, liked: bool) -> Result<Value, String> {
        let method = if liked { Method::POST } else { Method::DELETE };
        confirmed(
            self.call(
                method,
                &format!("{comment_id}/likes"),
                &[],
                &[],
                Need::Manage,
            )
            .await?,
        )
    }
}

// ---------- pure helpers ----------

/// Post and comment ids are digits joined by `_`; anything else could change the request path.
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id.bytes().all(|b| b.is_ascii_digit() || b == b'_')
        && id.bytes().any(|b| b.is_ascii_digit())
}

fn valid_cursor(cursor: &str) -> bool {
    !cursor.is_empty()
        && cursor.len() <= 1024
        && cursor
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"+/=_-".contains(&b))
}

fn push_cursor<'a>(
    query: &mut Vec<(&'a str, &'a str)>,
    after: Option<&'a str>,
) -> Result<(), String> {
    if let Some(cursor) = after {
        if !valid_cursor(cursor) {
            return Err(INVALID.into());
        }
        query.push(("after", cursor));
    }
    Ok(())
}

/// Cursor of the following page. `paging.next` itself is never followed or returned: it carries the token.
fn next_cursor(body: &Value) -> Option<&str> {
    body.pointer("/paging/next")?;
    body.pointer("/paging/cursors/after")
        .and_then(Value::as_str)
        .filter(|cursor| valid_cursor(cursor))
}

fn list(body: &Value) -> Result<&Vec<Value>, String> {
    body.get("data")
        .and_then(Value::as_array)
        .ok_or_else(|| BAD_DATA.to_owned())
}

fn confirmed(body: Value) -> Result<Value, String> {
    if body.get("success").and_then(Value::as_bool) == Some(true) {
        Ok(Value::Null)
    } else {
        Err(WRITE_UNKNOWN.into())
    }
}

fn text(value: &Value, key: &str, max: usize) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .chars()
        .filter(|c| !c.is_control() || *c == '\n')
        .take(max)
        .collect()
}

/// Graph writes `+0000`, which not every webview parses.
fn time(value: &Value) -> String {
    text(value, "created_time", 40).replace("+0000", "Z")
}

/// Only Facebook's own https links are handed to the UI.
fn permalink(value: &Value) -> Option<&str> {
    let link = value.get("permalink_url")?.as_str()?;
    let url = reqwest::Url::parse(link).ok()?;
    (url.scheme() == "https"
        && url
            .host_str()
            .is_some_and(|host| host == "facebook.com" || host.ends_with(".facebook.com")))
    .then_some(link)
}

fn parse_post(item: &Value) -> Option<Value> {
    let id = item
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| valid_id(id))?;
    let message = text(item, "message", 2000);
    Some(json!({
        "id": id,
        "text": if message.is_empty() { text(item, "story", 500) } else { message },
        "createdTime": time(item),
        "permalink": permalink(item),
        "commentCount": item.pointer("/comments/summary/total_count").and_then(Value::as_u64),
    }))
}

fn parse_comment(item: &Value, page_id: &str) -> Option<Value> {
    let id = item
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| valid_id(id))?;
    let flag = |key: &str| item.get(key).and_then(Value::as_bool).unwrap_or(false);
    let count = |key: &str| item.get(key).and_then(Value::as_u64).unwrap_or(0);
    let from = item.get("from");
    let replies = item.get("comments");
    Some(json!({
        "id": id,
        "message": text(item, "message", 8000),
        "createdTime": time(item),
        // Facebook omits `from` for some people (privacy); the UI names them generically.
        "authorName": from.map(|f| text(f, "name", 200)).unwrap_or_default(),
        "fromPage": from.and_then(|f| f.get("id")).and_then(Value::as_str) == Some(page_id),
        "hidden": flag("is_hidden"),
        "canHide": flag("can_hide"),
        "canRemove": flag("can_remove"),
        "canReply": flag("can_comment"),
        "canLike": flag("can_like"),
        "liked": flag("user_likes"),
        "likeCount": count("like_count"),
        "replyCount": count("comment_count"),
        "attachment": item.pointer("/attachment/type").and_then(Value::as_str),
        "permalink": permalink(item),
        "replies": replies.and_then(|r| r.get("data")).and_then(Value::as_array).map(|list| list.iter().filter_map(|r| parse_comment(r, page_id)).collect::<Vec<_>>()).unwrap_or_default(),
        "repliesAfter": replies.and_then(next_cursor),
    }))
}

// ---------- commands ----------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Input {
    page_id: String,
    post_id: Option<String>,
    comment_id: Option<String>,
    after: Option<String>,
    message: Option<String>,
    hidden: Option<bool>,
    liked: Option<bool>,
    handled: Option<bool>,
    confirm: Option<bool>,
}

fn id_of(value: &Option<String>) -> Result<&str, String> {
    value
        .as_deref()
        .filter(|id| valid_id(id))
        .ok_or_else(|| INVALID.to_owned())
}

pub async fn command(name: &str, input: Value) -> Result<Value, String> {
    let input: Input = serde_json::from_value(input).map_err(|_| INVALID.to_owned())?;
    let page_id = input.page_id.as_str();
    if !crate::messenger::vault::valid_page_id(page_id) {
        return Err("ID Page không hợp lệ.".into());
    }
    let handle =
        lumina_protocol::service_handler(ROUTES, name).ok_or_else(|| INVALID.to_owned())?;
    handle(input).await
}

pub fn supports(name: &str) -> bool {
    lumina_protocol::service_handler(ROUTES, name).is_some()
}

const ROUTES: lumina_protocol::ServiceRoutes<Input> = &[
    ("facebook_comments_posts", |args| {
        Box::pin(handle_facebook_comments_posts(args))
    }),
    ("facebook_comments_list", |args| {
        Box::pin(handle_facebook_comments_list(args))
    }),
    ("facebook_comments_replies", |args| {
        Box::pin(handle_facebook_comments_replies(args))
    }),
    ("facebook_comment_reply", |args| {
        Box::pin(handle_facebook_comment_reply(args))
    }),
    ("facebook_comment_hide", |args| {
        Box::pin(handle_facebook_comment_hide(args))
    }),
    ("facebook_comment_delete", |args| {
        Box::pin(handle_facebook_comment_delete(args))
    }),
    ("facebook_comment_like", |args| {
        Box::pin(handle_facebook_comment_like(args))
    }),
    ("facebook_comment_mark", |args| {
        Box::pin(handle_facebook_comment_mark(args))
    }),
];

async fn handle_facebook_comments_posts(input: Input) -> Result<Value, String> {
    Graph::for_page(input.page_id.as_str())?
        .posts(input.page_id.as_str(), input.after.as_deref())
        .await
}

async fn handle_facebook_comments_list(input: Input) -> Result<Value, String> {
    let post_id = id_of(&input.post_id)?;
    let mut page = Graph::for_page(input.page_id.as_str())?
        .comments(input.page_id.as_str(), post_id, input.after.as_deref())
        .await?;
    // Marks are local: an unreadable file must not block reading comments, but the user is told.
    match marks::path().and_then(|path| marks::load(&path, input.page_id.as_str())) {
        Ok(handled) => page["handled"] = json!(handled),
        Err(message) => page["marksError"] = json!(message),
    }
    Ok(page)
}

async fn handle_facebook_comments_replies(input: Input) -> Result<Value, String> {
    Graph::for_page(input.page_id.as_str())?
        .replies(
            input.page_id.as_str(),
            id_of(&input.comment_id)?,
            input.after.as_deref(),
        )
        .await
}

async fn handle_facebook_comment_reply(input: Input) -> Result<Value, String> {
    let comment_id = id_of(&input.comment_id)?;
    Graph::for_page(input.page_id.as_str())?
        .reply(comment_id, input.message.as_deref().unwrap_or_default())
        .await
}

async fn handle_facebook_comment_hide(input: Input) -> Result<Value, String> {
    let comment_id = id_of(&input.comment_id)?;
    let hidden = input.hidden.ok_or_else(|| INVALID.to_owned())?;
    Graph::for_page(input.page_id.as_str())?
        .hide(comment_id, hidden)
        .await
}

async fn handle_facebook_comment_delete(input: Input) -> Result<Value, String> {
    let comment_id = id_of(&input.comment_id)?;
    if input.confirm != Some(true) {
        return Err("Cần xác nhận trước khi xóa bình luận.".into());
    }
    Graph::for_page(input.page_id.as_str())?
        .delete(comment_id)
        .await
}

async fn handle_facebook_comment_like(input: Input) -> Result<Value, String> {
    let comment_id = id_of(&input.comment_id)?;
    let liked = input.liked.ok_or_else(|| INVALID.to_owned())?;
    Graph::for_page(input.page_id.as_str())?
        .like(comment_id, liked)
        .await
}

async fn handle_facebook_comment_mark(input: Input) -> Result<Value, String> {
    let comment_id = id_of(&input.comment_id)?;
    let handled = input.handled.ok_or_else(|| INVALID.to_owned())?;
    marks::set(&marks::path()?, input.page_id.as_str(), comment_id, handled).map(|()| Value::Null)
}
