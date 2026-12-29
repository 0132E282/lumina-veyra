//! Publishing (or scheduling) a post on a connected Fanpage with its Page token: text, photos or one video.
//! Endpoints follow the Graph API reference for `{page-id}/feed`, `{page-id}/photos` and `{page-id}/videos`.
//! Nothing here retries: an outcome that may have reached Facebook is reported as `Unknown`.
use std::time::Duration;

use lumina_config::publishing_limits;
const MIB: usize = 1024 * 1024;

const UNKNOWN_SEND: &str =
    "Chưa xác định bài đã được đăng hay chưa. Hãy kiểm tra Page trước khi thử lại.";
const UNKNOWN_RESULT: &str = "Chưa xác định kết quả. Hãy kiểm tra Page trước khi thử lại.";
const REJECTED: &str =
    "Facebook từ chối yêu cầu hoặc xảy ra lỗi. Hãy kiểm tra quyền và Page trước khi thử lại.";

#[derive(Debug, Clone, PartialEq)]
pub enum PostError {
    /// Facebook did not create the post.
    Failed(String),
    /// The post may exist. Never send it again without the user checking.
    Unknown(String),
}

impl PostError {
    fn message(self) -> String {
        match self {
            Self::Failed(text) | Self::Unknown(text) => text,
        }
    }
}

pub struct Media<'a> {
    pub mime: &'a str,
    pub name: &'a str,
    pub bytes: &'a [u8],
}

/// API hosts; tests point them at a loopback mock.
pub struct Graph {
    pub api: String,
    pub video: String,
}

impl Default for Graph {
    fn default() -> Self {
        Self {
            api: lumina_config::urls().facebook_page_api.as_str().into(),
            video: lumina_config::urls()
                .facebook_page_video_api
                .as_str()
                .into(),
        }
    }
}

/// Rejects a media selection Facebook cannot take, before anything is uploaded.
pub fn check_media<'a>(media: impl Iterator<Item = (&'a str, usize)>) -> Result<(), String> {
    let (mut photos, mut videos) = (0, 0);
    for (mime, size) in media {
        if mime.starts_with("video/") {
            videos += 1;
            if size == 0 || size > publishing_limits().page_video_mib * MIB {
                return Err(format!(
                    "Video phải nhỏ hơn {} MB.",
                    publishing_limits().page_video_mib
                ));
            }
        } else {
            photos += 1;
            if !publishing_limits()
                .page_photo_types
                .iter()
                .any(|allowed| allowed == mime)
            {
                return Err("Facebook chỉ nhận ảnh JPEG, PNG, GIF, BMP hoặc TIFF.".into());
            }
            if size == 0 || size > publishing_limits().page_photo_mib * MIB {
                return Err(format!(
                    "Mỗi ảnh đăng lên Page không được vượt quá {} MB.",
                    publishing_limits().page_photo_mib
                ));
            }
        }
    }
    check_media_counts(videos, photos)
}

fn check_media_counts(videos: usize, photos: usize) -> Result<(), String> {
    if videos > 1 || (videos == 1 && photos > 0) {
        return Err("Mỗi bài trên Page chỉ nhận một video, không kèm ảnh.".into());
    }
    if photos > publishing_limits().page_max_photos {
        return Err(format!(
            "Mỗi bài tối đa {} ảnh.",
            publishing_limits().page_max_photos
        ));
    }
    Ok(())
}

pub fn valid_page_schedule(due: i64, now: i64) -> bool {
    due >= now.saturating_add(publishing_limits().page_lead_minutes * 60)
        && due <= now.saturating_add(publishing_limits().max_schedule_days * 86400)
}

fn page_publish_form(message: &str, scheduled_at: Option<i64>) -> Vec<(&'static str, String)> {
    let mut form = vec![("message", message.to_owned())];
    if let Some(due) = scheduled_at {
        form.push(("published", "false".into()));
        form.push(("scheduled_publish_time", due.to_string()));
    }
    form
}

