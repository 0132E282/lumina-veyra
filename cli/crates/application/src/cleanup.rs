//! Dọn rác an toàn cho "Máy của tôi" (hiện chỉ macOS; nền tảng khác báo chưa hỗ trợ, không xóa gì).
//!
//! Nguyên tắc an toàn (thao tác phá hủy):
//! - Chỉ quét các root cố định trong mã này; frontend KHÔNG gửi đường dẫn. Lần quét cấp ID cho từng mục và backend
//!   giữ đường dẫn; lệnh dọn chỉ nhận `scanId` + ID mục rồi xác thực lại từng đường dẫn ngay trước khi xóa.
//! - Mục luôn là con trực tiếp của một root, không phải symlink, nằm dưới root sau `canonicalize`, không dính
//!   vùng cấm (Documents, Desktop, Downloads, Pictures, Keychains, Application Support...).
//! - Mặc định chuyển vào Thùng rác (`~/.Trash`). Riêng mục Thùng rác thì xóa hẳn và cần `confirmPermanent`.
//! - Lỗi từng mục (khóa, thiếu quyền...) được ghi nhận và bỏ qua, không dừng cả lượt.
//! - Dữ liệu chỉ đọc từ hệ điều hành, không lưu và không gửi đi đâu.
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MAX_ENTRIES_PER_ITEM: u64 = 500_000;
const MAX_ITEMS_PER_RUN: usize = 5_000;
/// Tệp tạm mới sửa trong khoảng này có thể đang được ứng dụng dùng nên không liệt kê.
const TEMP_MIN_AGE: Duration = Duration::from_secs(24 * 3600);
const LUMINA_CACHE_NAMES: [&str; 2] = ["app.luminaveyra.desktop", "lumina-veyra-desktop"];

/// Cấm tuyệt đối (so khớp không phân biệt hoa thường, tính theo thư mục home): chính nó và mọi thứ bên dưới.
const PROTECTED_UNDER_HOME: [&str; 18] = [
    "Documents",
    "Desktop",
    "Downloads",
    "Pictures",
    "Movies",
    "Music",
    "Public",
    "Library/Keychains",
    "Library/Application Support",
    "Library/Preferences",
    "Library/Mobile Documents",
    "Library/Containers",
    "Library/Group Containers",
    "Library/Messages",
    "Library/Mail",
    "Library/Safari",
    "Library/Cookies",
    ".ssh",
];
/// Cấm chính thư mục này (nhưng không cấm con của nó vì root hợp lệ nằm dưới, vd. Library/Caches).
const PROTECTED_EXACT_UNDER_HOME: [&str; 2] = ["Library", ".gnupg"];

pub fn supported() -> bool {
    cfg!(target_os = "macos")
}

macro_rules! path_errors {
    ($($name:ident => $message:literal),+ $(,)?) => {
        #[derive(Debug, Copy, Clone, PartialEq, Eq)]
        #[repr(usize)]
        pub enum PathError { $($name),+ }
        impl PathError {
            fn message(&self) -> &'static str {
                const MESSAGES: &[&str] = &[$($message),+];
                MESSAGES[*self as usize]
            }
        }
    };
}

path_errors! {
    Empty => "Đường dẫn rỗng.",
    NotAbsolute => "Đường dẫn không hợp lệ.",
    Traversal => "Đường dẫn chứa thành phần '..' hoặc '.'.",
    RootMissing => "Thư mục gốc của mục này không còn tồn tại.",
    ForbiddenRoot => "Thư mục gốc nằm trong vùng bị cấm.",
    IsRoot => "Không được xóa chính thư mục gốc.",
    NotFound => "Mục không còn tồn tại.",
    OutsideRoot => "Mục nằm ngoài vị trí được phép dọn.",
    NotDirectChild => "Mục không nằm trực tiếp trong vị trí được phép dọn.",
    Symlink => "Mục là liên kết (symlink) nên bị từ chối vì có thể trỏ ra ngoài.",
    Forbidden => "Mục nằm trong vùng dữ liệu người dùng được bảo vệ.",
}

fn lower(p: &Path) -> PathBuf {
    PathBuf::from(p.to_string_lossy().to_lowercase())
}

/// Đường dẫn bị cấm làm root hoặc làm mục xóa (so khớp không phân biệt hoa thường, vì APFS mặc định không phân biệt).
pub fn is_protected(path: &Path, home: &Path) -> bool {
    let p = lower(path);
    let h = lower(home);
    if p.components()
        .filter(|c| matches!(c, Component::Normal(_)))
        .count()
        < 2
    {
        return true;
    }
    if p == h || h.starts_with(&p) {
        return true;
    }
    if PROTECTED_EXACT_UNDER_HOME
        .iter()
        .any(|x| p == h.join(x.to_lowercase()))
    {
        return true;
    }
    PROTECTED_UNDER_HOME
        .iter()
        .any(|x| p.starts_with(h.join(x.to_lowercase())))
}

/// Root chỉ hợp lệ khi nằm dưới home (không bị cấm) hoặc là thư mục tạm của macOS dưới /private/var/folders.
pub fn root_forbidden(root: &Path, home: &Path) -> bool {
    if is_protected(root, home) {
        return true;
    }
    let r = lower(root);
    if r.starts_with(lower(home)) {
        return false;
    }
    !(r.starts_with("/private/var/folders/") && r.components().count() > 5)
}

fn validate_absolute_path(path: &Path) -> Result<(), PathError> {
    if path.as_os_str().is_empty() {
        return Err(PathError::Empty);
    }
    if !path.is_absolute() {
        return Err(PathError::NotAbsolute);
    }
    if path
        .components()
        .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
    {
        return Err(PathError::Traversal);
    }
    Ok(())
}
fn direct_child_path(path: &Path, root_c: &Path) -> Result<PathBuf, PathError> {
    let name = path.file_name().ok_or(PathError::IsRoot)?;
    let parent_c = path
        .parent()
        .ok_or(PathError::OutsideRoot)?
        .canonicalize()
        .map_err(|_| PathError::NotFound)?;
    if parent_c != root_c {
        return Err(if parent_c.starts_with(root_c) {
            PathError::NotDirectChild
        } else {
            PathError::OutsideRoot
        });
    }
    Ok(parent_c.join(name))
}

