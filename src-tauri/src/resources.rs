//! Bảng theo dõi tài nguyên của Lumina: RAM/CPU của app và các tiến trình con do app (hoặc agent CLI do app chạy) sinh ra.
//! Nguồn: hệ điều hành qua `sysinfo`, chỉ đọc và hiển thị tại chỗ; không lưu, không gửi đi đâu.
//! Không liệt kê tiến trình khác của máy và không trả lệnh, đối số hay biến môi trường.
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use sysinfo::{get_current_pid, Pid, Process, ProcessRefreshKind, ProcessesToUpdate, Signal, System};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ChildProc {
    pub pid: u32,
    /// Tên thân thiện, ví dụ "Agent Claude Code" hoặc "MCP · tên server".
    pub label: String,
    /// agent | mcp | webview | other
    pub kind: &'static str,
    /// % CPU so với toàn máy (0-100).
    pub cpu: f32,
    pub memory: u64,
    pub run_secs: u64,
    pub stoppable: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub app_pid: u32,
    /// RAM/CPU của riêng tiến trình app.
    pub app_memory: u64,
    pub app_cpu: f32,
    /// Tổng app + tiến trình con.
    pub total_memory: u64,
    pub total_cpu: f32,
    pub machine_memory_total: u64,
    pub machine_memory_used: u64,
    pub machine_cpu: f32,
    pub cpu_cores: usize,
    /// `false` ở lần đọc đầu: %CPU chưa đo được vì cần hai mẫu.
    pub cpu_ready: bool,
    pub children: Vec<ChildProc>,
}

struct Sampler { sys: System, warmed: bool }

fn sampler() -> &'static Mutex<Sampler> {
    static S: OnceLock<Mutex<Sampler>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(Sampler { sys: System::new(), warmed: false }))
}

fn refresh(s: &mut Sampler) {
    s.sys.refresh_memory();
    s.sys.refresh_cpu_usage();
    s.sys.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing().with_cpu().with_memory());
}

/// Mọi hậu duệ của `root` (không gồm `root`), theo quan hệ cha-con trong bảng tiến trình.
fn descendants(parents: &HashMap<u32, u32>, root: u32) -> Vec<u32> {
    let mut found: Vec<u32> = Vec::new();
    let mut seen: HashSet<u32> = HashSet::from([root]);
    let mut frontier = vec![root];
    while let Some(parent) = frontier.pop() {
        for (&pid, &p) in parents {
            if p == parent && seen.insert(pid) { found.push(pid); frontier.push(pid); }
        }
    }
    found.sort_unstable();
    found
}

fn base_name(command: &str) -> String {
    let name = command.rsplit(['/', '\\']).next().unwrap_or(command).to_ascii_lowercase();
    name.strip_suffix(".exe").map(str::to_owned).unwrap_or(name)
}

fn is_webview(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n.contains("webkit") || n.contains("webview") || n.contains("helper") || n.contains("wry")
}

/// Chỉ tiến trình do agent sinh ra (MCP stdio...) hoặc chính agent mới được dừng; webview/helper thì không.
fn classify(name: &str, is_agent_child: bool, mcp_names: &[(String, String)]) -> (String, &'static str) {
    if is_agent_child {
        let base = base_name(name);
        if let Some((_, server)) = mcp_names.iter().find(|(cmd, _)| *cmd == base) {
            let server = server.chars().take(60).collect::<String>(); return (format!("MCP · {server}"), "mcp"); }
        return (format!("Tiến trình của agent · {name}"), "other");
    }
    if is_webview(name) { return (format!("Webview · {name}"), "webview"); }
    (format!("Tiến trình con · {name}"), "other")
}

fn cpu_share(p: &Process, cores: usize) -> f32 { (p.cpu_usage() / cores.max(1) as f32).clamp(0.0, 100.0) }

