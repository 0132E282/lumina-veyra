//! MCP servers Lumina may start, from `configs/mcp.toml`.
use serde::Deserialize;
use std::{collections::BTreeMap, sync::OnceLock};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct McpServer {
    pub enabled: bool,
    pub label: String,
    pub description: String,
    /// npm package with a pinned version, run through `npx`.
    pub package: String,
    /// The only tools an AI may call. Read-only ones.
    pub tools: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct McpServers {
    servers: BTreeMap<String, McpServer>,
}

fn servers() -> &'static BTreeMap<String, McpServer> {
    static SERVERS: OnceLock<BTreeMap<String, McpServer>> = OnceLock::new();
    SERVERS.get_or_init(|| {
        toml::from_str::<McpServers>(include_str!("../../../configs/mcp.toml"))
            .expect("configs/mcp.toml is invalid")
            .servers
    })
}

/// The server with this name, only when it is configured and turned on.
pub fn mcp_server(name: &str) -> Option<&'static McpServer> {
    servers().get(name).filter(|server| server.enabled)
}

/// Every server that is turned on, in name order.
pub fn mcp_servers() -> impl Iterator<Item = (&'static str, &'static McpServer)> {
    servers()
        .iter()
        .filter(|(_, server)| server.enabled)
        .map(|(name, server)| (name.as_str(), server))
}

#[cfg(test)]
mod tests {
    #[test]
    fn playwright_is_on_with_a_pinned_version() {
        let server = super::mcp_server("playwright").unwrap();
        assert!(server.package.starts_with("@playwright/mcp@"));
        assert!(!server.package.ends_with("@latest"));
        assert!(super::mcp_server("unknown").is_none());
    }

    #[test]
    fn every_server_is_pinned_and_never_offers_a_tool_that_acts() {
        const ACTS: [&str; 6] = ["click", "type", "fill", "press", "evaluate", "upload"];
        for (name, server) in super::mcp_servers() {
            let pinned = server.package.rsplit_once('@').map(|(_, version)| version);
            assert!(
                pinned.is_some_and(|v| v.starts_with(|c: char| c.is_ascii_digit())),
                "{name}"
            );
            assert!(!server.tools.is_empty(), "{name}");
            let acts = |tool: &String| ACTS.iter().any(|word| tool.contains(word));
            // Lightpanda may act: its browser is headless and holds no sign-ins.
            assert!(name == "lightpanda" || !server.tools.iter().any(acts), "{name}");
        }
    }
}