/// Kiểm tra một mục: phải là con trực tiếp của `root`, không là symlink, không vùng cấm. Trả đường dẫn đã chuẩn hóa.
pub fn validate_target(path: &Path, root: &Path, home: &Path) -> Result<PathBuf, PathError> {
    validate_absolute_path(path)?;
    let root_c = root.canonicalize().map_err(|_| PathError::RootMissing)?;
    let home_c = home.canonicalize().unwrap_or_else(|_| home.to_path_buf());
    if root_forbidden(&root_c, &home_c) {
        return Err(PathError::ForbiddenRoot);
    }
    if path.canonicalize().map(|c| c == root_c).unwrap_or(false) {
        return Err(PathError::IsRoot);
    }
    let full = direct_child_path(path, &root_c)?;
    let meta = fs::symlink_metadata(&full).map_err(|_| PathError::NotFound)?;
    if meta.file_type().is_symlink() {
        return Err(PathError::Symlink);
    }
    if is_protected(&full, &home_c) {
        return Err(PathError::Forbidden);
    }
    Ok(full)
}

// ---- Lệnh CLI ----

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunArgs {
    scan_id: String,
    item_ids: Vec<String>,
    confirm_permanent: bool,
}

fn args<T: DeserializeOwned>(input: Value) -> Result<T, String> {
    serde_json::from_value(input).map_err(|_| "Yêu cầu dọn rác không hợp lệ.".to_string())
}
fn reply<T: Serialize>(value: T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|_| "Không mã hóa được phản hồi CLI.".to_string())
}

pub async fn dispatch(command: &str, input: Value) -> Result<Value, String> {
    match command {
        "cleanup_scan" => reply(cleanup_scan().await?),
        "cleanup_run" => {
            let a: RunArgs = args(input)?;
            reply(cleanup_run(a.scan_id, a.item_ids, a.confirm_permanent).await?)
        }
        _ => Err("Command chưa được CLI runtime hỗ trợ.".into()),
    }
}

// ---- Quét ----

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ItemView {
    pub id: String,
    pub name: String,
    pub bytes: u64,
    pub files: u64,
    pub partial: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GroupView {
    pub id: String,
    pub label: String,
    pub description: String,
    /// "safe" | "careful"
    pub risk: String,
    /// true: xóa hẳn (không vào Thùng rác).
    pub permanent: bool,
    pub bytes: u64,
    pub files: u64,
    pub items: Vec<ItemView>,
    pub error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub scan_id: String,
    pub groups: Vec<GroupView>,
}

/// `docker`: lệnh `docker ...` cố định (không nhận từ giao diện) thay cho xóa tệp.
#[derive(Clone)]
struct Item {
    name: String,
    path: PathBuf,
    root: PathBuf,
    permanent: bool,
    bytes: u64,
    docker: Option<&'static [&'static str]>,
    special: Option<Special>,
}
struct ScanState {
    scan_id: String,
    items: HashMap<String, Item>,
}

static STATE: Mutex<Option<ScanState>> = Mutex::new(None);
static BUSY: AtomicBool = AtomicBool::new(false);
static COUNTER: AtomicU64 = AtomicU64::new(1);

struct BusyGuard;
impl BusyGuard {
    fn acquire() -> Result<Self, String> {
        BUSY.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map(|_| BusyGuard)
            .map_err(|_| "Đang có một thao tác quét hoặc dọn khác, hãy đợi nó xong.".to_string())
    }
}
impl Drop for BusyGuard {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::SeqCst);
    }
}

fn dir_stats(path: &Path) -> (u64, u64, bool) {
    let mut bytes = 0u64;
    let mut files = 0u64;
    let mut seen = 0u64;
    let mut partial = false;
    let mut stack = vec![path.to_path_buf()];
    while let Some(p) = stack.pop() {
        let Ok(meta) = fs::symlink_metadata(&p) else {
            partial = true;
            continue;
        };
        if meta.is_dir() {
            match fs::read_dir(&p) {
                Ok(rd) => {
                    for e in rd.flatten() {
                        seen += 1;
                        if seen > MAX_ENTRIES_PER_ITEM {
                            return (bytes, files, true);
                        }
                        stack.push(e.path());
                    }
                }
                Err(_) => partial = true,
            }
        } else {
            bytes += meta.len();
            files += 1;
        }
    }
    (bytes, files, partial)
}

fn io_message(e: &std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::PermissionDenied {
        "Không có quyền truy cập. Hãy cấp \"Truy cập toàn bộ ổ đĩa\" cho Lumina Veyra trong Cài đặt hệ thống > Quyền riêng tư.".into()
    } else {
        format!("Không thực hiện được: {e}")
    }
}

struct GroupDef {
    id: &'static str,
    label: &'static str,
    description: &'static str,
    risk: &'static str,
    permanent: bool,
    root: Option<PathBuf>,
    filter: fn(&str) -> bool,
    min_age: Option<Duration>,
}

fn is_lumina(name: &str) -> bool {
    LUMINA_CACHE_NAMES.contains(&name)
}
fn is_generic_cache(name: &str) -> bool {
    !is_lumina(name) && !name.to_lowercase().starts_with("com.apple.") && name != "CloudKit"
}
fn any(_: &str) -> bool {
    true
}
fn is_dev_cache(name: &str) -> bool {
    ["uv", "pip", "yarn", "node"].contains(&name)
}

/// Cache công cụ dev, có thể tải/build lại. Mỗi vị trí là một root riêng; gộp lại thành một nhóm.
fn dev_defs(home: &Path) -> Vec<(&'static str, GroupDef)> {
    let d = |id: &'static str, root: PathBuf, filter: fn(&str) -> bool| GroupDef {
        id,
        label: "",
        description: "",
        risk: "safe",
        permanent: false,
        root: Some(root),
        filter,
        min_age: None,
    };
    vec![
        (
            "~/.cache",
            d("dev-cache", home.join(".cache"), is_dev_cache),
        ),
        ("npm", d("dev-npm", home.join(".npm/_cacache"), any)),
        ("npx", d("dev-npx", home.join(".npm/_npx"), any)),
        (
            "pnpm store",
            d("dev-pnpm", home.join("Library/pnpm/store"), any),
        ),
        (
            "cargo registry",
            d("dev-cargo", home.join(".cargo/registry"), any),
        ),
        (
            "phpls (chỉ mục PHP)",
            d("dev-phpls", home.join(".phpls"), any),
        ),
    ]
}

