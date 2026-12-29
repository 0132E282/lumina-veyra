use crate::transport::http::http_blob_get;
use crate::transport::http::http_blob_put;
use crate::transport::http::http_dispatch;
use crate::transport::http::http_events;
use crate::transport::http::http_video_export;
use axum::{
    extract::DefaultBodyLimit,
    http::StatusCode,
    routing::{get, post},
    Router,
};
use lumina_application::local;
use lumina_config as config;
use lumina_workspace as project;

pub fn router<S: Clone + Send + Sync + 'static>() -> Router<S> {
    Router::new()
        .route(
            config::routes().dispatch.as_str(),
            post(http_dispatch)
                .options(|| async { StatusCode::NO_CONTENT })
                .layer(DefaultBodyLimit::max(project::MAX_JSON_BYTES)),
        )
        .route(
            config::routes().video_export.as_str(),
            post(http_video_export)
                .options(|| async { StatusCode::NO_CONTENT })
                .layer(DefaultBodyLimit::max(local::MAX_EXPORT_BODY_BYTES)),
        )
        .route(
            config::routes().events.as_str(),
            get(http_events).options(|| async { StatusCode::NO_CONTENT }),
        )
        .route(
            config::routes().project_blob.as_str(),
            get(http_blob_get)
                .put(http_blob_put)
                .options(|| async { StatusCode::NO_CONTENT })
                .layer(DefaultBodyLimit::max(project::MAX_BLOB_BYTES)),
        )
}
