//! Read-only, account-scoped snapshots of links visible on Facebook's groups page.
use crate::zalo::cache::get_store_at;
use crate::zalo::cache::SharedCache;
use lumina_storage::{FacebookGroup, Store};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};

#[derive(Clone, Deserialize, Serialize)]
pub struct Group {
    pub id: String,
    pub name: String,
    #[serde(default, alias = "avatar", skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_link: Option<String>,
}
/// Structural counts only: never includes account data, group names, URLs or cookies.
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Diagnostics {
    nav_regions: u32,
    labelled_regions: u32,
    sidebar_links: u32,
    sidebar_scrollables: u32,
    scroll_candidates: u32,
    scroll_targets: u32,
    scroll_moves: u32,
    outside_section: u32,
    missing_activity: u32,
    duplicate_groups: u32,
    matched_links: u32,
    max_scroll: u32,
    max_offset: u32,
    network: Vec<NetworkOperation>,
}
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct NetworkOperation {
    operation: String,
    responses: u32,
    groups: u32,
    edges: u32,
    page_info: u32,
    has_next: u32,
}
impl Diagnostics {
    fn bounded(mut self) -> Self {
        self.nav_regions = self.nav_regions.min(1000);
        self.labelled_regions = self.labelled_regions.min(1000);
        self.sidebar_links = self.sidebar_links.min(10000);
        self.sidebar_scrollables = self.sidebar_scrollables.min(1000);
        self.scroll_candidates = self.scroll_candidates.min(1000);
        self.scroll_targets = self.scroll_targets.min(1000);
        self.scroll_moves = self.scroll_moves.min(10000);
        self.outside_section = self.outside_section.min(10000);
        self.missing_activity = self.missing_activity.min(10000);
        self.duplicate_groups = self.duplicate_groups.min(10000);
        self.matched_links = self.matched_links.min(10000);
        self.max_scroll = self.max_scroll.min(10_000_000);
        self.max_offset = self.max_offset.min(10_000_000);
        self.network.retain(|item| {
            item.operation
                .strip_prefix("GroupsComet")
                .and_then(|s| s.strip_suffix("Query"))
                .is_some_and(|s| {
                    !s.is_empty() && s.len() <= 65 && s.bytes().all(|c| c.is_ascii_alphabetic())
                })
        });
        self.network.truncate(12);
        for item in &mut self.network {
            item.responses = item.responses.min(1000);
            item.groups = item.groups.min(10000);
            item.edges = item.edges.min(10000);
            item.page_info = item.page_info.min(10000);
            item.has_next = item.has_next.min(10000);
        }
        self
    }
}
#[derive(Clone, Serialize)]
pub struct Status {
    pub api_version: u8,
    pub running: bool,
    pub seen: usize,
    pub steps: usize,
    pub scan_limit: usize,
    pub error: Option<String>,
    pub groups: Vec<Group>,
    pub diagnostics: Option<Diagnostics>,
    #[serde(skip)]
    started: Option<Instant>,
}
impl Default for Status {
    fn default() -> Self {
        Self {
            api_version: 9,
            running: false,
            seen: 0,
            steps: 0,
            scan_limit: 20,
            error: None,
            groups: Vec::new(),
            diagnostics: None,
            started: None,
        }
    }
}
static STATES: Mutex<Option<HashMap<String, (String, Status)>>> = Mutex::new(None);
const LIMIT: usize = 500;

