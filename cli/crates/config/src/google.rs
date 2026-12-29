//! Google Workspace MCP endpoints, the `googleWorkspace` table of `configs/services.toml`.
use serde::Deserialize;
use std::{collections::BTreeMap, sync::OnceLock};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Google {
    #[serde(default)]
    full_access_accounts: Vec<String>,
    servers: BTreeMap<String, String>,
    optional: BTreeMap<String, GoogleService>,
}

/// A service that needs its own consent.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GoogleService {
    /// The MCP endpoint, or the REST API root when `mcp` is false.
    pub url: String,
    #[serde(default)]
    pub mcp: bool,
    pub scopes: Vec<String>,
    /// Asked for on top of `scopes`, only by an account with full access.
    #[serde(default)]
    pub write_scopes: Vec<String>,
}

pub fn google_optional_services() -> &'static BTreeMap<String, GoogleService> {
    &google().optional
}

fn google() -> &'static Google {
    static GOOGLE: OnceLock<Google> = OnceLock::new();
    GOOGLE.get_or_init(|| {
        #[derive(Deserialize)]
        struct Services {
            #[serde(rename = "googleWorkspace")]
            google: Google,
        }
        let google = toml::from_str::<Services>(include_str!("../../../configs/services.toml"))
            .expect("configs/services.toml is invalid")
            .google;
        let optional = google.optional.values().map(|service| &service.url);
        for url in google.servers.values().chain(optional) {
            crate::service_base(url).expect("invalid Google MCP endpoint");
        }
        google
    })
}

/// Service name to MCP endpoint. Every endpoint is a validated HTTPS URL.
pub fn google_mcp_servers() -> &'static BTreeMap<String, String> {
    &google().servers
}

/// Whether the AI may write with this account, not only read.
pub fn google_full_access(email: &str) -> bool {
    listed(&google().full_access_accounts, email)
}

fn listed(accounts: &[String], email: &str) -> bool {
    accounts
        .iter()
        .any(|account| account.eq_ignore_ascii_case(email))
}

#[cfg(test)]
mod tests {
    #[test]
    fn optional_services_ask_only_for_read_scopes() {
        let services = super::google_optional_services();
        assert_eq!(services.len(), 5);
        for (name, service) in services {
            assert!(!super::google_mcp_servers().contains_key(name), "{name}");
            assert!(
                service.url.ends_with("googleapis.com") || service.mcp,
                "{name}"
            );
            assert!(
                service.scopes.iter().all(|s| s.ends_with(".readonly")),
                "{name}"
            );
        }
    }

    #[test]
    fn only_listed_addresses_get_full_access_whatever_their_case() {
        let accounts = ["ai@x.com".to_owned()];
        assert!(super::listed(&accounts, "AI@X.com"));
        assert!(!super::listed(&accounts, "me@x.com"));
        assert!(!super::listed(&[], "ai@x.com"));
        assert!(super::google_full_access("Veera.Lumina@gmail.com"));
    }

    #[test]
    fn every_endpoint_is_a_google_host_and_names_can_be_namespaced() {
        let servers = super::google_mcp_servers();
        assert_eq!(servers.len(), 8);
        for (name, url) in servers {
            assert!(!name.contains("__"), "{name}");
            let url = reqwest::Url::parse(url).unwrap();
            assert!(
                url.host_str().unwrap().ends_with(".googleapis.com"),
                "{name}"
            );
        }
    }
}
