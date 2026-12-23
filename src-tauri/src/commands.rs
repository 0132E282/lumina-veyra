//! Tauri commands using the typed envelope. Each command parses/validates the untrusted
//! request, checks the caller origin, and returns an envelope with a safe error on failure.

use crate::ipc::{ensure_command_allowed, ensure_trusted_origin, parse_request, IpcError, ResultEnvelope};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AppPingInput {}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPingData {
    pub app_version: &'static str,
    pub platform: &'static str,
}

fn handle_app_ping(request: Value, origin: &str) -> ResultEnvelope<AppPingData> {
    let run = || -> Result<(String, AppPingData), IpcError> {
        let envelope = parse_request::<AppPingInput>(request)?;
        ensure_command_allowed("app_ping", &envelope.request_id)?;
        ensure_trusted_origin(origin, &envelope.request_id)?;
        Ok((
            envelope.request_id,
            AppPingData { app_version: env!("CARGO_PKG_VERSION"), platform: std::env::consts::OS },
        ))
    };
    match run() {
        Ok((id, data)) => ResultEnvelope::ok(&id, data),
        Err(error) => ResultEnvelope::err(error),
    }
}

/// Native invoke smoke command (TST-001): proves React -> typed IPC -> Rust round trip.
#[tauri::command]
pub fn app_ping(webview: tauri::Webview, request: Value) -> ResultEnvelope<AppPingData> {
    let origin = webview.url().map(|u| u.origin().ascii_serialization()).unwrap_or_default();
    handle_app_ping(request, &origin)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ipc::ErrorCode;
    use serde_json::json;

    #[test]
    fn ping_ok_from_app_origin() {
        let r = handle_app_ping(json!({"requestId":"r1","schemaVersion":1,"input":{}}), "tauri://localhost");
        assert!(r.error.is_none());
        assert_eq!(r.request_id, "r1");
    }

    #[test]
    fn ping_rejected_from_remote_origin_and_bad_input() {
        let r = handle_app_ping(json!({"requestId":"r2","schemaVersion":1,"input":{}}), "https://evil.example");
        let e = r.error.unwrap();
        assert_eq!(e.code, ErrorCode::CapabilityUnavailable);
        assert_eq!(e.request_id, "r2");
        let r = handle_app_ping(json!({"requestId":"r3","schemaVersion":1,"input":{"path":"/etc"}}), "tauri://localhost");
        assert_eq!(r.error.unwrap().code, ErrorCode::InvalidInput);
        let r = handle_app_ping(json!("garbage"), "tauri://localhost");
        assert_eq!(r.error.unwrap().request_id, "unknown");
    }
}
