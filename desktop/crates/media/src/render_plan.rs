//! Allowlisted render plan + artifact finalize/verify. The plan only contains known operations with
//! bounded numbers; anything else is rejected so export can never run an unsupported/arbitrary step.
//! No renderer exists yet (backend chosen by the TASK-015 gate), so nothing here encodes video.

use sha2::{Digest, Sha256};
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, PartialEq)]
pub enum Op {
    Trim { asset_id: String, start_ms: u64, end_ms: u64 },
    Overlay { asset_id: String, x: i32, y: i32 },
    Audio { asset_id: String, volume_pct: u16, fade_in_ms: u32, fade_out_ms: u32 },
    Text { text: String, font: String },
}

#[derive(Debug, PartialEq, Eq)]
pub enum PlanIssue {
    UnknownOperation(String),
    BadRange,
    BadValue(&'static str),
    UnsupportedByEngine(&'static str),
    EmptyPlan,
}

pub const ALLOWED_OPS: [&str; 4] = ["trim", "overlay", "audio", "text"];

/// `engine_supports`: ops the adapter has CONFIRMED for both preview and export. Others block export.
pub fn validate(ops: &[Op], engine_supports: &[&str]) -> Result<(), PlanIssue> {
    if ops.is_empty() {
        return Err(PlanIssue::EmptyPlan);
    }
    for op in ops {
        let name = checked_op_name(op)?;
        if !engine_supports.contains(&name) {
            return Err(PlanIssue::UnsupportedByEngine(name));
        }
    }
    Ok(())
}

fn checked_op_name(op: &Op) -> Result<&'static str, PlanIssue> {
    match op {
        Op::Trim {
            start_ms, end_ms, ..
        } => (start_ms < end_ms)
            .then_some("trim")
            .ok_or(PlanIssue::BadRange),
        Op::Overlay { .. } => Ok("overlay"),
        Op::Audio { volume_pct, .. } => (*volume_pct <= 400)
            .then_some("audio")
            .ok_or(PlanIssue::BadValue("volume")),
        Op::Text { text, font } => (text.chars().count() <= 2000 && !font.contains(['/', '\\']))
            .then_some("text")
            .ok_or(PlanIssue::BadValue("text/font")),
    }
}

/// Disk/RAM guard: refuse to start when free space is below the estimate plus safety margin.
pub fn can_start(free_disk_bytes: u64, estimated_output_bytes: u64, free_ram_bytes: u64, required_ram_bytes: u64) -> bool {
    free_disk_bytes >= estimated_output_bytes.saturating_mul(2) && free_ram_bytes >= required_ram_bytes
}

#[derive(Debug, PartialEq, Eq)]
pub enum FinalizeError {
    Missing,
    Empty,
    ChecksumMismatch,
    Io,
}

/// Promotes `temp` to `final_path` only when it exists, is non-empty and matches `expected_sha256`
/// (when known). A partial/failed temp is deleted and never becomes ready or publishable.
pub fn finalize(temp: &Path, final_path: &Path, expected_sha256: Option<&str>) -> Result<String, FinalizeError> {
    let bytes = fs::read(temp).map_err(|_| FinalizeError::Missing)?;
    let fail = |e| { let _ = fs::remove_file(temp); e };
    if bytes.is_empty() { return Err(fail(FinalizeError::Empty)) }
    let hash: String = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
    if expected_sha256.is_some_and(|e| e != hash) { return Err(fail(FinalizeError::ChecksumMismatch)) }
    fs::rename(temp, final_path).map_err(|_| fail(FinalizeError::Io))?;
    Ok(hash)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unsupported_or_bad_operations_block_export() {
        let trim = Op::Trim { asset_id: "a".into(), start_ms: 0, end_ms: 1000 };
        assert_eq!(validate(&[], &["trim"]), Err(PlanIssue::EmptyPlan));
        assert!(validate(&[trim.clone()], &["trim"]).is_ok());
        assert_eq!(validate(&[trim.clone()], &[]), Err(PlanIssue::UnsupportedByEngine("trim")));
        assert_eq!(validate(&[Op::Trim { asset_id: "a".into(), start_ms: 5, end_ms: 5 }], &["trim"]), Err(PlanIssue::BadRange));
        assert_eq!(validate(&[Op::Text { text: "x".into(), font: "../../etc/font".into() }], &["text"]), Err(PlanIssue::BadValue("text/font")));
        assert!(can_start(1000, 400, 10, 5) && !can_start(700, 400, 10, 5) && !can_start(1000, 400, 1, 5));
    }

    #[test]
    fn partial_or_corrupt_output_never_finalizes() {
        let d = tempfile::tempdir().unwrap();
        let (t, f) = (d.path().join("t.part"), d.path().join("out.mp4"));
        assert_eq!(finalize(&t, &f, None), Err(FinalizeError::Missing));
        fs::write(&t, b"").unwrap();
        assert_eq!(finalize(&t, &f, None), Err(FinalizeError::Empty));
        assert!(!t.exists() && !f.exists());
        fs::write(&t, b"data").unwrap();
        assert_eq!(finalize(&t, &f, Some("00")), Err(FinalizeError::ChecksumMismatch));
        assert!(!f.exists() && !t.exists(), "bad temp deleted, no ready artifact");
        fs::write(&t, b"data").unwrap();
        let h = finalize(&t, &f, None).unwrap();
        assert_eq!(h.len(), 64);
        assert!(f.exists());
    }
}
