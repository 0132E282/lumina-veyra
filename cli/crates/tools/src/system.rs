//! Công cụ "Máy của tôi": đọc RAM, CPU, ổ đĩa và tiến trình. Chỉ ĐỌC từ hệ điều hành.
//! Dữ liệu không được lưu và không gửi đi đâu. Không có lệnh kết thúc tiến trình trong bản này.
//!
//! Nguồn số liệu bộ nhớ trên macOS (giống cách Activity Monitor tính, đã đối chiếu trên máy thật):
//! - Ứng dụng = trang ẩn danh ("Anonymous pages") - trang có thể thu hồi ("Pages purgeable").
//! - Có dây = "Pages wired down". Nén = "Pages occupied by compressor".
//! - Đang dùng = Ứng dụng + Có dây + Nén. Tệp đệm = "File-backed pages" + "Pages purgeable".
//! - Áp lực: `kern.memorystatus_vm_pressure_level` (1 bình thường, 2 cảnh báo, 4 nghiêm trọng);
//!   đồ thị vẽ `100 - kern.memorystatus_level`.
//! Các lệnh hệ thống được gọi trực tiếp với tham số cố định, không qua shell.
use lumina_protocol::response_error;
use lumina_protocol::response_ok;
use lumina_protocol::response_serialized;
use lumina_protocol::EmptyInput;
use lumina_protocol::Request;
use lumina_protocol::Response;
use serde::Deserialize;
use serde::Serialize;
use serde_json::json;
use serde_json::Value;
use std::sync::{Mutex, OnceLock};
use sysinfo::{Disks, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind, Users};