fn valid_group(id: &str, name: &str) -> bool {
    !id.is_empty()
        && id != "."
        && id != ".."
        && id.len() <= 128
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
        && !name.trim().is_empty()
        && name.chars().count() <= 120
        && !name.chars().any(char::is_control)
}
fn valid_image(value: &str) -> bool {
    value.len() <= 2048
        && value
            .strip_prefix("data:image/jpeg;base64,")
            .is_some_and(|data| {
                !data.is_empty()
                    && data
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'+' | b'/' | b'='))
            })
}
fn sanitize_group(group: &mut Group) {
    if group
        .image
        .as_deref()
        .is_some_and(|value| !valid_image(value))
    {
        group.image = None;
    }
    if group.source_id.as_deref().is_some_and(|value| {
        value.is_empty() || value.len() > 30 || !value.bytes().all(|c| c.is_ascii_digit())
    }) {
        group.source_id = None;
    }
    group.source_link = valid_group(&group.id, &group.name).then(|| {
        format!(
            "{}{}/",
            lumina_config::urls().facebook_groups.as_str(),
            group.id
        )
    });
}
fn valid_identity(slot: &str, owner: &str) -> bool {
    lumina_accounts::account_slot::legacy_or_lowercase_id(slot)
        && !owner.is_empty()
        && owner.len() <= 30
        && owner.bytes().all(|b| b.is_ascii_digit())
}
fn account_matches(owner: &str, current: &str, page: &Value) -> bool {
    owner == current && page["accountId"].as_str() == Some(owner)
}
fn compatible_reader(page: &Value) -> bool {
    page["readerVersion"].as_u64() == Some(9)
}
fn path(slot: &str, owner: &str) -> Result<std::path::PathBuf, String> {
    if !valid_identity(slot, owner) {
        return Err("Chưa xác định được hồ sơ hoặc tài khoản Facebook.".into());
    }
    Ok(lumina_common::host::app_data_dir()?
        .join("facebook-joined-groups")
        .join(format!("{slot}-{owner}.json")))
}
fn store() -> Result<Arc<Store>, String> {
    static CACHE: OnceLock<SharedCache> = OnceLock::new();
    let root = lumina_common::host::app_data_dir()?;
    get_store_at(
        &root,
        CACHE.get_or_init(|| Arc::new(Mutex::new(None))),
        true,
    )?
    .ok_or_else(|| "Không mở được cơ sở dữ liệu nhóm.".into())
}
fn load(slot: &str, owner: &str) -> Result<Vec<Group>, String> {
    let legacy = path(slot, owner)?;
    let db = store()?;
    if db
        .facebook_groups(slot, owner)
        .map_err(|_| "Không đọc được nhóm đã lưu.")?
        .is_none()
    {
        match std::fs::read(legacy) {
            Ok(bytes) => {
                if bytes.len() > 2_000_000 {
                    return Err("Dữ liệu nhóm cũ quá lớn; chưa chuyển vào cơ sở dữ liệu.".into());
                }
                let old = serde_json::from_slice::<Vec<Group>>(&bytes).map_err(|_| {
                    "Không đọc được dữ liệu nhóm cũ; chưa chuyển vào cơ sở dữ liệu."
                })?;
                let old = merge(Vec::new(), old);
                let rows: Vec<_> = old
                    .into_iter()
                    .map(|g| FacebookGroup {
                        id: g.id,
                        name: g.name,
                        image: g.image,
                        source_id: g.source_id,
                        source_link: g.source_link,
                    })
                    .collect();
                db.save_facebook_groups(
                    slot,
                    owner,
                    &rows,
                    true,
                    lumina_config::urls().facebook_groups.as_str(),
                )
                .map_err(|_| "Không chuyển được nhóm cũ vào cơ sở dữ liệu.")?;
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(_) => return Err("Không đọc được dữ liệu nhóm cũ.".into()),
        }
    }
    let groups = db
        .facebook_groups(slot, owner)
        .map_err(|_| "Không đọc được nhóm đã lưu.")?
        .unwrap_or_default();
    Ok(groups
        .into_iter()
        .map(|g| Group {
            id: g.id,
            name: g.name,
            image: g.image,
            source_id: g.source_id,
            source_link: g.source_link,
        })
        .collect())
}
fn merge(old: Vec<Group>, fresh: Vec<Group>) -> Vec<Group> {
    let mut items = BTreeMap::new();
    for mut group in old.into_iter().chain(fresh) {
        sanitize_group(&mut group);
        if valid_group(&group.id, &group.name)
            && (items.len() < LIMIT || items.contains_key(&group.id))
        {
            items.insert(group.id.clone(), group);
        }
    }
    items.into_values().collect()
}
fn save(slot: &str, owner: &str, groups: &[Group]) -> Result<(), String> {
    path(slot, owner)?;
    let rows: Vec<_> = groups
        .iter()
        .map(|g| FacebookGroup {
            id: g.id.clone(),
            name: g.name.clone(),
            image: g.image.clone(),
            source_id: g.source_id.clone(),
            source_link: g.source_link.clone(),
        })
        .collect();
    store()?
        .save_facebook_groups(
            slot,
            owner,
            &rows,
            false,
            lumina_config::urls().facebook_groups.as_str(),
        )
        .map_err(|_| "Không lưu được nhóm vào cơ sở dữ liệu.".into())
}
pub fn status(slot: &str, owner: &str) -> Status {
    if let Ok(mut states) = STATES.lock() {
        if let Some((stored_owner, value)) = states.as_mut().and_then(|s| s.get_mut(slot)) {
            expire(value);
            if stored_owner == owner {
                return value.clone();
            }
        }
    }
    match load(slot, owner) {
        Ok(groups) => Status {
            groups,
            ..Status::default()
        },
        Err(error) => Status {
            error: Some(error),
            ..Status::default()
        },
    }
}
fn expire(status: &mut Status) {
    if status.running
        && status
            .started
            .is_some_and(|started| started.elapsed() > Duration::from_secs(80))
    {
        status.running = false;
        status.error = Some("Đồng bộ nhóm không phản hồi. Hãy thử lại.".into());
    }
}

// Keep only structural counters: no account identity, group data or response contents.
fn diagnostic_snapshot(status: &Status, outcome: &'static str) -> Value {
    let diagnostics = status.diagnostics.as_ref();
    let pagination = diagnostics.and_then(|value| {
        value
            .network
            .iter()
            .find(|item| item.operation == "GroupsCometAllJoinedGroupsSectionPaginationQuery")
    });
    json!({
        "outcome": outcome, "steps": status.steps, "seen": status.seen, "scanLimit": status.scan_limit,
        "navRegions": diagnostics.map(|value| value.nav_regions),
        "labelledRegions": diagnostics.map(|value| value.labelled_regions),
        "sidebarLinks": diagnostics.map(|value| value.sidebar_links),
        "matchedLinks": diagnostics.map(|value| value.matched_links),
        "scrollTargets": diagnostics.map(|value| value.scroll_targets),
        "scrollMoves": diagnostics.map(|value| value.scroll_moves),
        "maxScroll": diagnostics.map(|value| value.max_scroll),
        "maxOffset": diagnostics.map(|value| value.max_offset),
        "paginationResponses": pagination.map_or(0, |value| value.responses),
        "paginationGroups": pagination.map_or(0, |value| value.groups),
        "paginationHasNext": pagination.map_or(0, |value| value.has_next),
    })
}

fn write_diagnostic_snapshot(value: &Value) -> Result<(), String> {
    let root = lumina_common::host::app_data_dir()?;
    std::fs::create_dir_all(&root).map_err(|_| "Không tạo được thư mục dữ liệu.".to_owned())?;
    let data =
        serde_json::to_vec(value).map_err(|_| "Không tạo được chẩn đoán đồng bộ.".to_owned())?;
    std::fs::write(root.join("facebook-groups-sync-diagnostics.json"), data)
        .map_err(|_| "Không ghi được chẩn đoán đồng bộ.".to_owned())
}
fn fail_start(slot: &str, owner: &str, error: &str) {
    if let Ok(mut states) = STATES.lock() {
        if let Some((stored_owner, state)) = states.as_mut().and_then(|s| s.get_mut(slot)) {
            if stored_owner == owner && state.running {
                state.running = false;
                state.error = Some(error.to_owned());
            }
        }
    }
}

pub fn start(slot: &str, owner: &str) -> Result<(), String> {
    path(slot, owner)?;
    let groups = load(slot, owner)?;
    {
        let mut states = STATES
            .lock()
            .map_err(|_| "Không đọc được trạng thái đồng bộ.")?;
        let states = states.get_or_insert_with(HashMap::new);
        if let Some((_, status)) = states.get_mut(slot) {
            expire(status);
        }
        if states.get(slot).is_some_and(|(_, s)| s.running) {
            return Err("Đang đồng bộ nhóm.".into());
        }
        states.insert(
            slot.into(),
            (
                owner.into(),
                Status {
                    running: true,
                    started: Some(Instant::now()),
                    groups,
                    ..Status::default()
                },
            ),
        );
    }
    // Sending to the browser can block if its process stalls. Do not hold the status lock.
    if let Err(error) = lumina_tools::web_profile::sync_facebook_groups("messenger", slot) {
        fail_start(slot, owner, &error);
        return Err(error);
    }
    Ok(())
}
fn apply_groups_update(
    state: &mut Status,
    slot: &str,
    owner: &str,
    current_owner: &str,
    kind: &str,
    value: &Value,
) -> bool {
    match kind {
        "group-sync-progress" => update_progress(state, value),
        "group-sync-result" => finish_groups(state, slot, owner, current_owner, value),
        "group-sync-error" => fail_groups(state, value),
        _ => return false,
    }
    true
}

fn apply_report(
    state: &mut Status,
    slot: &str,
    owner: &str,
    current_owner: &str,
    kind: &str,
    value: &Value,
) -> bool {
    if current_owner != owner {
        state.running = false;
        state.error = Some("Tài khoản Facebook đã thay đổi; không lưu kết quả đồng bộ.".into());
    } else if matches!(kind, "group-sync-progress" | "group-sync-result")
        && !compatible_reader(value)
    {
        state.running = false;
        state.error = Some(
            "Trình duyệt đọc nhóm chưa được cập nhật. Hãy khởi động lại ứng dụng sau khi build."
                .into(),
        );
    } else {
        return apply_groups_update(state, slot, owner, current_owner, kind, value);
    }
    true
}

fn report_diagnostics(state: &Status) -> Option<Value> {
    if !state.running || (state.steps > 0 && state.steps % 5 == 0) {
        let outcome = if state.running {
            "running"
        } else if state.error.is_some() {
            "error"
        } else {
            "finished"
        };
        Some(diagnostic_snapshot(state, outcome))
    } else {
        None
    }
}

fn update_progress(state: &mut Status, value: &Value) {
    state.seen = value["seen"].as_u64().unwrap_or(0).min(LIMIT as u64) as usize;
    state.steps = value["steps"].as_u64().unwrap_or(0).min(40) as usize;
    state.scan_limit = if value["scanLimit"].as_u64() == Some(40) {
        40
    } else {
        20
    };
    if let Ok(diagnostics) = serde_json::from_value::<Diagnostics>(value["diagnostics"].clone()) {
        state.diagnostics = Some(diagnostics.bounded());
    }
}

fn finish_groups(state: &mut Status, slot: &str, owner: &str, current_owner: &str, value: &Value) {
    let incoming =
        serde_json::from_value::<Vec<Group>>(value["groups"].clone()).unwrap_or_default();
    let incoming: Vec<Group> = incoming
        .into_iter()
        .filter(|g| valid_group(&g.id, &g.name))
        .map(|mut g| {
            sanitize_group(&mut g);
            g
        })
        .take(LIMIT)
        .collect();
    if !account_matches(owner, &current_owner, &value) {
        state.error =
            Some("Không xác nhận được tài khoản trên trang Nhóm; không lưu kết quả.".into());
    } else if incoming.is_empty() {
        state.error = Some("Không xác nhận được liên kết nhóm. Hãy thử lại.".into());
    } else {
        save_group_result(state, slot, owner, incoming);
    }
    state.running = false;
}

fn save_group_result(state: &mut Status, slot: &str, owner: &str, incoming: Vec<Group>) {
    let groups = merge(Vec::new(), incoming);
    if let Err(error) = save(slot, owner, &groups) {
        state.error = Some(error);
    } else {
        match load(slot, owner) {
            Ok(saved) => state.groups = saved,
            Err(error) => {
                state.groups = groups;
                state.error = Some(error);
            }
        }
    }
}

fn fail_groups(state: &mut Status, value: &Value) {
    state.running = false;
    state.error = Some(if value["reason"].as_str() == Some("window_hidden") {
        "Cửa sổ Facebook bị ẩn; hãy đồng bộ lại và giữ cửa sổ ở phía trước.".into()
    } else {
        "Không đọc được nhóm trên trang Facebook. Hãy kiểm tra phiên và thử lại.".into()
    });
}

pub fn report(slot: &str, kind: &str, raw: &str) {
    let value: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
    let current_owner = super::personal_snapshot(slot)["accountId"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    let Ok(mut states) = STATES.lock() else {
        return;
    };
    let Some((owner, state)) = states
        .as_mut()
        .and_then(|states| states.get_mut(slot))
        .filter(|(_, state)| state.running)
    else {
        return;
    };
    if !apply_report(state, slot, owner, &current_owner, kind, &value) {
        return;
    }
    let diagnostic = report_diagnostics(state);
    drop(states);
    if let Some(value) = diagnostic {
        if let Err(error) = write_diagnostic_snapshot(&value) {
            eprintln!("{error}");
        }
    }
    lumina_common::host::emit("messenger-groups-sync", json!({ "slot": slot }));
}
pub fn stopped(slot: &str) {
    report(slot, "group-sync-error", "{}");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn old_snapshots_and_image_validation() {
        let old: Group = serde_json::from_value(json!({"id":"123", "name":"Nhóm"})).unwrap();
        assert!(old.image.is_none());
        let legacy: Group = serde_json::from_value(
            json!({"id":"123", "name":"Nhóm", "avatar":"data:image/jpeg;base64,YWJj"}),
        )
        .unwrap();
        assert_eq!(legacy.image.as_deref(), Some("data:image/jpeg;base64,YWJj"));
        let serialized = serde_json::to_value(legacy).unwrap();
        assert_eq!(serialized["image"], "data:image/jpeg;base64,YWJj");
        assert!(serialized.get("avatar").is_none());
        assert!(old.source_id.is_none());
        assert!(old.source_link.is_none());
        let mut source: Group = serde_json::from_value(json!({"id":"slug", "name":"Nhóm", "source_id":"123", "source_link":"https://www.facebook.com/groups/slug/"})).unwrap();
        sanitize_group(&mut source);
        assert_eq!(source.source_id.as_deref(), Some("123"));
        assert!(source.source_link.is_some());
        source.source_id = Some("not-a-facebook-id".into());
        source.source_link = Some("https://evil.example/groups/slug/".into());
        sanitize_group(&mut source);
        assert!(source.source_id.is_none());
        assert_eq!(
            source.source_link.as_deref(),
            Some("https://www.facebook.com/groups/slug/")
        );
        assert!(valid_image("data:image/jpeg;base64,YWJj"));
        assert!(!valid_image("https://evil.example/image.jpg"));
        assert!(!valid_image("data:image/svg+xml;base64,YWJj"));
        assert!(!valid_image(&format!(
            "data:image/jpeg;base64,{}",
            "A".repeat(2048)
        )));
    }
    #[test]
    fn merge_validates_and_preserves_previously_seen_groups() {
        let groups = merge(
            vec![Group {
                id: "123".into(),
                name: "Cũ".into(),
                image: None,
                source_id: None,
                source_link: None,
            }],
            vec![
                Group {
                    id: "456".into(),
                    name: "Mới".into(),
                    image: None,
                    source_id: None,
                    source_link: None,
                },
                Group {
                    id: "../other".into(),
                    name: "Sai".into(),
                    image: None,
                    source_id: None,
                    source_link: None,
                },
            ],
        );
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0].id, "123");
        assert_eq!(groups[1].id, "456");
    }
    #[test]
    fn new_joined_snapshot_does_not_include_prior_unverified_links() {
        let previous = vec![Group {
            id: "999".into(),
            name: "Gợi ý cũ".into(),
            image: None,
            source_id: None,
            source_link: None,
        }];
        let fresh = vec![Group {
            id: "123".into(),
            name: "Đã tham gia".into(),
            image: None,
            source_id: None,
            source_link: None,
        }];
        let snapshot = merge(Vec::new(), fresh);
        assert_eq!(snapshot.len(), 1);
        assert_ne!(snapshot[0].id, previous[0].id);
    }
    #[test]
    fn results_cannot_cross_accounts_or_name_unsafe_files() {
        assert!(valid_identity(&"a".repeat(32), "123"));
        assert!(!valid_identity("../bad", "123"));
        assert!(!valid_identity(&"a".repeat(32), "../other"));
        assert!(account_matches("123", "123", &json!({"accountId":"123"})));
        assert!(!account_matches("123", "456", &json!({"accountId":"123"})));
        assert!(!account_matches("123", "123", &json!({"accountId":"456"})));
        assert!(compatible_reader(&json!({"readerVersion":9})));
        assert!(!compatible_reader(&json!({"readerVersion":8})));
        assert!(!compatible_reader(&json!({"readerVersion":7})));
        assert!(!compatible_reader(&json!({"readerVersion":6})));
        assert!(!compatible_reader(&json!({"readerVersion":5})));
        assert!(!compatible_reader(&json!({"readerVersion":4})));
        assert!(!compatible_reader(&json!({})));
        assert!(!compatible_reader(&json!({"readerVersion":1})));
        assert!(!compatible_reader(&json!({"readerVersion":2})));
        assert!(!compatible_reader(&json!({"readerVersion":3})));
    }
    #[test]
    fn interrupted_reader_does_not_leave_sync_running_forever() {
        let mut status = Status {
            running: true,
            started: Instant::now().checked_sub(Duration::from_secs(81)),
            ..Status::default()
        };
        expire(&mut status);
        assert!(!status.running);
        assert!(status.error.is_some());
    }
    #[test]
    fn diagnostics_only_keep_bounded_structural_counts() {
        let input = json!({"navRegions": 4, "sidebarLinks": 99, "scrollMoves": 7, "maxOffset": 20000000, "accountId": "123", "name": "private", "network": [
            {"operation":"GroupsCometListQuery", "responses":9000, "groups":3, "name":"private"},
            {"operation":"GroupsCometUser123Query", "responses":1}
        ]});
        let diagnostics = serde_json::from_value::<Diagnostics>(input)
            .unwrap()
            .bounded();
        let output = serde_json::to_value(diagnostics).unwrap();
        assert_eq!(output["navRegions"], 4);
        assert_eq!(output["maxOffset"], 10000000);
        assert!(output.get("accountId").is_none());
        assert!(output.get("name").is_none());
        assert_eq!(output["network"].as_array().unwrap().len(), 1);
        assert_eq!(output["network"][0]["responses"], 1000);
        assert!(output["network"][0].get("name").is_none());
    }

    #[test]
    fn local_diagnostic_snapshot_contains_only_structural_counts() {
        let mut status = Status {
            running: true,
            seen: 28,
            steps: 15,
            scan_limit: 40,
            ..Status::default()
        };
        status.groups.push(Group {
            id: "private-id".into(),
            name: "private-name".into(),
            image: None,
            source_id: None,
            source_link: None,
        });
        status.error = Some("private-error".into());
        status.diagnostics = Some(serde_json::from_value::<Diagnostics>(json!({
            "scrollTargets": 2, "scrollMoves": 8, "maxScroll": 4185, "maxOffset": 3200,
            "network": [{"operation":"GroupsCometAllJoinedGroupsSectionPaginationQuery", "responses":2,"groups":40,"hasNext":1},
                        {"operation":"GroupsCometPrivateQuery", "responses":5}]
        })).unwrap().bounded());
        let snapshot = diagnostic_snapshot(&status, "running");
        assert_eq!(snapshot["paginationResponses"], 2);
        assert_eq!(snapshot["paginationGroups"], 40);
        assert_eq!(snapshot["maxOffset"], 3200);
        let output = snapshot.to_string();
        assert!(!output.contains("private"));
        assert!(!output.contains("operation"));
        assert!(!output.contains("groups"));
    }
}
