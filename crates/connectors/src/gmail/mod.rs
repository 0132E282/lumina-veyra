//! Gmail connector pieces that need no network: OAuth desktop flow primitives (PKCE/state/
//! callback validation) and incremental sync logic over a `GmailApi` trait.
//! NOT implemented (needs a registered OAuth client and a real/test Gmail account): HTTP
//! transport, token exchange/refresh, and any real-account verification.
pub mod oauth;
pub mod send;
pub mod sync;

pub const DESCRIPTOR_CAPABILITIES: [&str; 3] = ["list_conversations", "read_messages", "history_backfill"];