fn build(sys: &System, warmed: bool) -> Snapshot {
    let app_pid = get_current_pid().map(|p| p.as_u32()).unwrap_or(std::process::id());
    let cores = sys.cpus().len().max(1);
    let parents: HashMap<u32, u32> = sys.processes().iter().filter_map(|(pid, p)| p.parent().map(|pp| (pid.as_u32(), pp.as_u32()))).collect();
    let agents: HashMap<u32, &'static str> = crate::ai::cli::running_agent_children().into_iter().collect();
    let mut agent_kids: HashSet<u32> = HashSet::new();
    for pid in agents.keys() { agent_kids.extend(descendants(&parents, *pid)); }
    // (lệnh, tên server) của MCP stdio đang bật, để gắn tên thân thiện; không trả lệnh ra ngoài.
    let mcp_names: Vec<(String, String)> = crate::ai::mcp::stdio_server_labels().into_iter().map(|(name, cmd)| (base_name(&cmd), name)).collect();
    let mut children = Vec::new();
    for pid in descendants(&parents, app_pid) {
        let Some(p) = sys.process(Pid::from_u32(pid)) else { continue };
        let name = p.name().to_string_lossy().into_owned();
        let (label, kind) = match agents.get(&pid) {
            Some(provider) => (format!("Agent {provider}"), "agent"),
            None => classify(&name, agent_kids.contains(&pid), &mcp_names),
        };
        let stoppable = kind == "agent" || agent_kids.contains(&pid);
        children.push(ChildProc { pid, label, kind, cpu: cpu_share(p, cores), memory: p.memory(), run_secs: p.run_time(), stoppable });
    }
    children.sort_by(|a, b| b.memory.cmp(&a.memory));
    let me = sys.process(Pid::from_u32(app_pid));
    let (app_memory, app_cpu) = me.map(|p| (p.memory(), cpu_share(p, cores))).unwrap_or((0, 0.0));
    let total_memory = app_memory + children.iter().map(|c| c.memory).sum::<u64>();
    let total_cpu = app_cpu + children.iter().map(|c| c.cpu).sum::<f32>();
    Snapshot {
        app_pid, app_memory, app_cpu, total_memory, total_cpu: total_cpu.min(100.0),
        machine_memory_total: sys.total_memory(), machine_memory_used: sys.used_memory(), machine_cpu: sys.global_cpu_usage(),
        cpu_cores: cores, cpu_ready: warmed, children,
    }
}

fn read_snapshot() -> Snapshot {
    let mut guard = sampler().lock().unwrap_or_else(|p| p.into_inner());
    refresh(&mut guard);
    let warmed = guard.warmed;
    guard.warmed = true;
    build(&guard.sys, warmed)
}

/// Từ chối PID của chính app và mọi PID không nằm trong danh sách có thể dừng.
fn check_stop(pid: u32, app_pid: u32, stoppable: &[u32]) -> Result<(), String> {
    if pid == app_pid { return Err("Không thể dừng chính Lumina từ bảng này.".to_owned()); }
    if !stoppable.contains(&pid) { return Err("Tiến trình này không do Lumina quản lý hoặc không được phép dừng.".to_owned()); }
    Ok(())
}

fn stop(pid: u32) -> Result<(), String> {
    let (app_pid, allowed) = {
        let mut guard = sampler().lock().unwrap_or_else(|p| p.into_inner());
        refresh(&mut guard);
        let snap = build(&guard.sys, true);
        (snap.app_pid, snap.children.iter().filter(|c| c.stoppable).map(|c| c.pid).collect::<Vec<_>>())
    };
    check_stop(pid, app_pid, &allowed)?;
    // Agent: dùng đường hủy của AI để phiên báo "đã hủy" thay vì lỗi.
    if crate::ai::cli::cancel_agent_pid(pid) { return Ok(()); }
    let guard = sampler().lock().unwrap_or_else(|p| p.into_inner());
    let process = guard.sys.process(Pid::from_u32(pid)).ok_or_else(|| "Tiến trình đã kết thúc.".to_owned())?;
    // Ưu tiên tín hiệu kết thúc nhẹ nhàng; nền tảng không hỗ trợ thì dùng kill.
    match process.kill_with(Signal::Term) {
        Some(true) => Ok(()),
        _ => if process.kill() { Ok(()) } else { Err("Không dừng được tiến trình (có thể thiếu quyền).".to_owned()) },
    }
}

#[tauri::command]
pub async fn resources_snapshot() -> Result<Snapshot, String> {
    tauri::async_runtime::spawn_blocking(read_snapshot).await.map_err(|e| format!("Không đọc được tài nguyên: {e}"))
}

#[tauri::command]
pub async fn resources_stop(pid: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || stop(pid)).await.map_err(|e| format!("Không dừng được tiến trình: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_foreign_and_own_pid() {
        assert!(check_stop(4242, 100, &[200, 300]).is_err());
        assert!(check_stop(100, 100, &[100, 200]).is_err());
        assert!(check_stop(200, 100, &[200, 300]).is_ok());
        assert!(stop(std::process::id()).is_err());
        assert!(stop(1).is_err());
    }

    #[test]
    fn finds_only_descendants() {
        let parents = HashMap::from([(2, 1), (3, 2), (4, 9), (5, 3)]);
        assert_eq!(descendants(&parents, 1), vec![2, 3, 5]);
    }

    #[test]
    fn snapshot_reads_own_process() {
        let first = read_snapshot();
        assert!(!first.cpu_ready && first.app_memory > 0 && first.machine_memory_total > 0);
        std::thread::sleep(std::time::Duration::from_millis(250));
        assert!(read_snapshot().cpu_ready);
    }
}
