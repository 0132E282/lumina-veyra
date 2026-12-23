//! Rust-side boundary checks (TASK-029). They run natively and do not depend on any UI code.
use lumina_veyra_desktop_lib::boundaries::*;
use lumina_veyra_desktop_lib::ipc::*;
use std::path::Path;

#[test]
fn path_and_option_injection_are_blocked() {
    let root = Path::new("/data/media");
    assert!(validate_path_under(Path::new("/data/media/a/b.mp4"), &[root]).is_ok());
    for p in ["/data/media/../secret", "/data/mediax/a", "relative.mp4", "/etc/passwd", "/data/media/./a"] {
        assert_eq!(validate_path_under(Path::new(p), &[root]), Err(BoundaryError::PathNotAllowed), "{p}");
    }
    let allowed = ["--input", "--output"];
    assert!(validate_process_args(&[("--input", "/data/media/a.mp4")], &allowed).is_ok());
    assert_eq!(validate_process_args(&[("--exec", "x")], &allowed), Err(BoundaryError::ForbiddenFlag));
    assert_eq!(validate_process_args(&[("--input", "--exec=calc")], &allowed), Err(BoundaryError::UnsafeArgument));
    assert_eq!(validate_process_args(&[("--input", "a\nb")], &allowed), Err(BoundaryError::UnsafeArgument));
}

#[test]
fn worker_spoofing_and_malformed_output_are_rejected() {
    let ok = r#"{"token":"T","kind":"progress","jobId":"j1"}"#;
    assert_eq!(parse_worker_message(ok, "T", &["progress", "done"]).unwrap().job_id, "j1");
    assert_eq!(parse_worker_message(ok, "OTHER", &["progress"]), Err(BoundaryError::SpoofedWorker));
    assert_eq!(parse_worker_message(r#"{"kind":"progress","jobId":"j1"}"#, "T", &["progress"]), Err(BoundaryError::SpoofedWorker));
    assert_eq!(parse_worker_message(r#"{"token":"T","kind":"exec","jobId":"j1"}"#, "T", &["progress"]), Err(BoundaryError::MalformedMessage));
    for bad in ["not json", "[]", r#"{"token":"T","kind":1,"jobId":"j"}"#, r#"{"token":"T","kind":"progress","jobId":""}"#] {
        assert_eq!(parse_worker_message(bad, "T", &["progress"]), Err(BoundaryError::MalformedMessage), "{bad}");
    }
    let huge = format!("{{\"token\":\"T\",\"kind\":\"progress\",\"jobId\":\"{}\"}}", "x".repeat(MAX_WORKER_MESSAGE_BYTES));
    assert_eq!(parse_worker_message(&huge, "T", &["progress"]), Err(BoundaryError::TooLarge));
}

#[test]
fn diagnostics_are_redacted_and_ipc_errors_hold_no_secret() {
    let r = redact("failed token=abc123 Authorization=xyz at /Users/alice/Library/x ya29.TOKENVALUE sk-live123 ok");
    for leaked in ["abc123", "xyz", "alice", "TOKENVALUE", "live123"] {
        assert!(!r.contains(leaked), "{leaked} leaked in: {r}");
    }
    assert!(r.contains("failed") && r.contains("ok"));
    let e = IpcError::new(ErrorCode::Internal, "req1").with_detail("field", "token=abc/def");
    let s = serde_json::to_string(&e).unwrap();
    assert!(!s.contains("abc") || !s.contains('='));
}
