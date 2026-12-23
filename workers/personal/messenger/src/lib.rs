//! Messenger personal connector stub (TASK-012). Gated: see ../README.md. Reports pending/unsupported only.

pub const STATUS: &str = "pending";
pub const REASON: &str = "spike not run; session/license/capability unverified";

#[derive(Debug, PartialEq, Eq)]
pub enum Unsupported {
    Pending,
}

pub fn list_conversations() -> Result<(), Unsupported> {
    Err(Unsupported::Pending)
}

pub fn send_message() -> Result<(), Unsupported> {
    Err(Unsupported::Pending)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn never_pretends_to_work() {
        assert_eq!(list_conversations(), Err(Unsupported::Pending));
        assert_eq!(send_message(), Err(Unsupported::Pending));
    }
}
