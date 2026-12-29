//! Requests are checked against a mock Graph server on loopback; nothing here reaches Facebook or the keychain.
use super::*;
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode, Uri},
    Router,
};
use std::sync::{Arc, Mutex};

#[derive(Clone)]
struct Mock {
    seen: Arc<Mutex<Vec<String>>>,
    status: StatusCode,
    body: Value,
}

async fn handle(
    State(mock): State<Mock>,
    method: axum::http::Method,
    uri: Uri,
    headers: HeaderMap,
    body: String,
) -> (StatusCode, String) {
    assert_eq!(headers["authorization"], "Bearer test-token");
    mock.seen
        .lock()
        .unwrap()
        .push(format!("{method} {uri} {body}"));
    (mock.status, mock.body.to_string())
}

async fn graph(status: u16, body: Value) -> (Graph, Arc<Mutex<Vec<String>>>) {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let mock = Mock {
        seen: seen.clone(),
        status: StatusCode::from_u16(status).unwrap(),
        body,
    };
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let app = Router::new().fallback(handle).with_state(mock);
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (
        Graph {
            base,
            token: "test-token".into(),
        },
        seen,
    )
}

fn run<F: std::future::Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(future)
}

#[test]
fn reads_posts_and_comments_without_leaking_the_next_url() {
    run(async {
        let (api, seen) = graph(200, json!({
            "data": [{"id": "7_1", "story": "Đã thêm ảnh", "created_time": "2026-01-02T03:04:05+0000", "permalink_url": "https://evil.example/x", "comments": {"summary": {"total_count": 4}}}],
            "paging": {"cursors": {"after": "QWZ0ZXI="}, "next": "https://graph.facebook.com/next?access_token=secret"}
        })).await;
        let page = api.posts("7", None).await.unwrap();
        assert_eq!(page["after"], "QWZ0ZXI=");
        assert_eq!(
            page["posts"][0],
            json!({"id": "7_1", "text": "Đã thêm ảnh", "createdTime": "2026-01-02T03:04:05Z", "permalink": null, "commentCount": 4})
        );
        assert!(!page.to_string().contains("secret"));
        assert!(seen.lock().unwrap()[0].starts_with("GET /7/published_posts?fields="));

        let (api, seen) = graph(200, json!({
            "data": [{"id": "1_2", "message": "Giá bao nhiêu?", "from": {"id": "99", "name": "Khách"}, "can_hide": true, "comment_count": 2, "permalink_url": "https://www.facebook.com/1_2",
                "comments": {"data": [{"id": "1_3", "message": "Dạ 100k", "from": {"id": "7", "name": "Shop"}}], "paging": {"cursors": {"after": "abc"}, "next": "x"}}},
              {"id": "../me", "message": "bỏ qua"}],
            "paging": {"cursors": {"after": "last"}}
        })).await;
        let page = api.comments("7", "7_1", Some("QWZ0ZXI=")).await.unwrap();
        assert_eq!(page["comments"].as_array().unwrap().len(), 1);
        assert_eq!(
            page["after"],
            Value::Null,
            "a cursor without `next` is the last page"
        );
        let comment = &page["comments"][0];
        assert_eq!(
            (
                comment["authorName"].as_str(),
                comment["fromPage"].as_bool(),
                comment["canHide"].as_bool()
            ),
            (Some("Khách"), Some(false), Some(true))
        );
        assert_eq!(
            (
                comment["canRemove"].as_bool(),
                comment["repliesAfter"].as_str()
            ),
            (Some(false), Some("abc"))
        );
        assert_eq!(comment["replies"][0]["fromPage"], true);
        let request = seen.lock().unwrap()[0].clone();
        assert!(
            request.starts_with("GET /7_1/comments?")
                && request.contains("filter=toplevel")
                && request.contains("after=QWZ0ZXI%3D"),
            "{request}"
        );
        assert!(api
            .comments("7", "7_1", Some("a&access_token=x"))
            .await
            .is_err());
        assert_eq!(seen.lock().unwrap().len(), 1);
    });
}

