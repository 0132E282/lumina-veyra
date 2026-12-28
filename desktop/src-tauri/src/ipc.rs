//! IPC contract: Rust DTOs are the source of truth (system/data-and-contracts.md section 4).
//! The public TypeScript mirror is packages/contracts/src/index.ts; `ts_contract_parity` guards drift.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub const SCHEMA_VERSION: u32 = 1;
const MAX_REQUEST_ID_LEN: usize = 64;
const MAX_SAFE_REVISION: u64 = 9_007_199_254_740_991;
pub const SAFE_DETAIL_KEYS: &[&str] = &["field", "limit"];

/// Commands reachable through the typed envelope. Must equal capabilities/main.json
/// (checked by `capability_matches_allowlist`) and the build.rs app manifest.
pub const ENVELOPE_COMMANDS: &[&str] = &["app_ping"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    InvalidInput,
    NotFound,
    AccountMismatch,
    CapabilityUnavailable,
    AuthRequired,
    VaultLocked,
    Conflict,
    RateLimited,
    Offline,
    RemoteResultUnknown,
    MediaMissing,
    UnsupportedFormat,
    DiskFull,
    CancelPending,
    SchemaIncompatible,
    Internal,
}

impl ErrorCode {
    pub const ALL: [ErrorCode; 16] = [
        ErrorCode::InvalidInput,
        ErrorCode::NotFound,
        ErrorCode::AccountMismatch,
        ErrorCode::CapabilityUnavailable,
        ErrorCode::AuthRequired,
        ErrorCode::VaultLocked,
        ErrorCode::Conflict,
        ErrorCode::RateLimited,
        ErrorCode::Offline,
        ErrorCode::RemoteResultUnknown,
        ErrorCode::MediaMissing,
        ErrorCode::UnsupportedFormat,
        ErrorCode::DiskFull,
        ErrorCode::CancelPending,
        ErrorCode::SchemaIncompatible,
        ErrorCode::Internal,
    ];

