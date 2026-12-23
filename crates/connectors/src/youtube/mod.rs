//! YouTube publisher pieces that need no network: metadata validation and the resumable-upload state
//! machine. OAuth, HTTP, quota and `publishAt` behaviour are UNVERIFIED (no test channel was used).
pub mod upload;

/// Declared, hence `unverified` until probed on a real permitted channel.
pub const DECLARED: [&str; 2] = ["publish_video", "reconcile_publish"];
