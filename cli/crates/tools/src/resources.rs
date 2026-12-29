//! Bảng theo dõi tài nguyên của Lumina: RAM/CPU của app và các tiến trình con do app (hoặc agent CLI do app chạy) sinh ra.
//! Nguồn: hệ điều hành qua `sysinfo`, chỉ đọc và hiển thị tại chỗ; không lưu, không gửi đi đâu.
//! Không liệt kê tiến trình khác của máy và không trả lệnh, đối số hay biến môi trường.
use lumina_protocol::response_error;
use lumina_protocol::response_ok;
use lumina_protocol::response_serialized;
use lumina_protocol::EmptyInput;
use lumina_protocol::Request;
use lumina_protocol::Response;
use serde::Deserialize;
use serde::Serialize;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use sysinfo::{
    get_current_pid, Pid, Process, ProcessRefreshKind, ProcessesToUpdate, Signal, System,
};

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

struct Sampler {
    sys: System,
    warmed: bool,
}

fn sampler() -> &'static Mutex<Sampler> {
    static S: OnceLock<Mutex<Sampler>> = OnceLock::new();
    S.get_or_init(|| {
        Mutex::new(Sampler {
            sys: System::new(),
            warmed: false,
        })
    })
}

fn refresh(s: &mut Sampler) {
    s.sys.refresh_memory();
    s.sys.refresh_cpu_usage();
    s.sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_cpu().with_memory(),
    );
}

/// Mọi hậu duệ của `root` (không gồm `root`), theo quan hệ cha-con trong bảng tiến trình.
fn descendants(parents: &HashMap<u32, u32>, root: u32) -> Vec<u32> {
    let mut found: Vec<u32> = Vec::new();
    let mut seen: HashSet<u32> = HashSet::from([root]);
    let mut frontier = vec![root];
    while let Some(parent) = frontier.pop() {
        for (&pid, &p) in parents {
            if p == parent && seen.insert(pid) {
                found.push(pid);
                frontier.push(pid);
            }
        }
    }
    found.sort_unstable();
    found
}

fn base_name(command: &str) -> String {
    let name = command
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(command)
        .to_ascii_lowercase();
    name.strip_suffix(".exe").map(str::to_owned).unwrap_or(name)
}

fn is_webview(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n.contains("webkit") || n.contains("webview") || n.contains("helper") || n.contains("wry")
}

/// Detects direct children of the Lumina CLI sidecar without reading their arguments or environment.
fn is_agent(name: &str) -> bool {
    matches!(base_name(name).as_str(), "claude" | "codex" | "gemini")
}

fn classify(name: &str, is_cli_child: bool) -> (String, &'static str) {
    if is_cli_child {
        return (format!("Tiến trình AI/MCP · {name}"), "other");
    }
    if is_webview(name) {
        return (format!("Webview · {name}"), "webview");
    }
    (format!("Tiến trình con · {name}"), "other")
}

fn cpu_share(p: &Process, cores: usize) -> f32 {
    (p.cpu_usage() / cores.max(1) as f32).clamp(0.0, 100.0)
}

fn process_parents(sys: &System) -> HashMap<u32, u32> {
    let parents: HashMap<u32, u32> = sys
        .processes()
        .iter()
        .filter_map(|(pid, p)| p.parent().map(|pp| (pid.as_u32(), pp.as_u32())))
        .collect();
    parents
}
fn cli_descendants(sys: &System, parents: &HashMap<u32, u32>) -> HashSet<u32> {
    let cli_roots: Vec<u32> = sys
        .processes()
        .iter()
        .filter_map(|(pid, process)| {
            (base_name(&process.name().to_string_lossy()) == "lumina").then_some(pid.as_u32())
        })
        .collect();
    let mut cli_children = HashSet::new();
    for pid in &cli_roots {
        cli_children.extend(descendants(parents, *pid));
    }
    cli_children
}
fn managed_processes(sys: &System, parents: &HashMap<u32, u32>) -> (HashSet<u32>, HashSet<u32>) {
    let mut cli_children = cli_descendants(sys, parents);
    let agents: HashSet<u32> = cli_children
        .iter()
        .filter_map(|pid| {
            sys.process(Pid::from_u32(*pid))
                .and_then(|process| is_agent(&process.name().to_string_lossy()).then_some(*pid))
        })
        .collect();
    for pid in &agents {
        cli_children.extend(descendants(parents, *pid));
    }
    (cli_children, agents)
}

fn children_of_app(sys: &System, app_pid: u32, cores: usize) -> Vec<ChildProc> {
    let parents = process_parents(sys);
    let (cli_children, agents) = managed_processes(sys, &parents);
    let mut children = Vec::new();
    for pid in descendants(&parents, app_pid) {
        let Some(p) = sys.process(Pid::from_u32(pid)) else {
            continue;
        };
        let name = p.name().to_string_lossy().into_owned();
        let (label, kind) = if agents.contains(&pid) {
            (format!("Agent CLI · {name}"), "agent")
        } else {
            classify(&name, cli_children.contains(&pid))
        };
        let stoppable = cli_children.contains(&pid);
        children.push(ChildProc {
            pid,
            label,
            kind,
            cpu: cpu_share(p, cores),
            memory: p.memory(),
            run_secs: p.run_time(),
            stoppable,
        });
    }
    children.sort_by(|a, b| b.memory.cmp(&a.memory));
    children
}