/// `/feed` form for photos uploaded beforehand with `published=false`.
fn photo_feed_form(
    message: &str,
    photo_ids: &[String],
    scheduled_at: Option<i64>,
) -> Vec<(String, String)> {
    let mut form: Vec<(String, String)> = page_publish_form(message, scheduled_at)
        .into_iter()
        .filter(|(key, value)| *key != "message" || !value.is_empty())
        .map(|(key, value)| (key.to_owned(), value))
        .collect();
    for (index, id) in photo_ids.iter().enumerate() {
        form.push((format!("attached_media[{index}]"), json_media(id)));
    }
    if scheduled_at.is_some() {
        form.push(("unpublished_content_type".into(), "SCHEDULED".into()));
    }
    form
}

fn json_media(id: &str) -> String {
    serde_json::json!({ "media_fbid": id }).to_string()
}

fn multipart(boundary: &str, fields: &[(&str, String)], file: &Media) -> Vec<u8> {
    let mut body = Vec::with_capacity(file.bytes.len() + 1024);
    for (name, value) in fields {
        body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").as_bytes());
    }
    let name: String = file
        .name
        .chars()
        .filter(|ch| !ch.is_control() && !matches!(ch, '"' | '\\'))
        .take(120)
        .collect();
    body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"source\"; filename=\"{name}\"\r\nContent-Type: {}\r\n\r\n", file.mime).as_bytes());
    body.extend_from_slice(file.bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    body
}

fn verified_page_schedule(post: &serde_json::Value, due: i64, published_field: &str) -> bool {
    let time = post.get("scheduled_publish_time").and_then(|v| {
        v.as_i64().or_else(|| {
            v.as_str().and_then(|s| {
                s.parse()
                    .ok()
                    .or_else(|| super::parse_graph_time(s).map(|ms| ms / 1000))
            })
        })
    });
    post.get(published_field).and_then(|v| v.as_bool()) == Some(false) && time == Some(due)
}

fn valid_post_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 100 && id.chars().all(|ch| ch.is_ascii_digit() || ch == '_')
}

/// reqwest is built without its `form` feature: encode the body with the URL serializer.
pub fn form_body<'a>(pairs: impl IntoIterator<Item = (&'a str, &'a str)>) -> Option<String> {
    let mut url = reqwest::Url::parse(lumina_config::urls().facebook_graph.as_str()).ok()?;
    url.query_pairs_mut().extend_pairs(pairs);
    Some(url.query().unwrap_or_default().to_owned())
}

struct Call {
    client: reqwest::Client,
    token: String,
}

impl Call {
    async fn send(
        &self,
        url: String,
        content_type: String,
        body: Vec<u8>,
        timeout: Duration,
    ) -> Result<String, PostError> {
        let response = self
            .client
            .post(url)
            .bearer_auth(&self.token)
            .timeout(timeout)
            .header(reqwest::header::CONTENT_TYPE, content_type)
            .body(body)
            .send()
            .await
            .map_err(|_| PostError::Unknown(UNKNOWN_SEND.into()))?;
        let status = response.status();
        if !status.is_success() {
            // A 4xx answer is a refusal unless Facebook marks it transient; anything else may have been applied.
            let transient = response
                .json::<serde_json::Value>()
                .await
                .ok()
                .is_some_and(|body| body["error"]["is_transient"] == true);
            return Err(if status.is_client_error() && !transient {
                PostError::Failed(REJECTED.into())
            } else {
                PostError::Unknown(REJECTED.into())
            });
        }
        let body: serde_json::Value = response
            .json()
            .await
            .map_err(|_| PostError::Unknown(UNKNOWN_RESULT.into()))?;
        body["id"]
            .as_str()
            .map(str::to_owned)
            .ok_or_else(|| PostError::Unknown(UNKNOWN_RESULT.into()))
    }

    async fn form(
        &self,
        url: String,
        form: &[(impl AsRef<str>, String)],
    ) -> Result<String, PostError> {
        let body = form_body(
            form.iter()
                .map(|(key, value)| (key.as_ref(), value.as_str())),
        )
        .ok_or_else(|| PostError::Failed("Không thể khởi tạo kết nối.".into()))?;
        self.send(
            url,
            "application/x-www-form-urlencoded".into(),
            body.into_bytes(),
            Duration::from_secs(30),
        )
        .await
    }

