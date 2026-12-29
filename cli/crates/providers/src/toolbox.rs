//! The MCP servers of one reply, and the only tools an AI may call on them.
use crate::market::Launch;
use rmcp::{
    model::CallToolRequestParams, service::RunningService, transport::TokioChildProcess,
    RoleClient, ServiceExt,
};
use serde_json::Value;
use std::time::Duration;
use tokio::{process::Command, time::timeout};

const TIMEOUT: Duration = Duration::from_secs(90);
/// The first start also downloads the package.
const INSTALL_TIMEOUT: Duration = Duration::from_secs(150);
const MAX_LINE_BYTES: usize = 2_000_000;
const MAX_RESULT_CHARS: usize = 40_000;

pub(crate) struct Tool {
    pub name: String,
    pub description: String,
    pub schema: Value,
    server: usize,
    remote: String,
}

#[derive(Default)]
pub(crate) struct Toolbox {
    sessions: Vec<RunningService<RoleClient, ()>>,
    pub tools: Vec<Tool>,
}

async fn start(launch: &Launch) -> Result<RunningService<RoleClient, ()>, String> {
    let failed = || {
        format!(
            "Không chạy được MCP {}. Kiểm tra mạng và Node.js.",
            launch.id
        )
    };
    let mut command = Command::new(&launch.command);
    command.args(&launch.args);
    let (transport, _) = TokioChildProcess::builder(command)
        .stderr(std::process::Stdio::null())
        .max_line_length(MAX_LINE_BYTES)
        .spawn()
        .map_err(|_| failed())?;
    timeout(INSTALL_TIMEOUT, ().serve(transport))
        .await
        .map_err(|_| failed())?
        .map_err(|_| failed())
}

impl Toolbox {
    pub(crate) async fn open(launches: &[Launch]) -> Result<Self, String> {
        let mut toolbox = Self::default();
        for launch in launches {
            toolbox.add(launch).await?;
        }
        Ok(toolbox)
    }

    async fn add(&mut self, launch: &Launch) -> Result<(), String> {
        let session = start(launch).await?;
        let listed = timeout(TIMEOUT, session.list_all_tools())
            .await
            .map_err(|_| format!("MCP {} không trả danh sách công cụ.", launch.id))?
            .map_err(|_| format!("MCP {} không trả danh sách công cụ.", launch.id))?;
        let server = self.sessions.len();
        let allowed = listed.into_iter().filter(|tool| {
            launch
                .tools
                .is_none_or(|tools| tools.iter().any(|name| *name == tool.name))
        });
        self.tools.extend(allowed.map(|tool| Tool {
            name: format!("{}__{}", launch.id, tool.name),
            description: tool.description.unwrap_or_default().into_owned(),
            schema: Value::Object((*tool.input_schema).clone()),
            server,
            remote: tool.name.into_owned(),
        }));
        self.sessions.push(session);
        Ok(())
    }

    /// The text to give back to the model, and whether the call failed.
    pub(crate) async fn call(&self, name: &str, input: &Value) -> (String, bool) {
        match self.run(name, input).await {
            Ok((text, failed)) => (text.chars().take(MAX_RESULT_CHARS).collect(), failed),
            Err(message) => (message, true),
        }
    }

    async fn run(&self, name: &str, input: &Value) -> Result<(String, bool), String> {
        let tool = self
            .tools
            .iter()
            .find(|tool| tool.name == name)
            .ok_or("Công cụ này không được phép.")?;
        let arguments = input.as_object().cloned().unwrap_or_default();
        let request = CallToolRequestParams::new(tool.remote.clone()).with_arguments(arguments);
        let result = timeout(TIMEOUT, self.sessions[tool.server].call_tool(request))
            .await
            .map_err(|_| "Công cụ quá thời gian phản hồi.")?
            .map_err(|_| "Công cụ từ chối thao tác.")?;
        let text = result
            .content
            .iter()
            .filter_map(|item| item.as_text().map(|content| content.text.as_str()))
            .collect::<Vec<_>>()
            .join("\n");
        Ok((text, result.is_error == Some(true)))
    }
}
