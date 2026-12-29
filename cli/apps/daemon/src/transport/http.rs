use crate::routes::commands::dispatch_async;
use axum::body::{Body, Bytes};
use axum::extract::{Path as HttpPath, Query, State};
use axum::http::header::{
    ACCESS_CONTROL_ALLOW_HEADERS, ACCESS_CONTROL_ALLOW_METHODS, ACCESS_CONTROL_ALLOW_ORIGIN,
    AUTHORIZATION, ORIGIN, VARY,
};
use axum::http::{
    HeaderValue, Method, Request as HttpRequest, Response as HttpResponse, StatusCode,
};
use axum::middleware::{self, Next};
use axum::response::IntoResponse;
use axum::Json;
use lumina_application::publishing;
use lumina_common::events;
use lumina_protocol::Request;
use lumina_protocol::Response;
use lumina_protocol::SCHEMA_VERSION;
use lumina_providers as ai;
use lumina_workspace as project;
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{self, Write};

#[derive(Clone)]
struct HttpState {
    token: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EventsQuery {
    after: Option<u64>,
}

fn allowed_origin(origin: &str) -> bool {
    matches!(
        origin,
        "tauri://localhost"
            | "http://tauri.localhost"
            | "https://tauri.localhost"
            | "http://localhost:1420"
            | "http://127.0.0.1:1420"
    )
    // `tauri dev` phục vụ giao diện ở cổng 5174 (devUrl); bản phát hành không nhận origin này.
    || (cfg!(debug_assertions) && origin == "http://127.0.0.1:5174")
}

fn constant_time_equal(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    left.iter()
        .zip(right)
        .fold(0u8, |difference, (a, b)| difference | (a ^ b))
        == 0
}

async fn authorize_http(
    State(state): State<HttpState>,
    request: HttpRequest<Body>,
    next: Next,
) -> HttpResponse<Body> {
    let origin = request
        .headers()
        .get(ORIGIN)
        .and_then(|value| value.to_str().ok())
        .filter(|origin| allowed_origin(origin));
    let Some(origin) = origin else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let Ok(origin_header) = HeaderValue::from_str(origin) else {
        return StatusCode::FORBIDDEN.into_response();
    };

    let mut response = if request.method() == Method::OPTIONS {
        let requested_method = request
            .headers()
            .get("access-control-request-method")
            .and_then(|value| value.to_str().ok());
        let requested_headers = request
            .headers()
            .get("access-control-request-headers")
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .split(',')
            .map(|value| value.trim().to_ascii_lowercase())
            .all(|value| value == "authorization" || value == "content-type");
        if !matches!(requested_method, Some("POST" | "GET" | "PUT")) || !requested_headers {
            StatusCode::FORBIDDEN.into_response()
        } else {
            StatusCode::NO_CONTENT.into_response()
        }
    } else {
        let expected = format!("Bearer {}", state.token);
        let provided = request
            .headers()
            .get(AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default();
        if !constant_time_equal(provided.as_bytes(), expected.as_bytes()) {
            StatusCode::UNAUTHORIZED.into_response()
        } else {
            next.run(request).await
        }
    };

    response
        .headers_mut()
        .insert(ACCESS_CONTROL_ALLOW_ORIGIN, origin_header);
    response
        .headers_mut()
        .insert(VARY, HeaderValue::from_static("Origin"));
    response.headers_mut().insert(
        ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("POST, GET, PUT, OPTIONS"),
    );
    response.headers_mut().insert(
        ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Authorization, Content-Type"),
    );
    response
}

pub async fn http_dispatch(Json(request): Json<Request>) -> Json<Response> {
    Json(dispatch_async(request).await)
}

pub async fn http_events(Query(query): Query<EventsQuery>) -> Json<Value> {
    let (events, latest, lost) = events::wait_for_events(query.after.unwrap_or(0)).await;
    Json(json!({ "events": events, "latest": latest, "lost": lost }))
}

/// Video export carries its clips in the request, far above the normal dispatch limit.
pub async fn http_video_export(Json(request): Json<Request>) -> axum::response::Response {
    if request.command != "video_export_start" {
        return StatusCode::BAD_REQUEST.into_response();
    }
    Json(dispatch_async(request).await).into_response()
}

pub async fn http_blob_put(
    HttpPath((id, name)): HttpPath<(String, String)>,
    body: Bytes,
) -> impl IntoResponse {
    match tokio::task::spawn_blocking(move || project::project_store_blob_put(&id, &name, &body))
        .await
    {
        Ok(Ok(())) => StatusCode::NO_CONTENT.into_response(),
        Ok(Err(_)) => StatusCode::BAD_REQUEST.into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

pub async fn http_blob_get(HttpPath((id, name)): HttpPath<(String, String)>) -> impl IntoResponse {
    match tokio::task::spawn_blocking(move || project::project_store_blob_get(&id, &name)).await {
        Ok(Ok(bytes)) => (
            StatusCode::OK,
            [("content-type", "application/octet-stream")],
            Body::from(bytes),
        )
            .into_response(),
        Ok(Err(_)) => StatusCode::NOT_FOUND.into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

/// Ưu tiên cổng mặc định để giao diện điền sẵn; cổng bận thì lấy cổng trống bất kỳ.
async fn bind_listener() -> Result<tokio::net::TcpListener, String> {
    use tokio::net::TcpListener;
    let preferred = TcpListener::bind(("127.0.0.1", lumina_config::routes().service_port)).await;
    let listener = match preferred {
        Ok(listener) => Ok(listener),
        Err(_) => TcpListener::bind("127.0.0.1:0").await,
    };
    listener.map_err(|_| "Không mở được dịch vụ Lumina cục bộ.".to_owned())
}

async fn serve_http() -> Result<(), String> {
    let mut random = [0u8; 32];
    getrandom::fill(&mut random).map_err(|_| "Không tạo được mã phiên dịch vụ an toàn.")?;
    let token = random
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let state = HttpState {
        token: token.clone(),
    };
    let app = crate::routes::http::router()
        .route_layer(middleware::from_fn_with_state(state, authorize_http))
        .with_state(HttpState {
            token: token.clone(),
        });
    publishing::start_scheduler();
    let listener = bind_listener().await?;
    let port = listener
        .local_addr()
        .map_err(|_| "Không xác định được cổng dịch vụ Lumina.")?
        .port();

    let ready = json!({
        "kind": "lumina-service-ready",
        "schemaVersion": SCHEMA_VERSION,
        "port": port,
        "token": token,
    });
    let mut stdout = io::BufWriter::new(io::stdout().lock());
    serde_json::to_writer(&mut stdout, &ready).map_err(|_| "Không gửi được tín hiệu sẵn sàng.")?;
    stdout
        .write_all(b"\n")
        .and_then(|()| stdout.flush())
        .map_err(|_| "Không gửi được tín hiệu sẵn sàng.")?;
    drop(stdout);
    save_session(&ready);

    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .map_err(|_| "Dịch vụ Lumina cục bộ đã dừng.".to_owned())
}

/// Ghi phiên ra tệp chỉ chủ máy đọc được để app desktop tự kết nối. Lỗi ghi thì người dùng dán token tay.
fn save_session(ready: &Value) {
    let Some(dir) = dirs::data_dir().map(|dir| dir.join("app.luminaveyra.desktop")) else {
        return;
    };
    if let Err(error) = write_private(&dir, "cli-session.json", ready.to_string().as_bytes()) {
        eprintln!("Không lưu được phiên CLI cho app: {error}");
    }
}

fn write_private(dir: &std::path::Path, name: &str, bytes: &[u8]) -> io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let path = dir.join(name);
    // Xóa tệp cũ để quyền 0600 luôn được áp dụng khi tạo lại.
    let _ = std::fs::remove_file(&path);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)?.write_all(bytes)
}

/// App không đọc stderr của tiến trình nền, nên ghi chỗ crash ra tệp để còn tìm nguyên nhân.
fn log_panics() {
    let Some(path) =
        dirs::data_dir().map(|dir| dir.join("app.luminaveyra.desktop/lumina-panic.log"))
    else {
        return;
    };
    std::panic::set_hook(Box::new(move |info| {
        use std::io::Write;
        let seconds = std::time::UNIX_EPOCH
            .elapsed()
            .map_or(0, |time| time.as_secs());
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
        {
            let _ = writeln!(file, "{seconds} {info}");
        }
        eprintln!("{info}");
    }));
}

pub fn run() -> io::Result<()> {
    log_panics();
    ai::cli::runtime()
        .block_on(serve_http())
        .map_err(io::Error::other)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transport::jsonl::serve_json_lines;

    #[test]
    fn service_errors_match_across_http_and_json_lines() {
        let request = json!({"requestId":"same-id","schemaVersion":SCHEMA_VERSION,
            "command":"mail_missing_command","input":{}});
        let mut wire = Vec::new();
        let input = format!("\n{request}\n");
        serve_json_lines(input.as_bytes(), &mut wire).unwrap();
        let response = ai::cli::runtime()
            .block_on(http_dispatch(Json(
                serde_json::from_value(request).unwrap(),
            )))
            .0;
        assert_eq!(wire.last(), Some(&b'\n'));
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&wire).unwrap(),
            json!(response)
        );
        assert_eq!(response.request_id, "same-id");
        assert_eq!(response.error.unwrap().code, "INVALID_INPUT");
    }
}
