//! Icon ứng dụng cho trang "Máy của tôi" (chỉ macOS). Chỉ ĐỌC `Info.plist` và một tệp `.icns` bên trong gói `.app`,
//! đổi sang PNG 64px bằng công cụ hệ thống `sips` (gọi trực tiếp, không qua shell), cache PNG trong thư mục cache của app
//! (giới hạn số tệp) và trả về data URL. Không đọc bất kỳ nội dung nào ngoài gói `.app`.
use std::path::{Component, Path, PathBuf};

/// Gói `.app` ngoài cùng chứa tệp thực thi, vd `/Applications/Google Chrome.app/Contents/Frameworks/.../Helper.app/Contents/MacOS/x`
/// trả về `/Applications/Google Chrome.app` (helper dùng icon của app cha). Từ chối đường dẫn tương đối, có `..`,
/// hoặc không nằm trong một gói `.app` (phải còn ít nhất một thành phần sau thư mục `.app`).
pub fn bundle_of(exe: &Path) -> Option<PathBuf> {
    if !exe.is_absolute() || exe.components().any(|c| matches!(c, Component::ParentDir | Component::CurDir)) { return None; }
    let mut out = PathBuf::new();
    let mut comps = exe.components().peekable();
    while let Some(c) = comps.next() {
        out.push(c.as_os_str());
        if let Component::Normal(name) = c {
            let s = name.to_string_lossy();
            if s.len() > 4 && s.ends_with(".app") && comps.peek().is_some() { return Some(out); }
        }
    }
    None
}

/// Kiểm tra đường dẫn gói do UI gửi: tuyệt đối, không `..`, thành phần cuối là `*.app`.
pub fn validate_bundle(path: &Path) -> Option<PathBuf> {
    if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir | Component::CurDir)) { return None; }
    let name = path.file_name()?.to_string_lossy();
    if name.len() <= 4 || !name.ends_with(".app") { return None; }
    Some(path.to_path_buf())
}

/// Tên hiển thị của gói (bỏ `.app`).
pub fn bundle_name(bundle: &Path) -> Option<String> {
    bundle.file_stem().map(|s| s.to_string_lossy().into_owned())
}

/// Tên tệp icon trong Info.plist chỉ được là tên đơn giản, không chứa dấu phân cách đường dẫn.
fn safe_icon_name(name: &str) -> Option<String> {
    let n = name.trim();
    if n.is_empty() || n.len() > 100 || n.contains('/') || n.contains('\\') || n.contains("..") || n.contains('\0') { return None; }
    Some(if n.to_ascii_lowercase().ends_with(".icns") { n.to_string() } else { format!("{n}.icns") })
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use base64::Engine;
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    use std::process::{Command, Stdio};

    const MAX_CACHED: usize = 300;
    const MAX_ICNS_BYTES: u64 = 20 * 1024 * 1024;
    const MAX_PNG_BYTES: u64 = 512 * 1024;

    fn cache_dir() -> Option<PathBuf> {
        let dir = dirs::cache_dir()?.join("app.luminaveyra.desktop").join("app-icons");
        std::fs::create_dir_all(&dir).ok()?;
        Some(dir)
    }

    fn icon_file_name(bundle: &Path) -> Option<String> {
        let plist = bundle.join("Contents/Info.plist");
        let out = Command::new("/usr/bin/plutil")
            .args(["-extract", "CFBundleIconFile", "raw", "-o", "-"]).arg(&plist)
            .stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
        if !out.status.success() { return None; }
        safe_icon_name(&String::from_utf8_lossy(&out.stdout))
    }

    fn prune(dir: &Path) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        let mut files: Vec<(std::time::SystemTime, PathBuf)> = rd.flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "png"))
            .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path()))).collect();
        if files.len() <= MAX_CACHED { return; }
        files.sort();
        for (_, p) in files.iter().take(files.len() - MAX_CACHED) { let _ = std::fs::remove_file(p); }
    }

    fn to_data_url(png: &Path) -> Option<String> {
        if std::fs::metadata(png).ok()?.len() > MAX_PNG_BYTES { return None; }
        let bytes = std::fs::read(png).ok()?;
        Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
    }

    pub fn icon_data_url(bundle: &Path) -> Option<String> {
        let canon_bundle = std::fs::canonicalize(bundle).ok()?;
        if !canon_bundle.is_dir() { return None; }
        let icns = std::fs::canonicalize(canon_bundle.join("Contents/Resources").join(icon_file_name(&canon_bundle)?)).ok()?;
        // Tệp icns (kể cả qua symlink) phải nằm trong chính gói này.
        if !icns.starts_with(&canon_bundle) { return None; }
        let meta = std::fs::metadata(&icns).ok()?;
        if !meta.is_file() || meta.len() > MAX_ICNS_BYTES { return None; }
        let mtime = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
        let mut h = DefaultHasher::new();
        (canon_bundle.to_string_lossy().as_ref(), mtime, meta.len()).hash(&mut h);
        let dir = cache_dir()?;
        let png = dir.join(format!("{:016x}.png", h.finish()));
        if png.is_file() { if let Some(url) = to_data_url(&png) { return Some(url); } }
        let tmp = dir.join(format!("{:016x}.{}.tmp", h.finish(), std::process::id()));
        let ok = Command::new("/usr/bin/sips")
            .args(["-s", "format", "png", "-z", "64", "64"]).arg(&icns).arg("--out").arg(&tmp)
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
            .status().map(|s| s.success()).unwrap_or(false);
        if !ok { let _ = std::fs::remove_file(&tmp); return None; }
        if std::fs::rename(&tmp, &png).is_err() { let _ = std::fs::remove_file(&tmp); return None; }
        prune(&dir);
        to_data_url(&png)
    }
}

