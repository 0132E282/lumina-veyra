//! Google Workspace: user-delegated OAuth and the official remote MCP servers. Read-only, except for the accounts
//! `configs/services.toml` gives full access.
pub mod auth;
pub mod bridge;
mod events;
mod rest;

use serde_json::{json, Value};

/// The desktop's `google_*` commands.
pub async fn dispatch(command: &str, input: Value) -> Result<Value, String> {
    match command {
        "google_accounts" => {
            parse::<NoInput>(input)?;
            Ok(auth::accounts()?.iter().map(view).collect())
        }
        "google_events" => events::list(parse(input)?).await,
        "google_connect" => {
            parse::<NoInput>(input)?;
            Ok(view(&auth::connect().await?))
        }
        "google_enable" => {
            let input = parse::<EnableInput>(input)?;
            Ok(view(&auth::enable(&input.sub, &input.services).await?))
        }
        "google_disconnect" => {
            auth::disconnect(&parse::<DisconnectInput>(input)?.sub).await?;
            Ok(Value::Null)
        }
        _ => Err("Command chưa được CLI runtime hỗ trợ.".into()),
    }
}

/// What the desktop is told about an account.
fn view(account: &Account) -> Value {
    let mut value = json!(account);
    value["fullAccess"] = json!(lumina_config::google_full_access(&account.email));
    value
}

/// An AI reply may only be given the address of a connected account.
pub fn require_connected(email: &str) -> Result<(), String> {
    require_listed(&auth::accounts()?, email)
}

fn require_listed(accounts: &[Account], email: &str) -> Result<(), String> {
    accounts
        .iter()
        .any(|account| account.email.eq_ignore_ascii_case(email))
        .then_some(())
        .ok_or_else(|| "Tài khoản Google này chưa được kết nối.".to_owned())
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct NoInput {}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct DisconnectInput {
    sub: String,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct EnableInput {
    sub: String,
    services: Vec<String>,
}

/// Whether the account has consented to everything an optional service needs.
fn enabled(account: &Account, service: &lumina_config::GoogleService) -> bool {
    service
        .scopes
        .iter()
        .all(|scope| account.scopes.contains(scope))
}

/// Whether an optional service may write: a full-access account that has also consented to its write scopes.
fn writable(account: &Account, service: &lumina_config::GoogleService) -> bool {
    lumina_config::google_full_access(&account.email)
        && service
            .write_scopes
            .iter()
            .all(|scope| account.scopes.contains(scope))
}

fn parse<T: serde::de::DeserializeOwned>(input: Value) -> Result<T, String> {
    serde_json::from_value(input).map_err(|_| "Yêu cầu Google không hợp lệ.".to_owned())
}

/// One connected Google account. `sub` is the OIDC subject and the identifier; `email` is for display.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct Account {
    pub sub: String,
    pub email: String,
    /// Scopes Google actually granted.
    pub scopes: Vec<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_connected_address_is_accepted() {
        let accounts = [Account {
            sub: "1".into(),
            email: "a@x.com".into(),
            scopes: Vec::new(),
        }];
        assert!(require_listed(&accounts, "A@x.com").is_ok());
        assert!(require_listed(&accounts, "1").is_err());
        assert!(require_listed(&accounts, "b@x.com").is_err());
    }

    #[test]
    fn each_account_says_whether_it_has_full_access() {
        let full = |email: &str| {
            view(&Account {
                sub: "1".into(),
                email: email.into(),
                scopes: Vec::new(),
            })["fullAccess"]
                .clone()
        };
        assert_eq!(full("VEERA.lumina@gmail.com"), true);
        assert_eq!(full("a@x.com"), false);
    }

    #[test]
    fn inputs_refuse_unknown_fields() {
        assert!(parse::<NoInput>(json!({})).is_ok());
        assert!(parse::<NoInput>(json!({"a": 1})).is_err());
        assert!(parse::<DisconnectInput>(json!({"sub": "1"})).is_ok());
        assert!(parse::<DisconnectInput>(json!({"sub": "1", "a": 1})).is_err());
        assert!(parse::<DisconnectInput>(json!({})).is_err());
    }
}
