//! Native-side input boundaries that never trust the UI: process/file arguments, worker protocol
//! messages and diagnostics redaction. Pure functions; no process is spawned here.

use serde_json::Value;
use std::path::Path;

#[derive(Debug, PartialEq, Eq)]
pub enum BoundaryError {
    ForbiddenFlag,
    UnsafeArgument,
    PathNotAllowed,
    MalformedMessage,
    SpoofedWorker,
    TooLarge,
}

/// Arguments for a fixed worker binary: only allowlisted flags, values may not start with '-'
/// (option injection) or contain NUL/newlines; no shell is ever involved.
pub fn validate_process_args(args: &[(&str, &str)], allowed_flags: &[&str]) -> Result<(), BoundaryError> {
    for (flag, value) in args {
        if !allowed_flags.contains(flag) {
            return Err(BoundaryError::ForbiddenFlag);
        }
        if value.starts_with('-') || value.contains(['\0', '\n', '\r']) {
            return Err(BoundaryError::UnsafeArgument);
        }
    }
    Ok(())
}

/// Path must be absolute, free of `..`/`.`, and under one of the granted roots.
pub fn validate_path_under(path: &Path, roots: &[&Path]) -> Result<(), BoundaryError> {
    if !path.is_absolute() || path.to_string_lossy().split(['/', '\\']).any(|seg| seg == "." || seg == "..") {
        return Err(BoundaryError::PathNotAllowed);
    }
    if roots.iter().any(|r| path.starts_with(r)) { Ok(()) } else { Err(BoundaryError::PathNotAllowed) }
}

pub const MAX_WORKER_MESSAGE_BYTES: usize = 1024 * 1024;

#[derive(Debug, PartialEq, Eq)]
pub struct WorkerMessage {
    pub kind: String,
    pub job_id: String,
}

/// A worker line must be JSON `{ "token": <session token>, "kind": <allowlisted>, "jobId": <str> }`.
/// A wrong/missing token means another process is spoofing the worker.
pub fn parse_worker_message(line: &str, session_token: &str, allowed_kinds: &[&str]) -> Result<WorkerMessage, BoundaryError> {
    if line.len() > MAX_WORKER_MESSAGE_BYTES {
        return Err(BoundaryError::TooLarge);
    }
    let v: Value = serde_json::from_str(line).map_err(|_| BoundaryError::MalformedMessage)?;
    let obj = v.as_object().ok_or(BoundaryError::MalformedMessage)?;
    if obj.get("token").and_then(Value::as_str) != Some(session_token) {
        return Err(BoundaryError::SpoofedWorker);
    }
    let kind = obj.get("kind").and_then(Value::as_str).ok_or(BoundaryError::MalformedMessage)?;
    let job_id = obj.get("jobId").and_then(Value::as_str).ok_or(BoundaryError::MalformedMessage)?;
    if !allowed_kinds.contains(&kind) || job_id.is_empty() || job_id.len() > 64 {
        return Err(BoundaryError::MalformedMessage);
    }
    Ok(WorkerMessage { kind: kind.to_owned(), job_id: job_id.to_owned() })
}

/// Redacts bearer tokens, key=value secrets, and user home paths from diagnostic text.
pub fn redact(input: &str) -> String {
    let mut out = Vec::new();
    for word in input.split_inclusive(char::is_whitespace) {
        let w = word.trim_end();
        let tail = &word[w.len()..];
        let lower = w.to_ascii_lowercase();
        let redacted = if let Some((k, _)) = w.split_once('=').filter(|(k, _)| ["token", "secret", "password", "key", "authorization", "api_key", "apikey", "access_token", "refresh_token"].contains(&k.to_ascii_lowercase().as_str())) {
            format!("{k}=<redacted>")
        } else if lower.starts_with("bearer") || w.starts_with("sk-") || w.starts_with("ya29.") {
            "<redacted>".to_owned()
        } else if w.starts_with("/Users/") || w.starts_with("/home/") || w.to_ascii_lowercase().starts_with("c:\\users\\") {
            "<path>".to_owned()
        } else {
            w.to_owned()
        };
        out.push(format!("{redacted}{tail}"));
    }
    // "Bearer <token>" spans two words: drop the word after a lone "Bearer".
    let joined = out.concat();
    joined.replace("<redacted> <redacted>", "<redacted>")
}