#[test]
fn writes_use_the_documented_method_and_path() {
    run(async {
        let (api, seen) = graph(200, json!({"id": "1_9"})).await;
        assert_eq!(
            api.reply("1_2", "  Cảm ơn & chào ").await.unwrap(),
            json!({"id": "1_9", "message": "Cảm ơn & chào"})
        );
        assert!(api.reply("1_2", "   ").await.is_err());
        assert_eq!(
            seen.lock().unwrap().as_slice(),
            ["POST /1_2/comments message=C%E1%BA%A3m+%C6%A1n+%26+ch%C3%A0o"]
        );

        let (api, seen) = graph(200, json!({"success": true})).await;
        api.hide("1_2", true).await.unwrap();
        api.hide("1_2", false).await.unwrap();
        api.delete("1_2").await.unwrap();
        api.like("1_2", true).await.unwrap();
        api.like("1_2", false).await.unwrap();
        assert_eq!(
            seen.lock().unwrap().as_slice(),
            [
                "POST /1_2 is_hidden=true",
                "POST /1_2 is_hidden=false",
                "DELETE /1_2 ",
                "POST /1_2/likes ",
                "DELETE /1_2/likes "
            ]
        );

        let (api, _) = graph(200, json!({"success": false})).await;
        assert_eq!(api.delete("1_2").await.unwrap_err(), WRITE_UNKNOWN);
    });
}

#[test]
fn errors_name_the_missing_permission_and_keep_uncertain_writes_honest() {
    run(async {
        let denied = json!({"error": {"code": 200, "message": "upstream detail"}});
        let (api, _) = graph(403, denied.clone()).await;
        let read = api.replies("7", "1_2", None).await.unwrap_err();
        assert!(
            read.contains("pages_read_user_content") && !read.contains("upstream"),
            "{read}"
        );
        assert!(api
            .hide("1_2", true)
            .await
            .unwrap_err()
            .contains("pages_manage_engagement"));
        let (api, _) = graph(500, json!({})).await;
        assert_eq!(api.reply("1_2", "a").await.unwrap_err(), WRITE_UNKNOWN);
        assert!(map_error(400, br#"{"error":{"code":190}}"#, Need::Read).contains("hết hạn"));
        assert!(map_error(
            400,
            br#"{"error":{"code":100,"error_subcode":33}}"#,
            Need::Read
        )
        .contains("đã bị xóa"));
        assert!(map_error(400, br#"{"error":{"code":100}}"#, Need::Read).contains("100"));
    });
}

#[test]
fn delete_needs_confirmation_and_ids_cannot_change_the_path() {
    run(async {
        let refused = command(
            "facebook_comment_delete",
            json!({"pageId": "7", "commentId": "1_2"}),
        )
        .await
        .unwrap_err();
        assert!(refused.contains("xác nhận"));
        for id in ["", "_", "../me", "1_2/likes", "1?x=1"] {
            assert!(
                command(
                    "facebook_comment_hide",
                    json!({"pageId": "7", "commentId": id, "hidden": true})
                )
                .await
                .is_err(),
                "{id}"
            );
        }
        assert!(command("facebook_comments_posts", json!({"pageId": "me"}))
            .await
            .is_err());
        assert!(command(
            "facebook_comments_posts",
            json!({"pageId": "7", "token": "x"})
        )
        .await
        .is_err());
    });
}

#[test]
fn handled_marks_stay_separate_per_page() {
    let dir = std::env::temp_dir().join(format!("lumina-comment-marks-{}", std::process::id()));
    let path = dir.join("marks.json");
    let _ = std::fs::remove_dir_all(&dir);
    assert!(marks::load(&path, "7").unwrap().is_empty());
    marks::set(&path, "7", "1_2", true).unwrap();
    marks::set(&path, "7", "1_2", true).unwrap();
    marks::set(&path, "8", "1_3", true).unwrap();
    assert_eq!(marks::load(&path, "7").unwrap(), ["1_2"]);
    marks::set(&path, "7", "1_2", false).unwrap();
    assert!(marks::load(&path, "7").unwrap().is_empty());
    assert_eq!(marks::load(&path, "8").unwrap(), ["1_3"]);
    std::fs::write(&path, b"not json").unwrap();
    assert!(marks::set(&path, "7", "1_2", true).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), b"not json");
    std::fs::remove_dir_all(&dir).unwrap();
}
