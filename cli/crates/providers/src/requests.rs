use super::cli;
use lumina_protocol::response_error;
use lumina_protocol::response_ok;
use lumina_protocol::response_serialized;
use lumina_protocol::EmptyInput;
use lumina_protocol::Request;
use lumina_protocol::Response;
use serde::Deserialize;
use serde_json::json;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChatStartInput {
    job_id: String,
    provider: String,
    model: String,
    #[serde(default)]
    effort: Option<String>,
    prompt: String,
    #[serde(default)]
    images: Option<Vec<String>>,
    web_search: Option<bool>,
    #[serde(default)]
    google_account: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChatJobInput {
    job_id: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProviderInput {
    provider: String,
}

pub async fn handle_ai_cli_detect(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    if serde_json::from_value::<EmptyInput>(input).is_err() {
        return response_error(
            request_id,
            "INVALID_INPUT",
            "Input ai_cli_detect không hợp lệ.",
        );
    }
    response_serialized(request_id, cli::ai_cli_detect())
}

pub async fn handle_ai_anthropic_models(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    if serde_json::from_value::<EmptyInput>(input).is_err() {
        return response_error(
            request_id,
            "INVALID_INPUT",
            "Input ai_anthropic_models không hợp lệ.",
        );
    }
    match cli::ai_anthropic_models().await {
        Ok(models) => response_serialized(request_id, models),
        Err(message) => response_error(request_id, "INTERNAL", message),
    }
}

pub async fn handle_ai_openai_models(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    if serde_json::from_value::<EmptyInput>(input).is_err() {
        return response_error(
            request_id,
            "INVALID_INPUT",
            "Input ai_openai_models không hợp lệ.",
        );
    }
    match cli::ai_openai_models().await {
        Ok(models) => response_serialized(request_id, models),
        Err(message) => response_error(request_id, "INTERNAL", message),
    }
}

pub async fn handle_ai_cli_start(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let input = match serde_json::from_value::<ChatStartInput>(input) {
        Ok(input) => input,
        Err(_) => {
            return response_error(request_id, "INVALID_INPUT", "Yêu cầu chat AI không hợp lệ.")
        }
    };
    match cli::ai_cli_start_backend(
        input.job_id,
        input.provider,
        input.model,
        input.effort,
        input.prompt,
        input.images,
        input.web_search,
        input.google_account,
    ) {
        Ok(()) => response_ok(request_id, json!({})),
        Err(message) => response_error(request_id, "INTERNAL", message),
    }
}

fn chat_poll_response(request_id: String, poll: cli::ChatPoll) -> Response {
    match serde_json::to_value(poll) {
        Ok(data) => response_ok(request_id, data),
        Err(_) => response_error(request_id, "INTERNAL", "Không đọc được trạng thái chat AI."),
    }
}

pub async fn handle_ai_cli_poll(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let input = match serde_json::from_value::<ChatJobInput>(input) {
        Ok(input) => input,
        Err(_) => {
            return response_error(
                request_id,
                "INVALID_INPUT",
                "Yêu cầu kiểm tra chat AI không hợp lệ.",
            )
        }
    };
    match cli::ai_cli_poll(input.job_id) {
        Ok(result) => chat_poll_response(request_id, result),
        Err(message) => response_error(request_id, "NOT_FOUND", message),
    }
}

pub async fn handle_ai_cli_cancel(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let input = match serde_json::from_value::<ChatJobInput>(input) {
        Ok(input) => input,
        Err(_) => {
            return response_error(
                request_id,
                "INVALID_INPUT",
                "Yêu cầu dừng chat AI không hợp lệ.",
            )
        }
    };
    match cli::ai_cli_cancel(input.job_id) {
        Ok(()) => response_ok(request_id, json!({})),
        Err(message) => response_error(request_id, "NOT_FOUND", message),
    }
}

pub async fn handle_ai_cli_login(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let input = match serde_json::from_value::<ProviderInput>(input) {
        Ok(input) => input,
        Err(_) => {
            return response_error(
                request_id,
                "INVALID_INPUT",
                "Yêu cầu đăng nhập AI không hợp lệ.",
            )
        }
    };
    match cli::ai_cli_login(input.provider) {
        Ok(()) => response_ok(request_id, json!({})),
        Err(message) => response_error(request_id, "INTERNAL", message),
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct AccountInput {
    provider: String,
    /// Absent: only list the accounts.
    action: Option<String>,
    id: Option<String>,
}

pub async fn handle_ai_cli_account(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let Ok(input) = serde_json::from_value::<AccountInput>(input) else {
        return response_error(request_id, "INVALID_INPUT", "Yêu cầu tài khoản AI không hợp lệ.");
    };
    let result = tokio::task::spawn_blocking(move || match input.action {
        Some(action) => cli::ai_cli_account(&input.provider, &action, &input.id.unwrap_or_default()),
        None => cli::ai_cli_accounts(&input.provider),
    })
    .await
    .unwrap_or_else(|_| Err("Không đọc được tài khoản AI.".to_owned()));
    match result {
        Ok(accounts) => response_ok(request_id, json!(accounts)),
        Err(message) => response_error(request_id, "INTERNAL", message),
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct McpSetInput {
    id: String,
    enabled: bool,
}

pub async fn handle_ai_mcp_list(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    if serde_json::from_value::<EmptyInput>(input).is_err() {
        return response_error(
            request_id,
            "INVALID_INPUT",
            "Input ai_mcp_list không hợp lệ.",
        );
    }
    match crate::market::list() {
        Ok(items) => response_serialized(request_id, items),
        Err(message) => response_error(request_id, "MCP_FAILED", &message),
    }
}

pub async fn handle_ai_mcp_set(request: Request) -> Response {
    let Request {
        request_id, input, ..
    } = request;
    let Ok(input) = serde_json::from_value::<McpSetInput>(input) else {
        return response_error(
            request_id,
            "INVALID_INPUT",
            "Input ai_mcp_set không hợp lệ.",
        );
    };
    match crate::market::set(&input.id, input.enabled).await {
        Ok(items) => response_serialized(request_id, items),
        Err(message) => response_error(request_id, "MCP_FAILED", &message),
    }
}