    async fn file(
        &self,
        url: String,
        fields: &[(&str, String)],
        file: &Media<'_>,
        timeout: Duration,
    ) -> Result<String, PostError> {
        let mut bytes = [0u8; 16];
        getrandom::fill(&mut bytes)
            .map_err(|_| PostError::Failed("Không thể khởi tạo kết nối.".into()))?;
        let boundary: String = std::iter::once("lumina".to_owned())
            .chain(bytes.iter().map(|byte| format!("{byte:02x}")))
            .collect();
        self.send(
            url,
            format!("multipart/form-data; boundary={boundary}"),
            multipart(&boundary, fields, file),
            timeout,
        )
        .await
    }

    async fn confirm_schedule(
        &self,
        api: &str,
        id: &str,
        due: i64,
        published_field: &str,
    ) -> Result<(), PostError> {
        if !valid_post_id(id) {
            return Err(PostError::Unknown("Facebook đã nhận yêu cầu nhưng chưa xác minh được lịch. Hãy kiểm tra Page trước khi thử lại.".into()));
        }
        let check = self
            .client
            .get(format!(
                "{api}/{id}?fields={published_field},scheduled_publish_time"
            ))
            .bearer_auth(&self.token)
            .timeout(Duration::from_secs(30))
            .send()
            .await;
        let verified = match check {
            Ok(response) if response.status().is_success() => response
                .json::<serde_json::Value>()
                .await
                .is_ok_and(|post| verified_page_schedule(&post, due, published_field)),
            _ => false,
        };
        if verified {
            Ok(())
        } else {
            Err(PostError::Unknown(format!("Facebook đã nhận bài {id}, nhưng chưa xác minh được lịch. Hãy kiểm tra Page trước khi thử lại.")))
        }
    }
}

/// Returns the post (or video) id once Facebook accepted it, and confirmed the schedule when one was requested.
pub async fn publish_page(
    graph: &Graph,
    token: &str,
    page_id: &str,
    message: &str,
    media: &[Media<'_>],
    scheduled_at: Option<i64>,
) -> Result<String, PostError> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| PostError::Failed("Không thể khởi tạo kết nối.".into()))?;
    let call = Call {
        client,
        token: token.trim().to_owned(),
    };
    let Graph { api, video } = graph;
    let (id, published_field) = if let Some(file) =
        media.iter().find(|file| file.mime.starts_with("video/"))
    {
        let mut fields = vec![("description", message.to_owned())];
        if let Some(due) = scheduled_at {
            fields.push(("published", "false".into()));
            fields.push(("scheduled_publish_time", due.to_string()));
        }
        (
            call.file(
                format!("{video}/{page_id}/videos"),
                &fields,
                file,
                Duration::from_secs(600),
            )
            .await?,
            "published",
        )
    } else if media.is_empty() {
        (
            call.form(
                format!("{api}/{page_id}/feed"),
                &page_publish_form(message, scheduled_at),
            )
            .await?,
            "is_published",
        )
    } else {
        let mut photos = Vec::with_capacity(media.len());
        for file in media {
            let mut fields = vec![("published", "false".to_owned())];
            // Photos of a scheduled post must be uploaded as temporary.
            if scheduled_at.is_some() {
                fields.push(("temporary", "true".into()));
            }
            // An unpublished photo is not a post (Facebook drops it after a day), so any failure here means nothing was posted.
            let id = call.file(format!("{api}/{page_id}/photos"), &fields, file, Duration::from_secs(90)).await
                .map_err(|_| PostError::Failed("Không tải được ảnh lên Facebook; bài chưa được đăng. Hãy kiểm tra ảnh, quyền và Page.".into()))?;
            photos.push(id);
        }
        (
            call.form(
                format!("{api}/{page_id}/feed"),
                &photo_feed_form(message, &photos, scheduled_at),
            )
            .await?,
            "is_published",
        )
    };
    if let Some(due) = scheduled_at {
        call.confirm_schedule(api, &id, due, published_field)
            .await?;
    }
    Ok(id)
}

pub async fn facebook_publish_page(
    page_id: String,
    message: String,
    scheduled_at: Option<i64>,
) -> Result<String, String> {
    if !super::vault::valid_page_id(&page_id) || message.trim().is_empty() {
        return Err("Cần chọn Page hợp lệ và nhập nội dung.".into());
    }
    if let Some(due) = scheduled_at {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| "Không xác định được giờ hệ thống.")?
            .as_secs() as i64;
        if !valid_page_schedule(due, now) {
            return Err("Thời gian đăng phải cách hiện tại từ 10 phút đến 75 ngày.".into());
        }
    }
    let token = super::vault::load(&page_id)?.ok_or_else(|| "Chưa kết nối Page này.".to_owned())?;
    publish_page(
        &Graph::default(),
        &token,
        &page_id,
        &message,
        &[],
        scheduled_at,
    )
    .await
    .map_err(PostError::message)
}