const MAX_PROCESSES: usize = 60;
const MAX_QUERY: usize = 64;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ram {
    pub total: u64,
    pub used: u64,
    pub available: u64,
    pub swap_total: u64,
    pub swap_used: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskInfo {
    pub name: String,
    pub mount: String,
    pub fs: String,
    pub total: u64,
    pub available: u64,
    pub removable: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcInfo {
    pub pid: u32,
    pub name: String,
    pub memory: u64,
    /// % CPU của tiến trình (100 = một lõi đầy); `None` ở lần đọc đầu.
    pub cpu: Option<f32>,
    pub threads: Option<u32>,
    pub user: Option<String>,
    /// Gói `.app` ngoài cùng chứa tiến trình (chỉ macOS); `None` nếu không nằm trong gói app.
    pub app: Option<String>,
    pub app_name: Option<String>,
}

/// Chi tiết bộ nhớ kiểu Activity Monitor (byte). Chỉ có trên macOS.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryBreakdown {
    pub app: u64,
    pub wired: u64,
    pub compressed: u64,
    pub cached: u64,
    pub used: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pressure {
    /// "normal" | "warn" | "critical"
    pub level: String,
    /// 0-100, từ `kern.memorystatus_level` (phần trăm bộ nhớ chưa bị áp lực).
    pub percent: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CpuTimes {
    pub user: f32,
    pub system: f32,
    pub idle: f32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub os: String,
    pub ram: Ram,
    pub memory: Option<MemoryBreakdown>,
    pub pressure: Option<Pressure>,
    /// Phần trăm CPU toàn máy (0-100); `None` ở lần đọc đầu tiên vì hệ điều hành cần hai mốc để tính.
    pub cpu_usage: Option<f32>,
    pub cpu_times: Option<CpuTimes>,
    pub cpu_cores: usize,
    pub process_count: usize,
    pub disks: Vec<DiskInfo>,
    pub processes: Vec<ProcInfo>,
    pub cleanup_supported: bool,
}

struct State {
    sys: System,
    warmed: bool,
    users: Users,
}

fn system() -> &'static Mutex<State> {
    static SYS: OnceLock<Mutex<State>> = OnceLock::new();
    SYS.get_or_init(|| {
        Mutex::new(State {
            sys: System::new(),
            warmed: false,
            users: Users::new(),
        })
    })
}

/// Bỏ các ổ ảo/phụ của macOS (APFS chia sẻ cùng một vùng chứa) để không hiện trùng dung lượng.
fn is_visible_disk(mount: &str, total: u64) -> bool {
    let hidden_prefixes: &[&str] = match std::env::consts::OS {
        "macos" => &["/private/var/", "/Library/Developer/"],
        "linux" => &["/snap/", "/boot/efi", "/run/", "/sys", "/proc", "/dev"],
        _ => &[],
    };
    // APFS uses one container for the read-only root and the Data volume.
    let hidden_apfs = cfg!(target_os = "macos")
        && (mount == "/"
            || (mount.starts_with("/System/Volumes/") && mount != "/System/Volumes/Data"));
    total != 0
        && !hidden_apfs
        && !hidden_prefixes
            .iter()
            .any(|prefix| mount.starts_with(prefix))
}

/// Các chỉ số `vm_stat` cần dùng, đã quy ra số trang.
#[derive(Debug, Default, PartialEq)]
struct VmStat {
    page_size: u64,
    wired: u64,
    purgeable: u64,
    file_backed: u64,
    anonymous: u64,
    compressor: u64,
}

const VM_STAT_FIELDS: &[(&str, fn(&mut VmStat, u64))] = &[
    ("Pages wired down", |stats, pages| stats.wired = pages),
    ("Pages purgeable", |stats, pages| stats.purgeable = pages),
    ("File-backed pages", |stats, pages| {
        stats.file_backed = pages
    }),
    ("Anonymous pages", |stats, pages| stats.anonymous = pages),
    ("Pages occupied by compressor", |stats, pages| {
        stats.compressor = pages
    }),
];

/// Đọc đầu ra `vm_stat`: dòng đầu có kích thước trang, các dòng sau dạng "Tên:   số.".
fn parse_vm_stat(text: &str) -> Option<VmStat> {
    let mut v = VmStat::default();
    for line in text.lines() {
        if let Some(rest) = line.split("page size of ").nth(1) {
            v.page_size = rest.split_whitespace().next()?.parse().ok()?;
            continue;
        }
        let Some((key, val)) = line.split_once(':') else {
            continue;
        };
        let Ok(n) = val.trim().trim_end_matches('.').parse::<u64>() else {
            continue;
        };
        if let Some((_, set)) = VM_STAT_FIELDS.iter().find(|(name, _)| *name == key.trim()) {
            set(&mut v, n);
        }
    }
    if v.page_size == 0 {
        return None;
    }
    Some(v)
}

fn breakdown(v: &VmStat) -> MemoryBreakdown {
    let page = v.page_size;
    let app = v.anonymous.saturating_sub(v.purgeable) * page;
    let wired = v.wired * page;
    let compressed = v.compressor * page;
    MemoryBreakdown {
        app,
        wired,
        compressed,
        cached: (v.file_backed + v.purgeable) * page,
        used: app + wired + compressed,
    }
}

/// Đọc "1" / "2" / "4" từ `kern.memorystatus_vm_pressure_level` và `kern.memorystatus_level` (hai dòng, theo thứ tự tham số).
fn parse_pressure(text: &str) -> Option<Pressure> {
    let mut lines = text.lines().map(str::trim);
    let level = match lines.next()?.parse::<u32>().ok()? {
        1 => "normal",
        2 => "warn",
        4 => "critical",
        _ => return None,
    };
    let percent = lines
        .next()
        .and_then(|l| l.parse::<u32>().ok())
        .map(|free| 100u32.saturating_sub(free.min(100)));
    Some(Pressure {
        level: level.into(),
        percent,
    })
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::process::{Command, Stdio};

    fn run(program: &str, args: &[&str]) -> Option<String> {
        let out = Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        String::from_utf8(out.stdout).ok()
    }

    pub fn memory() -> Option<MemoryBreakdown> {
        parse_vm_stat(&run("/usr/bin/vm_stat", &[])?).map(|v| breakdown(&v))
    }

    pub fn pressure() -> Option<Pressure> {
        parse_pressure(&run(
            "/usr/sbin/sysctl",
            &[
                "-n",
                "kern.memorystatus_vm_pressure_level",
                "kern.memorystatus_level",
            ],
        )?)
    }

    // Giao diện C của libSystem (đã có sẵn khi liên kết), chỉ đọc số liệu.
    #[repr(C)]
    #[derive(Default)]
    struct TaskInfo {
        virtual_size: u64,
        resident_size: u64,
        total_user: u64,
        total_system: u64,
        threads_user: u64,
        threads_system: u64,
        ints: [i32; 12],
    }
    extern "C" {
        fn mach_host_self() -> u32;
        fn host_statistics(host: u32, flavor: i32, info: *mut i32, count: *mut u32) -> i32;
        fn proc_pidinfo(
            pid: i32,
            flavor: i32,
            arg: u64,
            buffer: *mut std::ffi::c_void,
            size: i32,
        ) -> i32;
    }

    /// Số luồng của một tiến trình (`PROC_PIDTASKINFO`); `None` nếu không đủ quyền.
    pub fn threads(pid: u32) -> Option<u32> {
        let mut info = TaskInfo::default();
        let size = std::mem::size_of::<TaskInfo>() as i32;
        // SAFETY: bộ đệm là struct #[repr(C)] đúng kích thước 96 byte của `proc_taskinfo`, sống suốt lời gọi.
        let n =
            unsafe { proc_pidinfo(pid as i32, 4, 0, (&mut info as *mut TaskInfo).cast(), size) };
        if n != size {
            return None;
        }
        u32::try_from(info.ints[9]).ok()
    }

    /// Tổng tick CPU từ lúc khởi động: (user + nice, system, idle).
    pub fn cpu_ticks() -> Option<(u64, u64, u64)> {
        let mut t = [0i32; 4];
        let mut count = 4u32;
        // SAFETY: `HOST_CPU_LOAD_INFO` (3) ghi tối đa 4 số nguyên 32 bit vào mảng có đúng 4 phần tử.
        let rc = unsafe { host_statistics(mach_host_self(), 3, t.as_mut_ptr(), &mut count) };
        if rc != 0 {
            return None;
        }
        let u = |i: usize| u64::from(t[i] as u32);
        Some((u(0) + u(3), u(1), u(2)))
    }
}

fn cpu_times() -> Option<CpuTimes> {
    #[cfg(target_os = "macos")]
    {
        static PREV: Mutex<Option<(u64, u64, u64)>> = Mutex::new(None);
        let now = mac::cpu_ticks()?;
        let mut prev = PREV.lock().unwrap_or_else(|p| p.into_inner());
        let last = prev.replace(now)?;
        let (du, ds, di) = (
            now.0.wrapping_sub(last.0) as f32,
            now.1.wrapping_sub(last.1) as f32,
            now.2.wrapping_sub(last.2) as f32,
        );
        let total = du + ds + di;
        if total <= 0.0 {
            return None;
        }
        Some(CpuTimes {
            user: du / total * 100.0,
            system: ds / total * 100.0,
            idle: di / total * 100.0,
        })
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

fn visible_disks() -> Vec<DiskInfo> {
    let mut disks: Vec<DiskInfo> = Disks::new_with_refreshed_list()
        .iter()
        .filter(|d| is_visible_disk(&d.mount_point().to_string_lossy(), d.total_space()))
        .map(|d| DiskInfo {
            name: d.name().to_string_lossy().into_owned(),
            mount: d.mount_point().to_string_lossy().into_owned(),
            fs: d.file_system().to_string_lossy().into_owned(),
            total: d.total_space(),
            available: d.available_space(),
            removable: d.is_removable(),
        })
        .collect();
    disks.sort_by(|a, b| a.mount.cmp(&b.mount));
    disks.dedup_by(|a, b| a.mount == b.mount);
    disks
}

fn read_overview(sort: &str, query: &str) -> Overview {
    let mut guard = system()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let State { sys, warmed, users } = &mut *guard;
    sys.refresh_memory();
    sys.refresh_cpu_usage();
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing()
            .with_memory()
            .with_cpu()
            .with_exe(UpdateKind::OnlyIfNotSet)
            .with_user(UpdateKind::OnlyIfNotSet),
    );
    if users.list().is_empty() {
        users.refresh();
    }
    let cpu_usage = if *warmed {
        Some(sys.global_cpu_usage())
    } else {
        None
    };
    let cpu = cpu_times();
    let ram = Ram {
        total: sys.total_memory(),
        used: sys.used_memory(),
        available: sys.available_memory(),
        swap_total: sys.total_swap(),
        swap_used: sys.used_swap(),
    };
    let needle = query.trim().to_lowercase();
    let mut matched: Vec<&sysinfo::Process> = sys
        .processes()
        .values()
        .filter(|p| {
            needle.is_empty() || p.name().to_string_lossy().to_lowercase().contains(&needle)
        })
        .collect();
    let process_count = sys.processes().len();
    matched.sort_by(|a, b| {
        if sort == "cpu" {
            b.cpu_usage()
                .partial_cmp(&a.cpu_usage())
                .unwrap_or(std::cmp::Ordering::Equal)
        } else {
            b.memory().cmp(&a.memory())
        }
    });
    matched.truncate(MAX_PROCESSES);
    let processes: Vec<ProcInfo> = matched
        .into_iter()
        .map(|p| {
            let bundle = if cfg!(target_os = "macos") {
                p.exe().and_then(crate::app_icons::bundle_of)
            } else {
                None
            };
            #[cfg(target_os = "macos")]
            let threads = mac::threads(p.pid().as_u32());
            #[cfg(not(target_os = "macos"))]
            let threads = None;
            ProcInfo {
                pid: p.pid().as_u32(),
                name: p.name().to_string_lossy().into_owned(),
                memory: p.memory(),
                cpu: if *warmed { Some(p.cpu_usage()) } else { None },
                threads,
                user: p
                    .user_id()
                    .and_then(|id| users.get_user_by_id(id))
                    .map(|u| u.name().to_string()),
                app_name: bundle.as_deref().and_then(crate::app_icons::bundle_name),
                app: bundle.map(|b| b.to_string_lossy().into_owned()),
            }
        })
        .collect();
    *warmed = true;
    let disks = visible_disks();
    #[cfg(target_os = "macos")]
    let (memory, pressure) = (mac::memory(), mac::pressure());
    #[cfg(not(target_os = "macos"))]
    let (memory, pressure) = (None, None);
    Overview {
        os: System::long_os_version()
            .or_else(System::name)
            .unwrap_or_default(),
        ram,
        memory,
        pressure,
        cpu_usage,
        cpu_times: cpu,
        cpu_cores: sys.cpus().len(),
        process_count,
        disks,
        processes,
        cleanup_supported: cfg!(target_os = "macos"),
    }
}

/// Một thư mục Veyra AI đang lưu trong thư mục dữ liệu của app. Chỉ đếm dung lượng, không đọc nội dung.
#[derive(serde::Serialize)]
pub struct StorageEntry {
    pub name: String,
    pub bytes: u64,
    pub files: u64,
}

#[derive(serde::Serialize)]
pub struct AppStorage {
    pub path: String,
    pub entries: Vec<StorageEntry>,
    /// Dừng đếm khi quá nhiều tệp; số liệu khi đó thấp hơn thực tế.
    pub partial: bool,
}

const MAX_STORAGE_FILES: u64 = 200_000;

/// Đếm dung lượng một đường dẫn; không đi theo liên kết tượng trưng.
fn measure(path: &std::path::Path, seen: &mut u64, entry: &mut StorageEntry) {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return;
    };
    if meta.is_dir() {
        for child in std::fs::read_dir(path).into_iter().flatten().flatten() {
            if *seen >= MAX_STORAGE_FILES {
                return;
            }
            measure(&child.path(), seen, entry);
        }
    } else if meta.is_file() {
        *seen += 1;
        entry.files += 1;
        entry.bytes += meta.len();
    }
}

/// Mỗi thư mục cấp một là một dòng; các tệp lẻ gộp chung thành một dòng tên rỗng.
fn storage_of(root: &std::path::Path) -> AppStorage {
    let mut seen = 0;
    let mut loose = StorageEntry {
        name: String::new(),
        bytes: 0,
        files: 0,
    };
    let mut entries = Vec::new();
    for child in std::fs::read_dir(root).into_iter().flatten().flatten() {
        let path = child.path();
        if std::fs::symlink_metadata(&path).is_ok_and(|meta| meta.is_dir()) {
            let mut entry = StorageEntry {
                name: child.file_name().to_string_lossy().into_owned(),
                bytes: 0,
                files: 0,
            };
            measure(&path, &mut seen, &mut entry);
            entries.push(entry);
        } else {
            measure(&path, &mut seen, &mut loose);
        }
    }
    if loose.files > 0 {
        entries.push(loose);
    }
    entries.sort_by(|a, b| b.bytes.cmp(&a.bytes));
    AppStorage {
        path: root.to_string_lossy().into_owned(),
        entries,
        partial: seen >= MAX_STORAGE_FILES,
    }
}

pub async fn app_storage() -> Result<AppStorage, String> {
    let root = lumina_common::host::app_data_dir()?;
    tokio::task::spawn_blocking(move || storage_of(&root))
        .await
        .map_err(|_| "Không đọc được dung lượng dữ liệu.".to_owned())
}

pub fn platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "unknown"
    }
}