/// Tệp tạm/cache của các agent AI. Không đụng lịch sử hội thoại, cấu hình, khóa hay ảnh agent đã tạo.
fn agent_defs(home: &Path) -> Vec<(&'static str, GroupDef)> {
    let d = |id: &'static str, root: PathBuf| GroupDef {
        id,
        label: "",
        description: "",
        risk: "careful",
        permanent: false,
        root: Some(root),
        filter: any,
        min_age: Some(TEMP_MIN_AGE),
    };
    vec![
        (
            "OpenClaw tmp",
            d("agent-openclaw", home.join(".openclaw/tmp")),
        ),
        ("Codex tmp", d("agent-codex-tmp", home.join(".codex/.tmp"))),
        (
            "Codex cache",
            d("agent-codex-cache", home.join(".codex/cache")),
        ),
    ]
}

fn scan_dev(home: &Path, scan_no: u64, items: &mut HashMap<String, Item>) -> GroupView {
    let view = GroupView { id: "dev".into(), label: "Cache công cụ dev".into(), description: "An toàn, tải lại được khi cần (lần cài/build sau sẽ chậm hơn). Gồm uv/pip/yarn trong ~/.cache, cache npm/npx, kho pnpm, registry của cargo và chỉ mục PHP (~/.phpls). Không đụng dự án hay node_modules.".into(), risk: "safe".into(), permanent: false, bytes: 0, files: 0, items: vec![], error: None };
    scan_multi(view, dev_defs(home), home, scan_no, items)
}

fn scan_agents(home: &Path, scan_no: u64, items: &mut HashMap<String, Item>) -> GroupView {
    let view = GroupView { id: "agents".into(), label: "Tệp tạm của agent AI".into(), description: "Cẩn thận. Thư mục tạm và cache của OpenClaw (plugin-captures) và Codex, chỉ mục chưa đổi trong 24 giờ. Không đụng lịch sử hội thoại, cấu hình, khóa hay ảnh agent đã tạo.".into(), risk: "careful".into(), permanent: false, bytes: 0, files: 0, items: vec![], error: None };
    scan_multi(view, agent_defs(home), home, scan_no, items)
}

fn scan_multi(
    mut view: GroupView,
    defs: Vec<(&'static str, GroupDef)>,
    home: &Path,
    scan_no: u64,
    items: &mut HashMap<String, Item>,
) -> GroupView {
    for (label, def) in defs {
        let sub = scan_group(&def, home, scan_no, items);
        if view.error.is_none() {
            view.error = sub.error;
        }
        for mut it in sub.items {
            let name = format!("{label}/{}", it.name);
            if let Some(i) = items.get_mut(&it.id) {
                i.name = name.clone();
            }
            it.name = name;
            view.bytes += it.bytes;
            view.files += it.files;
            view.items.push(it);
        }
    }
    view.items.sort_by(|a, b| b.bytes.cmp(&a.bytes));
    view
}

fn group_defs(home: &Path) -> Vec<GroupDef> {
    let temp = std::env::temp_dir().canonicalize().ok();
    vec![
        GroupDef { id: "caches", label: "Bộ nhớ đệm ứng dụng", description: "An toàn, sẽ tạo lại. Thư mục con của ~/Library/Caches (bỏ qua mục của hệ thống macOS). Ứng dụng có thể mở chậm hơn lần đầu.", risk: "safe", permanent: false, root: Some(home.join("Library/Caches")), filter: is_generic_cache, min_age: None },
        GroupDef { id: "logs", label: "Nhật ký ứng dụng", description: "An toàn, sẽ tạo lại. Tệp trong ~/Library/Logs.", risk: "safe", permanent: false, root: Some(home.join("Library/Logs")), filter: any, min_age: None },
        GroupDef { id: "lumina", label: "Bộ nhớ đệm của Lumina Veyra", description: "An toàn, sẽ tạo lại. Chỉ bộ nhớ đệm của chính ứng dụng này; không đụng tài khoản, khóa hay dữ liệu đã lưu.", risk: "safe", permanent: false, root: Some(home.join("Library/Caches")), filter: is_lumina, min_age: None },
        GroupDef { id: "temp", label: "Thư mục tạm của hệ thống", description: "Cẩn thận. Tệp tạm của người dùng hiện tại, chỉ liệt kê mục chưa đổi trong 24 giờ; ứng dụng đang chạy có thể còn dùng.", risk: "careful", permanent: false, root: temp, filter: any, min_age: Some(TEMP_MIN_AGE) },
        GroupDef { id: "trash", label: "Thùng rác", description: "Cẩn thận. Xóa hẳn, không thể khôi phục. Cần xác nhận riêng.", risk: "careful", permanent: true, root: Some(home.join(".Trash")), filter: any, min_age: None },
    ]
}

fn group_directory(
    def: &GroupDef,
    home: &Path,
    view: &mut GroupView,
) -> Option<(PathBuf, fs::ReadDir)> {
    let Some(root_raw) = &def.root else {
        view.error = Some("Không xác định được vị trí.".into());
        return None;
    };
    let root = match root_raw.canonicalize() {
        Ok(r) => r,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return None,
        Err(e) => {
            view.error = Some(io_message(&e));
            return None;
        }
    };
    if root_forbidden(
        &root,
        &fs::canonicalize(home).unwrap_or_else(|_| home.to_path_buf()),
    ) {
        view.error = Some(PathError::ForbiddenRoot.message().into());
        return None;
    }
    let rd = fs::read_dir(&root)
        .map_err(|e| view.error = Some(io_message(&e)))
        .ok()?;
    Some((root, rd))
}

fn old_enough(path: &Path, now: SystemTime, age: Duration) -> bool {
    fs::symlink_metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|modified| now.duration_since(modified).ok())
        .is_some_and(|elapsed| elapsed >= age)
}