    /// Fixed safe message: never built from user input, paths, tokens or provider text.
    pub fn safe_message(self) -> &'static str {
        match self {
            ErrorCode::InvalidInput => "Yêu cầu không hợp lệ.",
            ErrorCode::NotFound => "Không tìm thấy tài nguyên.",
            ErrorCode::AccountMismatch => "Tài nguyên không thuộc tài khoản này.",
            ErrorCode::CapabilityUnavailable => "Tài khoản này chưa hỗ trợ thao tác.",
            ErrorCode::AuthRequired => "Cần kết nối lại tài khoản.",
            ErrorCode::VaultLocked => "Kho bí mật đang khóa.",
            ErrorCode::Conflict => "Dữ liệu đã thay đổi. Tải lại rồi thử lại.",
            ErrorCode::RateLimited => "Quá nhiều yêu cầu. Thử lại sau.",
            ErrorCode::Offline => "Không có kết nối mạng.",
            ErrorCode::RemoteResultUnknown => "Chưa rõ kết quả từ xa; cần đối soát.",
            ErrorCode::MediaMissing => "Không tìm thấy tệp media.",
            ErrorCode::UnsupportedFormat => "Định dạng chưa được hỗ trợ.",
            ErrorCode::DiskFull => "Ổ đĩa đã đầy.",
            ErrorCode::CancelPending => "Đang chờ hủy hoàn tất.",
            ErrorCode::SchemaIncompatible => "Phiên bản dữ liệu không tương thích.",
            ErrorCode::Internal => "Lỗi nội bộ. Thử lại sau.",
        }
    }

    pub fn retryable(self) -> bool {
        matches!(self, ErrorCode::RateLimited | ErrorCode::Offline | ErrorCode::DiskFull)
    }

    pub fn as_str(self) -> String {
        serde_json::to_value(self)
            .ok()
            .and_then(|v| v.as_str().map(str::to_owned))
            .unwrap_or_else(|| "INTERNAL".to_owned())
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IpcError {
    pub code: ErrorCode,
    pub message: String,
    pub retryable: bool,
    pub request_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details_safe: Option<BTreeMap<String, String>>,
}

impl IpcError {
    pub fn new(code: ErrorCode, request_id: &str) -> Self {
        Self {
            code,
            message: code.safe_message().to_owned(),
            retryable: code.retryable(),
            request_id: sanitize_request_id(request_id),
            details_safe: None,
        }
    }

    /// Adds an allowlisted detail; the value is reduced to `[A-Za-z0-9._-]` (max 64) so it
    /// cannot carry paths, URLs, tokens or free text.
    pub fn with_detail(mut self, key: &str, value: &str) -> Self {
        if SAFE_DETAIL_KEYS.contains(&key) {
            let clean: String = value
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
                .take(64)
                .collect();
            self.details_safe.get_or_insert_with(BTreeMap::new).insert(key.to_owned(), clean);
        }
        self
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultEnvelope<T: Serialize> {
    pub schema_version: u32,
    pub request_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<T>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<IpcError>,
}

impl<T: Serialize> ResultEnvelope<T> {
    pub fn ok(request_id: &str, data: T) -> Self {
        Self { schema_version: SCHEMA_VERSION, request_id: sanitize_request_id(request_id), data: Some(data), error: None }
    }
    pub fn err(error: IpcError) -> Self {
        Self { schema_version: SCHEMA_VERSION, request_id: error.request_id.clone(), data: None, error: Some(error) }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RequestEnvelope<T> {
    pub request_id: String,
    pub schema_version: u32,
    pub input: T,
    #[serde(default)]
    pub idempotency_key: Option<String>,
    #[serde(default)]
    pub expected_revision: Option<u64>,
}

fn is_valid_token(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_REQUEST_ID_LEN
        && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Request IDs are echoed in errors, so reduce untrusted ones to a safe token.
fn sanitize_request_id(value: &str) -> String {
    if is_valid_token(value) { value.to_owned() } else { "unknown".to_owned() }
}

/// Parses and validates an untrusted request value. Errors always carry a safe requestId.
pub fn parse_request<T: for<'de> Deserialize<'de>>(raw: Value) -> Result<RequestEnvelope<T>, IpcError> {
    let request_id = raw
        .get("requestId")
        .and_then(Value::as_str)
        .map(sanitize_request_id)
        .unwrap_or_else(|| "unknown".to_owned());
    let envelope: RequestEnvelope<T> = serde_json::from_value(raw)
        .map_err(|_| IpcError::new(ErrorCode::InvalidInput, &request_id))?;
    if !is_valid_token(&envelope.request_id) {
        return Err(IpcError::new(ErrorCode::InvalidInput, "unknown").with_detail("field", "requestId"));
    }
    if envelope.schema_version != SCHEMA_VERSION {
        return Err(IpcError::new(ErrorCode::SchemaIncompatible, &request_id).with_detail("field", "schemaVersion"));
    }
    if let Some(key) = &envelope.idempotency_key {
        if !is_valid_token(key) {
            return Err(IpcError::new(ErrorCode::InvalidInput, &request_id).with_detail("field", "idempotencyKey"));
        }
    }
    if envelope.expected_revision.is_some_and(|r| r > MAX_SAFE_REVISION) {
        return Err(IpcError::new(ErrorCode::InvalidInput, &request_id).with_detail("field", "expectedRevision"));
    }
    Ok(envelope)
}

// ---- Command allowlist, origin, capability, ownership and path boundaries ----

pub fn ensure_command_allowed(command: &str, request_id: &str) -> Result<(), IpcError> {
    if ENVELOPE_COMMANDS.contains(&command) {
        Ok(())
    } else {
        Err(IpcError::new(ErrorCode::CapabilityUnavailable, request_id))
    }
}

/// Only the bundled app origin (and the dev server in debug builds) may call native commands.
pub fn is_trusted_origin(url: &str) -> bool {
    const BUNDLED: &[&str] = &["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"];
    if BUNDLED.contains(&url.trim_end_matches('/')) {
        return true;
    }
    cfg!(debug_assertions) && url.trim_end_matches('/') == "http://127.0.0.1:5173"
        || cfg!(debug_assertions) && url.starts_with("http://127.0.0.1:5173/")
}

pub fn ensure_trusted_origin(url: &str, request_id: &str) -> Result<(), IpcError> {
    if is_trusted_origin(url) { Ok(()) } else { Err(IpcError::new(ErrorCode::CapabilityUnavailable, request_id)) }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Support {
    Available,
    Unsupported,
    Unverified,
}

/// Only `Available` passes; unverified is not treated as supported.
pub fn require_capability(support: Option<Support>, request_id: &str) -> Result<(), IpcError> {
    match support {
        Some(Support::Available) => Ok(()),
        _ => Err(IpcError::new(ErrorCode::CapabilityUnavailable, request_id)),
    }
}

/// Resolves the owning account of a resource. The SQLite-backed implementation arrives with TASK-003 wiring.
pub trait ResourceDirectory {
    fn owner_account(&self, resource_kind: &str, resource_id: &str) -> Option<String>;
}

pub fn authorize_resource(
    directory: &dyn ResourceDirectory,
    account_id: &str,
    resource_kind: &str,
    resource_id: &str,
    request_id: &str,
) -> Result<(), IpcError> {
    match directory.owner_account(resource_kind, resource_id) {
        None => Err(IpcError::new(ErrorCode::NotFound, request_id)),
        Some(owner) if owner == account_id => Ok(()),
        Some(_) => Err(IpcError::new(ErrorCode::AccountMismatch, request_id)),
    }
}

/// Native-side path check: absolute, no `..`, and inside a root granted by a native picker.
/// The UI never supplies arbitrary paths; this is the backstop.
pub fn validate_granted_path(path: &Path, granted_roots: &[PathBuf], request_id: &str) -> Result<(), IpcError> {
    let deny = || IpcError::new(ErrorCode::InvalidInput, request_id).with_detail("field", "path");
    if !path.is_absolute() || path.to_string_lossy().split(['/', '\\']).any(|seg| seg == "." || seg == "..") {
        return Err(deny());
    }
    if granted_roots.iter().any(|root| root.is_absolute() && path.starts_with(root)) {
        Ok(())
    } else {
        Err(deny())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Empty {}

    fn good() -> Value {
        json!({"requestId":"req-1","schemaVersion":1,"input":{}})
    }

    #[test]
    fn accepts_valid_request() {
        let r = parse_request::<Empty>(good()).unwrap();
        assert_eq!(r.request_id, "req-1");
    }

    #[test]
    fn rejects_bad_schema_and_ids_without_echoing_input() {
        let mut v = good();
        v["schemaVersion"] = json!(2);
        let e = parse_request::<Empty>(v).err().unwrap();
        assert_eq!(e.code, ErrorCode::SchemaIncompatible);
        assert_eq!(e.request_id, "req-1");

        let e = parse_request::<Empty>(json!({"requestId":"C:\\secret token","schemaVersion":1,"input":{}})).err().unwrap();
        assert_eq!(e.code, ErrorCode::InvalidInput);
        assert_eq!(e.request_id, "unknown");

        let e = parse_request::<Empty>(json!({"requestId":"r","schemaVersion":1,"input":{"sql":"DROP"}})).err().unwrap();
        assert_eq!(e.code, ErrorCode::InvalidInput);
        assert!(!serde_json::to_string(&e).unwrap().contains("DROP"));

        let e = parse_request::<Empty>(json!({"requestId":"r","schemaVersion":1,"input":{},"expectedRevision":9007199254740992u64})).err().unwrap();
        assert_eq!(e.details_safe.unwrap()["field"], "expectedRevision");
        let e = parse_request::<Empty>(json!({"requestId":"r","schemaVersion":1,"input":{},"idempotencyKey":"a b"})).err().unwrap();
        assert_eq!(e.code, ErrorCode::InvalidInput);
        let e = parse_request::<Empty>(json!({"requestId":"r","schemaVersion":1,"input":{},"extra":1})).err().unwrap();
        assert_eq!(e.code, ErrorCode::InvalidInput);
    }

    #[test]
    fn command_allowlist_and_origin() {
        assert!(ensure_command_allowed("app_ping", "r").is_ok());
        assert_eq!(ensure_command_allowed("sql_exec", "r").unwrap_err().code, ErrorCode::CapabilityUnavailable);
        assert!(is_trusted_origin("tauri://localhost"));
        assert!(is_trusted_origin("http://tauri.localhost/"));
        assert!(!is_trusted_origin("https://evil.example"));
        assert!(!is_trusted_origin("https://tauri.localhost.evil.example"));
        assert_eq!(ensure_trusted_origin("https://evil.example", "r").unwrap_err().code, ErrorCode::CapabilityUnavailable);
    }

    #[test]
    fn capability_required() {
        assert!(require_capability(Some(Support::Available), "r").is_ok());
        for s in [Some(Support::Unsupported), Some(Support::Unverified), None] {
            assert_eq!(require_capability(s, "r").unwrap_err().code, ErrorCode::CapabilityUnavailable);
        }
    }

    struct Dir;
    impl ResourceDirectory for Dir {
        fn owner_account(&self, kind: &str, id: &str) -> Option<String> {
            (kind == "conversation" && id == "c1").then(|| "acc-a".to_owned())
        }
    }

    #[test]
    fn resource_ownership_enforced() {
        assert!(authorize_resource(&Dir, "acc-a", "conversation", "c1", "r").is_ok());
        assert_eq!(authorize_resource(&Dir, "acc-b", "conversation", "c1", "r").unwrap_err().code, ErrorCode::AccountMismatch);
        assert_eq!(authorize_resource(&Dir, "acc-a", "conversation", "zz", "r").unwrap_err().code, ErrorCode::NotFound);
    }

    #[test]
    fn path_grants_enforced() {
        let roots = vec![PathBuf::from("/granted/media")];
        assert!(validate_granted_path(Path::new("/granted/media/a.mp4"), &roots, "r").is_ok());
        for bad in ["/etc/passwd", "relative/a.mp4", "/granted/media/../../etc/passwd", "/granted/media2/a.mp4"] {
            let e = validate_granted_path(Path::new(bad), &roots, "r").unwrap_err();
            assert_eq!(e.code, ErrorCode::InvalidInput);
            assert!(!serde_json::to_string(&e).unwrap().contains("etc"));
        }
    }

    #[test]
    fn errors_are_safe() {
        let e = IpcError::new(ErrorCode::Internal, "r").with_detail("field", "C:\\Users\\x/token=abc").with_detail("secret", "x");
        let s = serde_json::to_string(&e).unwrap();
        assert!(!s.contains('\\') && !s.contains('/') && !s.contains('=') && !s.contains("secret"));
        let env = ResultEnvelope::<()>::err(e);
        let v = serde_json::to_value(&env).unwrap();
        assert_eq!(v["schemaVersion"], 1);
        assert_eq!(v["error"]["code"], "INTERNAL");
        assert!(v.get("data").is_none());
    }

    #[test]
    fn ts_contract_parity() {
        let ts = include_str!("../../../packages/contracts/src/index.ts");
        assert!(ts.contains(&format!("export const SCHEMA_VERSION = {SCHEMA_VERSION};")));
        for code in ErrorCode::ALL {
            assert!(ts.contains(&format!("\"{}\"", code.as_str())), "TS missing {}", code.as_str());
        }
        let ts_codes = ts.split("ERROR_CODES = [").nth(1).unwrap().split("] as const").next().unwrap();
        assert_eq!(ts_codes.matches('"').count() / 2, ErrorCode::ALL.len());
        let ts_cmds = ts.split("COMMANDS = [").nth(1).unwrap().split("] as const").next().unwrap();
        let parsed: Vec<&str> = ts_cmds.split('"').skip(1).step_by(2).collect();
        assert_eq!(parsed, ENVELOPE_COMMANDS);
    }

    #[test]
    fn capability_matches_allowlist() {
        let cap: Value = serde_json::from_str(include_str!("../capabilities/main.json")).unwrap();
        assert_eq!(cap["windows"], json!(["main"]));
        assert!(cap.get("remote").is_none(), "remote origins must not receive native commands");
        let perms: Vec<String> = cap["permissions"].as_array().unwrap().iter().filter_map(|p| p.as_str().map(str::to_owned)).collect();
        for c in ENVELOPE_COMMANDS {
            assert!(perms.contains(&format!("allow-{}", c.replace('_', "-"))), "capability missing {c}");
        }
        let build = include_str!("../build.rs");
        for c in ENVELOPE_COMMANDS {
            assert!(build.contains(&format!("\"{c}\"")), "build.rs manifest missing {c}");
        }
    }
}