pub fn ping_data() -> Value {
    json!({ "appVersion": env!("CARGO_PKG_VERSION"), "platform": platform() })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SystemOverviewInput {
    sort: Option<String>,
    query: Option<String>,
}

pub async fn handle_app_ping(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    if serde_json::from_value::<EmptyInput>(input).is_err() {
        return response_error(request_id, "INVALID_INPUT", "Input app_ping không hợp lệ.");
    }
    response_ok(request_id, ping_data())
}

pub async fn handle_system_app_storage(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    if serde_json::from_value::<EmptyInput>(input).is_err() {
        return response_error(
            request_id,
            "CAPABILITY_UNAVAILABLE",
            "Command chưa được CLI runtime hỗ trợ.",
        );
    }
    match app_storage().await {
        Ok(storage) => response_serialized(request_id, storage),
        Err(message) => response_error(request_id, "INTERNAL", message),
    }
}

pub async fn handle_system_overview(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let input = match serde_json::from_value::<SystemOverviewInput>(input) {
        Ok(input) => input,
        Err(_) => {
            return response_error(
                request_id,
                "INVALID_INPUT",
                "Yêu cầu thông tin hệ thống không hợp lệ.",
            )
        }
    };
    match system_overview(input.sort, input.query).await {
        Ok(overview) => response_serialized(request_id, overview),
        Err(message) => response_error(request_id, "INTERNAL", message),
    }
}

#[cfg(test)]
mod storage_tests {
    #[test]
    fn folders_are_measured_and_loose_files_grouped() {
        let root = std::env::temp_dir().join(format!("lumina-storage-{}", std::process::id()));
        std::fs::create_dir_all(root.join("projects/a")).unwrap();
        std::fs::write(root.join("projects/a/video.mp4"), [0u8; 10]).unwrap();
        std::fs::write(root.join("slots.json"), [0u8; 3]).unwrap();
        let found = super::storage_of(&root);
        std::fs::remove_dir_all(&root).unwrap();
        let rows: Vec<_> = found
            .entries
            .iter()
            .map(|e| (e.name.as_str(), e.bytes, e.files))
            .collect();
        assert_eq!(rows, vec![("projects", 10, 1), ("", 3, 1)]);
    }
}

/// `sort`: "memory" (mặc định) hoặc "cpu". `query`: lọc theo tên tiến trình (không phân biệt hoa thường).
pub async fn system_overview(
    sort: Option<String>,
    query: Option<String>,
) -> Result<Overview, String> {
    let sort = sort.unwrap_or_default();
    let query: String = query.unwrap_or_default().chars().take(MAX_QUERY).collect();
    tokio::task::spawn_blocking(move || read_overview(&sort, &query))
        .await
        .map_err(|_| "Không đọc được thông tin máy.".to_owned())
}