fn build(sys: &System, warmed: bool, app_pid: u32) -> Snapshot {
    let cores = sys.cpus().len().max(1);
    let children = children_of_app(sys, app_pid, cores);
    let me = sys.process(Pid::from_u32(app_pid));
    let (app_memory, app_cpu) = me
        .map(|p| (p.memory(), cpu_share(p, cores)))
        .unwrap_or((0, 0.0));
    let total_memory = app_memory + children.iter().map(|c| c.memory).sum::<u64>();
    let total_cpu = app_cpu + children.iter().map(|c| c.cpu).sum::<f32>();
    Snapshot {
        app_pid,
        app_memory,
        app_cpu,
        total_memory,
        total_cpu: total_cpu.min(100.0),
        machine_memory_total: sys.total_memory(),
        machine_memory_used: sys.used_memory(),
        machine_cpu: sys.global_cpu_usage(),
        cpu_cores: cores,
        cpu_ready: warmed,
        children,
    }
}

fn app_pid(sys: &System) -> u32 {
    let service_pid = get_current_pid()
        .map(|pid| pid.as_u32())
        .unwrap_or(std::process::id());
    sys.process(Pid::from_u32(service_pid))
        .and_then(Process::parent)
        .map(|pid| pid.as_u32())
        .unwrap_or(service_pid)
}

fn read_snapshot() -> Snapshot {
    let mut guard = sampler().lock().unwrap_or_else(|p| p.into_inner());
    refresh(&mut guard);
    let warmed = guard.warmed;
    guard.warmed = true;
    let app_pid = app_pid(&guard.sys);
    build(&guard.sys, warmed, app_pid)
}

/// Từ chối PID của chính app và mọi PID không nằm trong danh sách có thể dừng.
fn check_stop(pid: u32, app_pid: u32, stoppable: &[u32]) -> Result<(), String> {
    if pid == app_pid {
        return Err("Không thể dừng chính Lumina từ bảng này.".to_owned());
    }
    if !stoppable.contains(&pid) {
        return Err("Tiến trình này không do Lumina quản lý hoặc không được phép dừng.".to_owned());
    }
    Ok(())
}

fn stop(pid: u32) -> Result<(), String> {
    let (app_pid, allowed) = {
        let mut guard = sampler().lock().unwrap_or_else(|p| p.into_inner());
        refresh(&mut guard);
        let app_pid = app_pid(&guard.sys);
        let snap = build(&guard.sys, true, app_pid);
        (
            snap.app_pid,
            snap.children
                .iter()
                .filter(|c| c.stoppable)
                .map(|c| c.pid)
                .collect::<Vec<_>>(),
        )
    };
    check_stop(pid, app_pid, &allowed)?;
    let guard = sampler().lock().unwrap_or_else(|p| p.into_inner());
    let process = guard
        .sys
        .process(Pid::from_u32(pid))
        .ok_or_else(|| "Tiến trình đã kết thúc.".to_owned())?;
    // Ưu tiên tín hiệu kết thúc nhẹ nhàng; nền tảng không hỗ trợ thì dùng kill.
    match process.kill_with(Signal::Term) {
        Some(true) => Ok(()),
        _ => {
            if process.kill() {
                Ok(())
            } else {
                Err("Không dừng được tiến trình (có thể thiếu quyền).".to_owned())
            }
        }
    }
}

pub async fn resources_snapshot() -> Result<Snapshot, String> {
    tokio::task::spawn_blocking(read_snapshot)
        .await
        .map_err(|_| "Không đọc được tài nguyên.".to_owned())
}

pub async fn resources_stop(pid: u32) -> Result<(), String> {
    tokio::task::spawn_blocking(move || stop(pid))
        .await
        .map_err(|_| "Không dừng được tiến trình.".to_owned())?
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProcessInput {
    pid: u32,
}

pub async fn handle_resources_snapshot(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    if serde_json::from_value::<EmptyInput>(input).is_err() {
        return response_error(
            request_id,
            "INVALID_INPUT",
            "Input resources_snapshot không hợp lệ.",
        );
    }
    match resources_snapshot().await {
        Ok(snapshot) => response_serialized(request_id, snapshot),
        Err(message) => response_error(request_id, "INTERNAL", message),
    }
}

pub async fn handle_resources_stop(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let input = match serde_json::from_value::<ProcessInput>(input) {
        Ok(input) => input,
        Err(_) => {
            return response_error(
                request_id,
                "INVALID_INPUT",
                "Yêu cầu dừng tiến trình không hợp lệ.",
            )
        }
    };
    match resources_stop(input.pid).await {
        Ok(()) => response_ok(request_id, json!({})),
        Err(message) => response_error(request_id, "CAPABILITY_UNAVAILABLE", message),
    }
}
