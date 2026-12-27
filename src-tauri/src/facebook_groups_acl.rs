//! Exercises the generated application ACL and IPC dispatch using Tauri's isolated mock runtime.
use tauri::{ipc::{CallbackFn, InvokeBody}, webview::InvokeRequest, WebviewUrl};

#[tauri::command]
fn messenger_facebook_groups_status(slot: String) -> String { format!("status:{slot}") }
#[tauri::command]
fn messenger_sync_facebook_groups(slot: String) -> String { format!("sync:{slot}") }
#[tauri::command]
fn messenger_open_facebook(slot: String) -> String { format!("facebook:{slot}") }
#[tauri::command]
fn unlisted_probe() -> &'static str { "must not be allowed" }

#[test]
fn main_webview_can_dispatch_explicitly_allowed_facebook_commands() {
    let app = tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![messenger_facebook_groups_status, messenger_sync_facebook_groups, messenger_open_facebook, unlisted_probe])
        .build(tauri::generate_context!())
        .expect("mock application");
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", WebviewUrl::default()).build().unwrap();
    let request = |cmd: &str| InvokeRequest {
        cmd: cmd.into(), callback: CallbackFn(0), error: CallbackFn(1),
        url: "tauri://localhost".parse().unwrap(),
        body: InvokeBody::Json(serde_json::json!({"slot":"test-slot"})),
        headers: Default::default(), invoke_key: tauri::test::INVOKE_KEY.into(),
    };
    for (command, expected) in [
        ("messenger_facebook_groups_status", "status:test-slot"),
        ("messenger_sync_facebook_groups", "sync:test-slot"),
        ("messenger_open_facebook", "facebook:test-slot"),
    ] {
        let response = tauri::test::get_ipc_response(&webview, request(command)).expect(command);
        assert_eq!(response.deserialize::<String>().unwrap(), expected);
    }
    assert!(tauri::test::get_ipc_response(&webview, request("unlisted_probe")).is_err());
    let mut remote = request("messenger_facebook_groups_status");
    remote.url = "https://example.com".parse().unwrap();
    assert!(tauri::test::get_ipc_response(&webview, remote).is_err());
}