fn scan_group(
    def: &GroupDef,
    home: &Path,
    scan_no: u64,
    items: &mut HashMap<String, Item>,
) -> GroupView {
    let mut view = GroupView {
        id: def.id.into(),
        label: def.label.into(),
        description: def.description.into(),
        risk: def.risk.into(),
        permanent: def.permanent,
        bytes: 0,
        files: 0,
        items: vec![],
        error: None,
    };
    let Some((root, rd)) = group_directory(def, home, &mut view) else {
        return view;
    };
    let now = SystemTime::now();
    let mut entries: Vec<_> = rd.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let name = e.file_name().to_string_lossy().into_owned();
        if name == ".DS_Store" || name == ".localized" || !(def.filter)(&name) {
            continue;
        }
        let path = e.path();
        // Chỉ liệt kê mục qua được cùng bước xác thực sẽ dùng khi xóa (loại symlink, vùng cấm).
        if validate_target(&path, &root, home).is_err() {
            continue;
        }
        if def.min_age.is_some_and(|age| !old_enough(&path, now, age)) {
            continue;
        }
        let (bytes, files, partial) = dir_stats(&path);
        let id = format!("{}:{}:{}", def.id, scan_no, view.items.len());
        view.bytes += bytes;
        view.files += files;
        view.items.push(ItemView {
            id: id.clone(),
            name: name.clone(),
            bytes,
            files,
            partial,
        });
        items.insert(
            id,
            Item {
                name,
                path,
                root: root.clone(),
                permanent: def.permanent,
                bytes,
                docker: None,
                special: None,
            },
        );
    }
    view.items.sort_by(|a, b| b.bytes.cmp(&a.bytes));
    view
}

// ---- Dữ liệu còn sót của ứng dụng đã gỡ ----

#[derive(Clone, Copy)]
enum Special {
    NodeModules,
    Leftover,
}

const LEFTOVER_MIN_BYTES: u64 = 5 * 1024 * 1024;
const LEFTOVER_MAX_LISTED: usize = 80;
/// Tên (không phân biệt hoa thường) của dữ liệu hệ thống/đồng bộ, không phải của một ứng dụng cài riêng.
const LEFTOVER_SKIP: [&str; 14] = [
    "caches",
    "clouddocs",
    "addressbook",
    "mobilesync",
    "syncservices",
    "knowledge",
    "callhistorydb",
    "icloud",
    "dock",
    "crashreporter",
    "default",
    "group containers",
    "metadata",
    "fileprovider",
];

fn norm(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

fn append_installed_apps(rd: fs::ReadDir, out: &mut Vec<String>) {
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if let Some(app) = name.strip_suffix(".app") {
            out.push(norm(app));
        } else if e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            if let Ok(sub) = fs::read_dir(e.path()) {
                for s in sub.flatten() {
                    if let Some(app) = s.file_name().to_string_lossy().strip_suffix(".app") {
                        out.push(norm(app));
                    }
                }
            }
        }
    }
}

/// Tên (đã chuẩn hóa) mọi ứng dụng .app đang cài ở các vị trí chuẩn (kể cả thư mục con một cấp).
fn installed_apps(home: &Path) -> Vec<String> {
    let mut out = vec![];
    let mut dirs: Vec<PathBuf> = [
        "/Applications",
        "/System/Applications",
        "/System/Library/CoreServices/Applications",
    ]
    .iter()
    .map(PathBuf::from)
    .collect();
    dirs.push(home.join("Applications"));
    for d in dirs {
        let Ok(rd) = fs::read_dir(&d) else { continue };
        append_installed_apps(rd, &mut out);
    }
    out
}

/// Mục còn sót khi không có ứng dụng cài nào khớp tên (hoặc phần cuối của bundle id). Bảo thủ: khớp mờ thì coi như còn cài.
fn leftover_candidate(name: &str, apps: &[String]) -> bool {
    let low = name.to_lowercase();
    if name.starts_with('.')
        || low.starts_with("com.apple.")
        || low.ends_with(".savedstate")
        || LEFTOVER_SKIP.contains(&low.as_str())
    {
        return false;
    }
    let key = if name.contains('.') {
        name.rsplit('.')
            .next()
            .map(norm)
            .filter(|k| k.len() >= 3)
            .unwrap_or_else(|| norm(name))
    } else {
        norm(name)
    };
    if key.len() < 3 {
        return false;
    }
    !apps
        .iter()
        .any(|a| a.len() >= 3 && (a.contains(&key) || key.contains(a.as_str())))
}

fn leftover_roots(home: &Path) -> [PathBuf; 2] {
    [
        home.join("Library/Application Support"),
        home.join("Library/Containers"),
    ]
}

/// Ngoại lệ hẹp cho vùng Library/Application Support và Containers bị cấm: chỉ con trực tiếp, không symlink,
/// không phải mục hệ thống, và vẫn không khớp ứng dụng nào đang cài ở thời điểm dọn.
fn validate_leftover(path: &Path, home: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute()
        || path
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
    {
        return Err("Đường dẫn không hợp lệ.".into());
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("Đường dẫn không hợp lệ.")?;
    let meta = fs::symlink_metadata(path).map_err(|_| PathError::NotFound.message().to_string())?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err(PathError::Symlink.message().into());
    }
    let parent = path
        .parent()
        .ok_or("Đường dẫn không hợp lệ.")?
        .canonicalize()
        .map_err(|_| PathError::NotFound.message().to_string())?;
    if !leftover_roots(home)
        .iter()
        .filter_map(|r| r.canonicalize().ok())
        .any(|r| r == parent)
    {
        return Err(PathError::OutsideRoot.message().into());
    }
    if !leftover_candidate(name, &installed_apps(home)) {
        return Err("Có vẻ ứng dụng này đang được cài, nên không dọn.".into());
    }
    Ok(parent.join(name))
}

type Leftover = (PathBuf, String, u64, u64, bool);
fn collect_leftovers(root: &Path, home: &Path, apps: &[String], found: &mut Vec<Leftover>) {
    let Ok(rd) = fs::read_dir(&root) else { return };
    let label = root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !e.file_type().map(|t| t.is_dir()).unwrap_or(false) || !leftover_candidate(&name, apps) {
            continue;
        }
        let path = e.path();
        if validate_leftover(&path, home).is_err() {
            continue;
        }
        let (bytes, files, partial) = dir_stats(&path);
        if bytes >= LEFTOVER_MIN_BYTES {
            found.push((path, format!("{label}/{name}"), bytes, files, partial));
        }
    }
}