#[cfg(test)]
mod page_schedule_tests {
    use super::*;
    use axum::{
        extract::{Request, State},
        http::StatusCode,
        Json, Router,
    };
    use serde_json::{json, Value};
    use std::sync::{Arc, Mutex};

    #[test]
    fn schedule_window_and_provider_confirmation() {
        let now = 1_700_000_000;
        assert!(!valid_page_schedule(now + 599, now));
        assert!(valid_page_schedule(now + 600, now));
        assert!(valid_page_schedule(now + 75 * 86400, now));
        assert!(!valid_page_schedule(now + 75 * 86400 + 1, now));
        let due = 1_735_689_600;
        let check = |post: Value, due| verified_page_schedule(&post, due, "is_published");
        assert!(check(
            json!({"is_published": false, "scheduled_publish_time": due}),
            due
        ));
        assert!(check(
            json!({"is_published": false, "scheduled_publish_time": "2025-01-01T00:00:00+0000"}),
            due
        ));
        assert!(!check(
            json!({"is_published": true, "scheduled_publish_time": due}),
            due
        ));
        assert!(!check(
            json!({"is_published": false, "scheduled_publish_time": due + 1}),
            due
        ));
        assert!(!check(json!({"is_published": false}), due));
        assert_eq!(
            page_publish_form("text", None),
            vec![("message", "text".to_owned())]
        );
        assert_eq!(
            page_publish_form("text", Some(due)),
            vec![
                ("message", "text".to_owned()),
                ("published", "false".to_owned()),
                ("scheduled_publish_time", due.to_string())
            ]
        );
    }

    #[test]
    fn media_rules() {
        let check = |items: &[(&str, usize)]| check_media(items.iter().copied());
        assert!(check(&[
            ("image/jpeg", 10),
            ("image/png", (publishing_limits().page_photo_mib * MIB))
        ])
        .is_ok());
        assert!(check(&[("video/mp4", (publishing_limits().page_video_mib * MIB))]).is_ok());
        assert!(check(&[("image/webp", 10)]).is_err());
        assert!(check(&[("image/jpeg", (publishing_limits().page_photo_mib * MIB) + 1)]).is_err());
        assert!(check(&[("video/mp4", (publishing_limits().page_video_mib * MIB) + 1)]).is_err());
        assert!(check(&[("video/mp4", 1), ("image/png", 1)]).is_err());
        assert!(check(&[("video/mp4", 1), ("video/mp4", 1)]).is_err());
        assert!(check(&vec![
            ("image/png", 1);
            publishing_limits().page_max_photos + 1
        ])
        .is_err());
    }

    type Seen = Arc<Mutex<Vec<(String, String)>>>;

    /// Loopback stand-in for Graph: records (path, body) and answers by path.
    async fn mock(reply: fn(&str, usize) -> (StatusCode, Value)) -> (Graph, Seen) {
        let seen: Seen = Arc::default();
        let app = Router::new()
            .fallback(
                move |State(seen): State<Seen>, request: Request| async move {
                    let path = request.uri().path().to_owned();
                    let body = axum::body::to_bytes(request.into_body(), usize::MAX)
                        .await
                        .unwrap_or_default();
                    let count = {
                        let mut seen = seen.lock().unwrap();
                        seen.push((path.clone(), String::from_utf8_lossy(&body).into_owned()));
                        seen.len()
                    };
                    let (status, value) = reply(&path, count);
                    (status, Json(value))
                },
            )
            .with_state(seen.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let endpoints = Graph::default();
        let local = |path: &str, endpoint: &str| {
            let url = reqwest::Url::parse(endpoint).unwrap();
            format!("{base}{path}{}", url.path())
        };
        (
            Graph {
                api: local("", &endpoints.api),
                video: local("/video", &endpoints.video),
            },
            seen,
        )
    }

    fn photo(name: &str) -> Media<'_> {
        Media {
            mime: "image/png",
            name,
            bytes: b"PNGDATA",
        }
    }

