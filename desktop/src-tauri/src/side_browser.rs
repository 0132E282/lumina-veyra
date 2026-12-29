//! Trình duyệt nhúng: nửa phải cửa sổ chính là trang web, giao diện app tự thu về nửa trái (CSS `side-open`).
//! Gắn thẳng bằng wry để khung chat vẫn là webview thường của cửa sổ (chế độ nhiều webview làm mất dấu nháy).
//! Trang web ở đây không có cầu nối lệnh của app.
use std::{
    cell::RefCell,
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::{AppHandle, Manager};
use wry::{
    dpi::{LogicalPosition, LogicalSize},
    Rect, WebView, WebViewBuilder,
};

thread_local! {
    /// `WebView` chỉ dùng được trên luồng chính, nơi lệnh đồng bộ và sự kiện cửa sổ chạy.
    static VIEW: RefCell<Option<WebView>> = const { RefCell::new(None) };
}

static SHOWN: AtomicBool = AtomicBool::new(false);

pub fn is_shown() -> bool {
    SHOWN.load(Ordering::Relaxed)
}

/// Trang Messenger/Discord cần nửa phải: cất trình duyệt đi để không che nhau.
pub fn hide() {
    SHOWN.store(false, Ordering::Relaxed);
    VIEW.with_borrow(|view| {
        if let Some(view) = view {
            let _ = view.set_visible(false);
        }
    });
}

/// Bề rộng mà trang dạng máy tính (Shopee, Facebook…) cần; khung hẹp hơn thì thu nhỏ trang cho vừa.
const DESKTOP_WIDTH: f64 = 1200.0;

fn fit(width: f64) -> f64 {
    (width / DESKTOP_WIDTH).clamp(0.6, 1.0)
}

/// Trình duyệt trong app chỉ mở trang web http hoặc https.
fn web_address(raw: &str) -> Result<tauri::Url, String> {
    raw.parse::<tauri::Url>()
        .ok()
        .filter(|url| matches!(url.scheme(), "http" | "https"))
        .ok_or_else(|| "Chỉ mở được địa chỉ web http hoặc https.".to_owned())
}

/// Nửa phải của cửa sổ rộng `width` × `height`.
fn right_half(width: f64, height: f64) -> Rect {
    Rect {
        position: LogicalPosition::new(width / 2.0, 0.0).into(),
        size: LogicalSize::new(width / 2.0, height).into(),
    }
}

fn place(view: &WebView, width: f64, height: f64) -> wry::Result<()> {
    view.set_bounds(right_half(width, height))?;
    view.zoom(fit(width / 2.0))
}

/// Cửa sổ đổi cỡ thì trình duyệt đổi theo.
pub fn resize(width: f64, height: f64) {
    VIEW.with_borrow(|view| {
        if let Some(view) = view {
            let _ = place(view, width, height);
        }
    });
}

/// Mở hoặc ẩn trình duyệt nhúng. Ẩn giữ nguyên trang đang xem. Để đồng bộ cho lệnh chạy trên luồng chính.
#[tauri::command]
pub fn side_browser(app: AppHandle, open: bool, url: Option<String>) -> Result<(), String> {
    let target = url.as_deref().map(web_address).transpose()?;
    let fail = || "Không mở được trình duyệt trong app.".to_owned();
    let window = app.get_webview_window("main").ok_or("Không tìm thấy cửa sổ chính.")?;
    let scale = window.scale_factor().map_err(|_| fail())?;
    let full = window.inner_size().map_err(|_| fail())?.to_logical::<f64>(scale);
    VIEW.with_borrow_mut(|slot| match slot {
        Some(view) => {
            if open {
                place(view, full.width, full.height)?;
                if let Some(target) = &target {
                    view.load_url(target.as_str())?;
                }
            } else {
                view.focus_parent()?;
            }
            view.set_visible(open)
        }
        None if open => {
            let address = target.as_ref().map_or(lumina_desktop_config::GOOGLE_HOME, |url| url.as_str());
            // Cookie nằm trong kho dữ liệu của app nên đăng nhập được giữ qua các lần mở.
            let view = WebViewBuilder::new()
                .with_url(address)
                .with_initialization_script(include_str!("side_browser_bar.js"))
                .with_bounds(right_half(full.width, full.height))
                .build_as_child(&window)?;
            view.zoom(fit(full.width / 2.0))?;
            *slot = Some(view);
            Ok(())
        }
        None => Ok(()),
    })
    .map_err(|_: wry::Error| fail())?;
    SHOWN.store(open, Ordering::Relaxed);
    window
        .eval(format!("document.documentElement.classList.toggle('side-open', {open})"))
        .map_err(|_| fail())
}