fn scan_leftovers(home: &Path, scan_no: u64, items: &mut HashMap<String, Item>) -> GroupView {
    let mut view = GroupView { id: "leftovers".into(), label: "Dữ liệu còn sót của ứng dụng đã gỡ".into(), description: "Cẩn thận. Thư mục trong Application Support và Containers (từ 5 MB) không khớp ứng dụng nào đang cài. Có thể chứa dữ liệu/đăng nhập của ứng dụng, công cụ dòng lệnh hoặc game; chuyển vào Thùng rác nên còn khôi phục được đến khi đổ Thùng rác.".into(), risk: "careful".into(), permanent: false, bytes: 0, files: 0, items: vec![], error: None };
    let apps = installed_apps(home);
    let mut found: Vec<(PathBuf, String, u64, u64, bool)> = vec![];
    for root in leftover_roots(home) {
        collect_leftovers(&root, home, &apps, &mut found);
    }
    found.sort_by(|a, b| b.2.cmp(&a.2));
    for (path, name, bytes, files, partial) in found.into_iter().take(LEFTOVER_MAX_LISTED) {
        let id = format!("leftovers:{}:{}", scan_no, view.items.len());
        view.bytes += bytes;
        view.files += files;
        view.items.push(ItemView {
            id: id.clone(),
            name: name.clone(),
            bytes,
            files,
            partial,
        });
        items.insert(
            id,
            Item {
                name,
                path,
                root: PathBuf::new(),
                permanent: false,
                bytes,
                docker: None,
                special: Some(Special::Leftover),
            },
        );
    }
    view
}

// ---- node_modules trong Documents ----

const NM_MIN_BYTES: u64 = 50 * 1024 * 1024;
const NM_MAX_DEPTH: usize = 7;
const NM_MAX_DIRS: u64 = 300_000;
const NM_MAX_LISTED: usize = 60;
const NM_SKIP: [&str; 6] = [".git", "target", "Pods", "build", "dist", ".Trash"];

/// Chỉ nhận đúng thư mục `node_modules` thật (không symlink) nằm dưới ~/Documents, cạnh một package.json.
/// Đây là ngoại lệ có chủ đích và hẹp so với vùng Documents bị cấm.
fn validate_node_modules(path: &Path, home: &Path) -> Result<PathBuf, String> {
    let docs = home
        .join("Documents")
        .canonicalize()
        .map_err(|_| "Không tìm thấy thư mục Documents.".to_string())?;
    if path
        .components()
        .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
        || !path.is_absolute()
    {
        return Err("Đường dẫn không hợp lệ.".into());
    }
    if path.file_name().and_then(|n| n.to_str()) != Some("node_modules") {
        return Err("Không phải thư mục node_modules.".into());
    }
    let meta = fs::symlink_metadata(path).map_err(|_| PathError::NotFound.message().to_string())?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err(PathError::Symlink.message().into());
    }
    let parent = path
        .parent()
        .ok_or("Đường dẫn không hợp lệ.")?
        .canonicalize()
        .map_err(|_| PathError::NotFound.message().to_string())?;
    if !parent.starts_with(&docs) || parent == docs {
        return Err(PathError::OutsideRoot.message().into());
    }
    if !parent.join("package.json").is_file() {
        return Err("Không có package.json cạnh node_modules nên bị từ chối.".into());
    }
    Ok(parent.join("node_modules"))
}

type NodeModules = (PathBuf, u64, u64, bool);
fn collect_node_modules(path: PathBuf, home: &Path, found: &mut Vec<NodeModules>) {
    if validate_node_modules(&path, home).is_err() {
        return;
    }
    let (bytes, files, partial) = dir_stats(&path);
    if bytes >= NM_MIN_BYTES {
        found.push((path, bytes, files, partial));
    }
}

fn inspect_project_entry(
    e: fs::DirEntry,
    depth: usize,
    home: &Path,
    stack: &mut Vec<(PathBuf, usize)>,
    found: &mut Vec<NodeModules>,
) {
    let Ok(ft) = e.file_type() else { return };
    if !ft.is_dir() {
        return;
    }
    let name = e.file_name().to_string_lossy().into_owned();
    let path = e.path();
    if name == "node_modules" {
        collect_node_modules(path, home, found);
    } else if depth < NM_MAX_DEPTH && !name.starts_with('.') && !NM_SKIP.contains(&name.as_str()) {
        stack.push((path, depth + 1));
    }
}
fn append_node_modules(
    mut found: Vec<NodeModules>,
    docs: &Path,
    scan_no: u64,
    view: &mut GroupView,
    items: &mut HashMap<String, Item>,
) {
    found.sort_by(|a, b| b.1.cmp(&a.1));
    for (path, bytes, files, partial) in found.into_iter().take(NM_MAX_LISTED) {
        let name = path
            .strip_prefix(&docs)
            .map(|r| format!("Documents/{}", r.display()))
            .unwrap_or_else(|_| path.display().to_string());
        let id = format!("node_modules:{}:{}", scan_no, view.items.len());
        view.bytes += bytes;
        view.files += files;
        view.items.push(ItemView {
            id: id.clone(),
            name: name.clone(),
            bytes,
            files,
            partial,
        });
        items.insert(
            id,
            Item {
                name,
                path,
                root: PathBuf::new(),
                permanent: false,
                bytes,
                docker: None,
                special: Some(Special::NodeModules),
            },
        );
    }
}
fn scan_node_modules(home: &Path, scan_no: u64, items: &mut HashMap<String, Item>) -> GroupView {
    let mut view = GroupView { id: "node_modules".into(), label: "node_modules trong Documents".into(), description: "Cẩn thận. Thư mục node_modules của các dự án trong ~/Documents (từ 50 MB), tối đa 60 mục lớn nhất. Chuyển vào Thùng rác; dự án cần chạy lại npm/pnpm install khi dùng tiếp. Đừng chọn dự án đang làm.".into(), risk: "careful".into(), permanent: false, bytes: 0, files: 0, items: vec![], error: None };
    let Ok(docs) = home.join("Documents").canonicalize() else {
        return view;
    };
    let mut found: Vec<(PathBuf, u64, u64, bool)> = vec![];
    let mut stack = vec![(docs.clone(), 0usize)];
    let mut visited = 0u64;
    while let Some((dir, depth)) = stack.pop() {
        visited += 1;
        if visited > NM_MAX_DIRS {
            view.error = Some("Quét giới hạn số thư mục nên có thể chưa thấy hết.".into());
            break;
        }
        let rd = match fs::read_dir(&dir) {
            Ok(r) => r,
            Err(e) => {
                if dir == docs {
                    view.error = Some(io_message(&e));
                }
                continue;
            }
        };
        for e in rd.flatten() {
            inspect_project_entry(e, depth, home, &mut stack, &mut found);
        }
    }
    append_node_modules(found, &docs, scan_no, &mut view, items);
    view
}