/// Trả về data URL PNG của gói `.app`, hoặc `None` nếu không có icon / nền tảng không hỗ trợ (UI hiện chữ cái).
#[tauri::command]
pub async fn app_icon(bundle: String) -> Result<Option<String>, String> {
    let Some(path) = validate_bundle(Path::new(&bundle)) else { return Err("Đường dẫn ứng dụng không hợp lệ.".into()) };
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(move || mac::icon_data_url(&path))
            .await.map_err(|e| format!("Không đọc được icon ứng dụng: {e}"))
    }
    #[cfg(not(target_os = "macos"))]
    { let _ = path; Ok(None) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundle_of_accepts_app_paths_and_uses_outermost() {
        assert_eq!(bundle_of(Path::new("/Applications/Safari.app/Contents/MacOS/Safari")), Some(PathBuf::from("/Applications/Safari.app")));
        assert_eq!(
            bundle_of(Path::new("/Applications/Google Chrome.app/Contents/Frameworks/G.framework/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper")),
            Some(PathBuf::from("/Applications/Google Chrome.app")),
        );
    }

    #[test]
    fn bundle_of_rejects_outside_or_unsafe_paths() {
        assert_eq!(bundle_of(Path::new("/usr/local/bin/node")), None);
        assert_eq!(bundle_of(Path::new("/Applications/Safari.app")), None);
        assert_eq!(bundle_of(Path::new("/Applications/Safari.app/../../etc/passwd")), None);
        assert_eq!(bundle_of(Path::new("Safari.app/Contents/MacOS/x")), None);
        assert_eq!(bundle_of(Path::new("/tmp/.app/Contents/x")), None);
    }

    #[test]
    fn validate_bundle_only_accepts_clean_app_dirs() {
        assert!(validate_bundle(Path::new("/Applications/Safari.app")).is_some());
        assert!(validate_bundle(Path::new("/Applications/Safari.app/Contents")).is_none());
        assert!(validate_bundle(Path::new("/Applications/../etc/Evil.app")).is_none());
        assert!(validate_bundle(Path::new("relative/Safari.app")).is_none());
        assert!(validate_bundle(Path::new("/etc/passwd")).is_none());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn extracts_real_icon_when_app_present() {
        let app = Path::new("/System/Applications/Calculator.app");
        if !app.is_dir() { return; }
        let url = mac::icon_data_url(app).expect("icon");
        assert!(url.starts_with("data:image/png;base64,"));
        assert!(mac::icon_data_url(Path::new("/etc")).is_none());
    }

    #[test]
    fn icon_name_must_be_simple() {
        assert_eq!(safe_icon_name("AppIcon").as_deref(), Some("AppIcon.icns"));
        assert_eq!(safe_icon_name("electron.icns").as_deref(), Some("electron.icns"));
        assert_eq!(safe_icon_name("../../x"), None);
        assert_eq!(safe_icon_name("a/b"), None);
        assert_eq!(safe_icon_name(""), None);
    }
}