    #[tokio::test]
    async fn photos_are_uploaded_unpublished_then_attached_to_one_scheduled_post() {
        let (graph, seen) = mock(|path, count| {
            if path.ends_with("/photos") {
                (StatusCode::OK, json!({ "id": format!("90{count}") }))
            } else if path.ends_with("/feed") {
                (StatusCode::OK, json!({ "id": "1_2" }))
            } else {
                (
                    StatusCode::OK,
                    json!({ "is_published": false, "scheduled_publish_time": 1_900_000_000i64 }),
                )
            }
        })
        .await;
        let id = publish_page(
            &graph,
            "token",
            "1",
            "xin chào",
            &[photo("a.png"), photo("b.png")],
            Some(1_900_000_000),
        )
        .await
        .unwrap();
        assert_eq!(id, "1_2");
        let seen = seen.lock().unwrap();
        assert_eq!(
            seen.iter()
                .map(|(path, _)| path.as_str())
                .collect::<Vec<_>>(),
            [
                "/v24.0/1/photos",
                "/v24.0/1/photos",
                "/v24.0/1/feed",
                "/v24.0/1_2"
            ]
        );
        for needle in [
            "name=\"published\"\r\n\r\nfalse",
            "name=\"temporary\"\r\n\r\ntrue",
            "name=\"source\"; filename=\"a.png\"",
            "PNGDATA",
        ] {
            assert!(seen[0].1.contains(needle), "{needle}");
        }
        for needle in [
            "attached_media%5B0%5D=%7B%22media_fbid%22%3A%22901%22%7D",
            "attached_media%5B1%5D=",
            "published=false",
            "scheduled_publish_time=1900000000",
            "unpublished_content_type=SCHEDULED",
        ] {
            assert!(seen[2].1.contains(needle), "{needle}");
        }
    }

    #[tokio::test]
    async fn a_failed_photo_stops_before_the_post() {
        let (graph, seen) = mock(|_, count| {
            if count == 1 {
                (StatusCode::OK, json!({ "id": "9" }))
            } else {
                (StatusCode::INTERNAL_SERVER_ERROR, json!({}))
            }
        })
        .await;
        let error = publish_page(
            &graph,
            "token",
            "1",
            "",
            &[photo("a.png"), photo("b.png")],
            None,
        )
        .await
        .unwrap_err();
        assert!(matches!(error, PostError::Failed(_)));
        assert_eq!(seen.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn video_goes_to_the_video_host_and_outcomes_are_classified() {
        let video = Media {
            mime: "video/mp4",
            name: "c.mp4",
            bytes: b"MP4",
        };
        let (graph, seen) = mock(|_, _| (StatusCode::OK, json!({ "id": "77" }))).await;
        assert_eq!(
            publish_page(&graph, "token", "1", "mô tả", &[video], None)
                .await
                .unwrap(),
            "77"
        );
        {
            let seen = seen.lock().unwrap();
            assert_eq!(seen.len(), 1);
            assert_eq!(seen[0].0, "/video/v24.0/1/videos");
            assert!(seen[0].1.contains("name=\"description\"\r\n\r\nmô tả"));
        }
        let (graph, _) = mock(|_, _| (StatusCode::BAD_REQUEST, json!({ "error": {} }))).await;
        assert!(matches!(
            publish_page(&graph, "t", "1", "a", &[], None).await,
            Err(PostError::Failed(_))
        ));
        let (graph, _) = mock(|_, _| {
            (
                StatusCode::BAD_REQUEST,
                json!({ "error": { "is_transient": true } }),
            )
        })
        .await;
        assert!(matches!(
            publish_page(&graph, "t", "1", "a", &[], None).await,
            Err(PostError::Unknown(_))
        ));
        let (graph, _) = mock(|_, _| (StatusCode::BAD_GATEWAY, json!({}))).await;
        assert!(matches!(
            publish_page(&graph, "t", "1", "a", &[], None).await,
            Err(PostError::Unknown(_))
        ));
        let (graph, _) = mock(|_, _| (StatusCode::OK, json!({}))).await;
        assert!(matches!(
            publish_page(&graph, "t", "1", "a", &[], None).await,
            Err(PostError::Unknown(_))
        ));
    }
}