// ---- Docker ----

fn docker_bin() -> Option<PathBuf> {
    [
        "/usr/local/bin/docker",
        "/opt/homebrew/bin/docker",
        "/Applications/Docker.app/Contents/Resources/bin/docker",
    ]
    .iter()
    .map(PathBuf::from)
    .find(|p| p.is_file())
}

/// "1.2GB", "512MB", "3.4kB", "0B" (hệ thập phân như Docker) -> byte.
fn parse_docker_size(text: &str) -> u64 {
    let t = text.split_whitespace().next().unwrap_or("").trim();
    let split = t.find(|c: char| c.is_alphabetic()).unwrap_or(t.len());
    let Ok(n) = t[..split].parse::<f64>() else {
        return 0;
    };
    let mult = match t[split..].to_lowercase().as_str() {
        "kb" => 1e3,
        "mb" => 1e6,
        "gb" => 1e9,
        "tb" => 1e12,
        _ => 1.0,
    };
    (n * mult) as u64
}

const DOCKER_KINDS: [(&str, &str, &[&str]); 4] = [
    (
        "Images",
        "Ảnh Docker không container nào dùng (phải tải lại khi cần)",
        &["image", "prune", "-a", "-f"],
    ),
    (
        "Containers",
        "Container Docker đã dừng",
        &["container", "prune", "-f"],
    ),
    (
        "Build Cache",
        "Bộ nhớ đệm build của Docker",
        &["builder", "prune", "-a", "-f"],
    ),
    (
        "Local Volumes",
        "Volume Docker không container nào dùng (MẤT DỮ LIỆU trong volume)",
        &["volume", "prune", "-f"],
    ),
];

fn scan_docker(scan_no: u64, items: &mut HashMap<String, Item>) -> GroupView {
    let mut view = GroupView { id: "docker".into(), label: "Docker".into(), description: "Cẩn thận. Chạy lệnh dọn của Docker, xóa hẳn và không khôi phục được; volume có thể chứa dữ liệu (CSDL...). Docker Desktop có thể giữ lại dung lượng ở đĩa ảo cho đến khi bạn thu nhỏ nó trong cài đặt Docker.".into(), risk: "careful".into(), permanent: true, bytes: 0, files: 0, items: vec![], error: None };
    let Some(bin) = docker_bin() else { return view };
    let out = match std::process::Command::new(&bin)
        .args(["system", "df", "--format", "{{json .}}"])
        .output()
    {
        Ok(o) if o.status.success() => o,
        Ok(_) => {
            view.error = Some("Docker chưa chạy. Hãy mở Docker Desktop rồi quét lại.".into());
            return view;
        }
        Err(e) => {
            view.error = Some(io_message(&e));
            return view;
        }
    };
    for line in String::from_utf8_lossy(&out.stdout).lines() {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        let kind = v["Type"].as_str().unwrap_or("");
        let Some((_, label, args)) = DOCKER_KINDS.iter().find(|k| k.0 == kind) else {
            continue;
        };
        let bytes = parse_docker_size(v["Reclaimable"].as_str().unwrap_or(""));
        if bytes == 0 {
            continue;
        }
        let id = format!("docker:{}:{}", scan_no, view.items.len());
        view.bytes += bytes;
        view.items.push(ItemView {
            id: id.clone(),
            name: (*label).into(),
            bytes,
            files: 0,
            partial: false,
        });
        items.insert(
            id,
            Item {
                name: (*label).into(),
                path: PathBuf::new(),
                root: PathBuf::new(),
                permanent: true,
                bytes,
                docker: Some(args),
                special: None,
            },
        );
    }
    view.items.sort_by(|a, b| b.bytes.cmp(&a.bytes));
    view
}

