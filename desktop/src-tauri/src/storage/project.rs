/// Native OS directory picker. Storage policy and file operations belong to the Lumina CLI service.
#[tauri::command]
pub async fn storage_location_pick() -> Result<Option<String>, String> {
    if !cfg!(target_os = "macos") {
        return Err("Máy này chưa hỗ trợ hộp chọn thư mục; hãy dán đường dẫn thư mục.".to_owned());
    }
    tauri::async_runtime::spawn_blocking(|| {
        let output = std::process::Command::new("osascript")
            .args(["-e", "POSIX path of (choose folder with prompt \"Chọn thư mục lưu dữ liệu Lumina Veyra\")"])
            .output()
            .map_err(|_| "Không mở được hộp chọn thư mục.")?;
        if !output.status.success() {
            return Ok(None);
        }
        let chosen = String::from_utf8_lossy(&output.stdout).trim().to_owned();
        Ok((!chosen.is_empty()).then_some(chosen))
    })
    .await
    .map_err(|_| "Không mở được hộp chọn thư mục.".to_owned())?
}
