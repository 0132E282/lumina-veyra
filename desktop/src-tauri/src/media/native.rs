/// Opens Gemini in a separate, isolated native webview for the user's existing account session.
#[tauri::command]
pub async fn open_gemini_window(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    if let Some(window) = app.get_webview_window("gemini") {
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    let url = lumina_desktop_config::GEMINI_APP
        .parse()
        .map_err(|_| "Địa chỉ Gemini không hợp lệ.".to_owned())?;
    tauri::WebviewWindowBuilder::new(&app, "gemini", tauri::WebviewUrl::External(url))
        .title("Gemini")
        .inner_size(1100.0, 800.0)
        .build()
        .map(|_| ())
        .map_err(|_| "Không mở được cửa sổ Gemini.".to_owned())
}