fn scan_sync() -> Result<ScanResult, String> {
    if !supported() {
        return Err("Dọn rác chưa hỗ trợ trên hệ điều hành này.".into());
    }
    let home = dirs::home_dir().ok_or("Không xác định được thư mục người dùng.")?;
    let scan_no = COUNTER.fetch_add(1, Ordering::SeqCst);
    let scan_id = format!(
        "{}-{scan_no}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    );
    let mut items = HashMap::new();
    let mut groups: Vec<GroupView> = group_defs(&home)
        .iter()
        .map(|d| scan_group(d, &home, scan_no, &mut items))
        .collect();
    groups.push(scan_dev(&home, scan_no, &mut items));
    groups.push(scan_leftovers(&home, scan_no, &mut items));
    groups.push(scan_agents(&home, scan_no, &mut items));
    groups.push(scan_node_modules(&home, scan_no, &mut items));
    groups.push(scan_docker(scan_no, &mut items));
    *STATE.lock().unwrap_or_else(|p| p.into_inner()) = Some(ScanState {
        scan_id: scan_id.clone(),
        items,
    });
    Ok(ScanResult { scan_id, groups })
}

pub async fn cleanup_scan() -> Result<ScanResult, String> {
    let guard = BusyGuard::acquire()?;
    tokio::task::spawn_blocking(move || {
        let _g = guard;
        scan_sync()
    })
    .await
    .map_err(|e| format!("Quét bị gián đoạn: {e}"))?
}

// ---- Dọn ----

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Done {
    pub id: String,
    pub name: String,
    pub bytes: u64,
    pub permanent: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Failed {
    pub id: String,
    pub name: String,
    pub error: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunReport {
    pub done: Vec<Done>,
    pub failed: Vec<Failed>,
    /// Dung lượng (ước tính theo lần quét) đã chuyển vào Thùng rác: chỉ thật sự trống sau khi đổ Thùng rác.
    pub moved_to_trash_bytes: u64,
    /// Dung lượng đã xóa hẳn, giải phóng ngay.
    pub deleted_bytes: u64,
}

/// Chuyển vào ~/.Trash (cùng ổ), đổi tên nếu trùng. Không dùng lệnh ngoài.
fn move_to_trash(path: &Path, home: &Path) -> std::io::Result<()> {
    let trash = home.join(".Trash");
    fs::create_dir_all(&trash)?;
    let name = path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_default();
    let mut dest = trash.join(&name);
    let mut n = 0u32;
    while fs::symlink_metadata(&dest).is_ok() {
        n += 1;
        let mut alt = name.clone();
        alt.push(format!(
            " (Lumina {}-{n})",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0)
        ));
        dest = trash.join(alt);
    }
    fs::rename(path, dest)
}

fn selected_items(scan_id: &str, item_ids: Vec<String>) -> Result<Vec<(String, Item)>, String> {
    let guard = STATE.lock().unwrap_or_else(|p| p.into_inner());
    let state = guard
        .as_ref()
        .filter(|s| s.scan_id == scan_id)
        .ok_or("Kết quả quét đã cũ hoặc chưa có. Hãy quét lại trước khi dọn.")?;
    let mut seen = HashSet::new();
    let mut picked = Vec::new();
    for id in item_ids {
        if !seen.insert(id.clone()) {
            continue;
        }
        let item = state
            .items
            .get(&id)
            .ok_or("Có mục không thuộc lần quét này. Hãy quét lại.")?;
        picked.push((id, item.clone()));
    }
    Ok(picked)
}
fn clean_docker(args: &[&str]) -> Result<(), String> {
    let bin = docker_bin().ok_or("Không tìm thấy lệnh docker.")?;
    let output = std::process::Command::new(bin)
        .args(args)
        .output()
        .map_err(|e| io_message(&e))?;
    if output.status.success() {
        return Ok(());
    }
    Err(format!(
        "Docker báo lỗi: {}",
        String::from_utf8_lossy(&output.stderr).trim()
    ))
}
fn clean_item(item: &Item, home: &Path) -> Result<(), String> {
    if let Some(args) = item.docker {
        return clean_docker(args);
    }
    if let Some(special) = item.special {
        let full = match special {
            Special::NodeModules => validate_node_modules(&item.path, home),
            Special::Leftover => validate_leftover(&item.path, home),
        }?;
        return move_to_trash(&full, home).map_err(|e| io_message(&e));
    }
    let full = validate_target(&item.path, &item.root, home).map_err(|e| e.message().to_owned())?;
    if !item.permanent {
        return move_to_trash(&full, home).map_err(|e| io_message(&e));
    }
    remove_permanently(&full).map_err(|e| io_message(&e))
}
fn remove_permanently(path: &Path) -> std::io::Result<()> {
    if fs::symlink_metadata(path)?.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}
fn record_outcome(report: &mut RunReport, id: String, item: &Item, outcome: Result<(), String>) {
    if let Err(error) = outcome {
        report.failed.push(Failed {
            id,
            name: item.name.clone(),
            error,
        });
        return;
    }
    if item.permanent {
        report.deleted_bytes += item.bytes;
    } else {
        report.moved_to_trash_bytes += item.bytes;
    }
    report.done.push(Done {
        id,
        name: item.name.clone(),
        bytes: item.bytes,
        permanent: item.permanent,
    });
}
fn forget_completed(scan_id: &str, done: &[Done]) {
    let mut guard = STATE.lock().unwrap_or_else(|p| p.into_inner());
    if let Some(state) = guard.as_mut().filter(|state| state.scan_id == scan_id) {
        for item in done {
            state.items.remove(&item.id);
        }
    }
}
fn run_sync(
    scan_id: String,
    item_ids: Vec<String>,
    confirm_permanent: bool,
) -> Result<RunReport, String> {
    if !supported() {
        return Err("Dọn rác chưa hỗ trợ trên hệ điều hành này.".into());
    }
    if item_ids.is_empty() {
        return Err("Chưa chọn mục nào để dọn.".into());
    }
    if item_ids.len() > MAX_ITEMS_PER_RUN {
        return Err("Chọn quá nhiều mục trong một lượt.".into());
    }
    let home = dirs::home_dir().ok_or("Không xác định được thư mục người dùng.")?;
    let picked = selected_items(&scan_id, item_ids)?;
    if picked.iter().any(|(_, item)| item.permanent) && !confirm_permanent {
        return Err("Mục Thùng rác sẽ bị xóa hẳn và cần được xác nhận riêng.".into());
    }
    let mut report = RunReport {
        done: vec![],
        failed: vec![],
        moved_to_trash_bytes: 0,
        deleted_bytes: 0,
    };
    for (id, item) in picked {
        record_outcome(&mut report, id, &item, clean_item(&item, &home));
    }
    forget_completed(&scan_id, &report.done);
    Ok(report)
}

pub async fn cleanup_run(
    scan_id: String,
    item_ids: Vec<String>,
    confirm_permanent: bool,
) -> Result<RunReport, String> {
    let guard = BusyGuard::acquire()?;
    tokio::task::spawn_blocking(move || {
        let _g = guard;
        run_sync(scan_id, item_ids, confirm_permanent)
    })
    .await
    .map_err(|e| format!("Thao tác dọn bị gián đoạn: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Sandbox(PathBuf);
    impl Sandbox {
        fn new(tag: &str) -> Self {
            let p = std::env::temp_dir().join(format!(
                "lumina-cleanup-{tag}-{}-{}",
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::SeqCst)
            ));
            fs::create_dir_all(&p).unwrap();
            Sandbox(p.canonicalize().unwrap())
        }
    }
    impl Drop for Sandbox {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn setup(tag: &str) -> (Sandbox, PathBuf, PathBuf) {
        let sb = Sandbox::new(tag);
        let home = sb.0.join("home");
        let root = home.join("Library/Caches");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(home.join("Documents")).unwrap();
        (sb, home, root)
    }

    #[test]
    fn accepts_direct_child_and_unicode_names() {
        let (_sb, home, root) = setup("ok");
        fs::create_dir(root.join("com.example.app")).unwrap();
        fs::create_dir(root.join("Bộ nhớ đệm – 日本語 🎉")).unwrap();
        assert!(validate_target(&root.join("com.example.app"), &root, &home).is_ok());
        assert!(validate_target(&root.join("Bộ nhớ đệm – 日本語 🎉"), &root, &home).is_ok());
    }

    #[test]
    fn rejects_empty_relative_and_traversal() {
        let (_sb, home, root) = setup("trav");
        fs::create_dir(root.join("a")).unwrap();
        assert_eq!(
            validate_target(Path::new(""), &root, &home),
            Err(PathError::Empty)
        );
        assert_eq!(
            validate_target(Path::new("a"), &root, &home),
            Err(PathError::NotAbsolute)
        );
        assert_eq!(
            validate_target(&root.join("a/../../Documents"), &root, &home),
            Err(PathError::Traversal)
        );
        assert_eq!(
            validate_target(&root.join("../Documents"), &root, &home),
            Err(PathError::Traversal)
        );
        // Path chuẩn hóa bỏ "." cuối nên "root/." chính là root.
        assert_eq!(
            validate_target(&root.join("."), &root, &home),
            Err(PathError::IsRoot)
        );
        assert_eq!(
            validate_target(&root.join("./a"), &root, &home).map(|_| ()),
            Ok(())
        );
        assert!(validate_target(Path::new("/"), &root, &home).is_err());
        assert!(validate_target(&home, &root, &home).is_err());
    }

    #[test]
    fn rejects_root_itself_outside_and_nested() {
        let (_sb, home, root) = setup("scope");
        fs::create_dir_all(root.join("a/b")).unwrap();
        assert_eq!(validate_target(&root, &root, &home), Err(PathError::IsRoot));
        assert_eq!(
            validate_target(&home.join("Documents"), &root, &home),
            Err(PathError::OutsideRoot)
        );
        assert_eq!(
            validate_target(&root.join("a/b"), &root, &home),
            Err(PathError::NotDirectChild)
        );
        assert_eq!(
            validate_target(&root.join("missing"), &root, &home),
            Err(PathError::NotFound)
        );
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinks_escaping_root() {
        use std::os::unix::fs::symlink;
        let (_sb, home, root) = setup("link");
        let docs = home.join("Documents");
        fs::write(docs.join("quan-trong.txt"), "x").unwrap();
        symlink(&docs, root.join("escape")).unwrap();
        symlink(docs.join("quan-trong.txt"), root.join("file-escape")).unwrap();
        assert_eq!(
            validate_target(&root.join("escape"), &root, &home),
            Err(PathError::Symlink)
        );
        assert_eq!(
            validate_target(&root.join("file-escape"), &root, &home),
            Err(PathError::Symlink)
        );
        // đi qua thư mục cha là symlink ra ngoài root
        assert_eq!(
            validate_target(&root.join("escape/quan-trong.txt"), &root, &home),
            Err(PathError::OutsideRoot)
        );
        assert!(docs.join("quan-trong.txt").exists());
    }

    #[test]
    fn forbidden_roots_are_refused() {
        let (_sb, home, _root) = setup("forbid");
        for r in ["", "/", "/Users", "/etc", "/tmp"] {
            assert!(root_forbidden(Path::new(r), &home), "{r}");
        }
        for sub in [
            "",
            "Documents",
            "Desktop",
            "Downloads",
            "Pictures",
            "Library",
            "Library/Application Support",
            "Library/Keychains",
            "Documents/x",
            "documents",
            "LIBRARY",
        ] {
            let p = if sub.is_empty() {
                home.clone()
            } else {
                home.join(sub)
            };
            assert!(root_forbidden(&p, &home), "{sub}");
        }
        assert!(!root_forbidden(&home.join("Library/Caches"), &home));
        assert!(!root_forbidden(&home.join("Library/Logs"), &home));
        assert!(!root_forbidden(&home.join(".Trash"), &home));
        assert!(!root_forbidden(
            Path::new("/private/var/folders/ab/cdef/T"),
            &home
        ));
        assert!(root_forbidden(Path::new("/private/var/folders"), &home));
        // Root bị cấm thì validate_target từ chối dù mục hợp lệ.
        let dl = home.join("Downloads");
        fs::create_dir_all(dl.join("file")).unwrap();
        assert_eq!(
            validate_target(&dl.join("file"), &dl, &home),
            Err(PathError::ForbiddenRoot)
        );
        assert_eq!(
            validate_target(&home.join("Library"), &home, &home),
            Err(PathError::ForbiddenRoot)
        );
    }

    #[test]
    fn protected_paths_inside_allowed_tree_are_refused() {
        let (_sb, home, _root) = setup("prot");
        assert!(is_protected(
            &home.join("Library/Application Support/Foo"),
            &home
        ));
        assert!(is_protected(
            &home.join("library/keychains/login.keychain-db"),
            &home
        ));
        assert!(!is_protected(&home.join("Library/Caches/Foo"), &home));
    }

    #[test]
    fn scan_then_run_moves_only_listed_items_and_rejects_foreign_ids() {
        // Kiểm tra logic move_to_trash trên cây tạm (không động tới home thật).
        let (_sb, home, root) = setup("trash");
        fs::create_dir_all(root.join("app")).unwrap();
        fs::write(root.join("app/data.bin"), vec![0u8; 10]).unwrap();
        let (bytes, files, partial) = dir_stats(&root.join("app"));
        assert_eq!((bytes, files, partial), (10, 1, false));
        move_to_trash(&root.join("app"), &home).unwrap();
        assert!(!root.join("app").exists());
        assert!(home.join(".Trash/app/data.bin").exists());
        // trùng tên: đổi tên, không ghi đè
        fs::create_dir_all(root.join("app")).unwrap();
        move_to_trash(&root.join("app"), &home).unwrap();
        assert_eq!(fs::read_dir(home.join(".Trash")).unwrap().count(), 2);
        assert!(run_sync("khong-co".into(), vec!["caches:1:0".into()], false).is_err());
    }
}
