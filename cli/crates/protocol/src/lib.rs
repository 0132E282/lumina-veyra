//! Request and response envelope shared by the HTTP and JSONL transports.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{future::Future, pin::Pin};

pub const SCHEMA_VERSION: u32 = 1;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EmptyInput {}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub request_id: String,
    pub schema_version: u32,
    pub command: String,
    pub input: Value,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Response {
    pub schema_version: u32,
    pub request_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<ErrorBody>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorBody {
    pub code: &'static str,
    pub message: String,
    pub retryable: bool,
    pub request_id: String,
}

pub fn response_ok(request_id: String, data: Value) -> Response {
    Response {
        schema_version: SCHEMA_VERSION,
        request_id,
        data: Some(data),
        error: None,
    }
}

pub fn response_error(
    request_id: String,
    code: &'static str,
    message: impl Into<String>,
) -> Response {
    Response {
        schema_version: SCHEMA_VERSION,
        request_id: request_id.clone(),
        data: None,
        error: Some(ErrorBody {
            code,
            message: message.into(),
            retryable: false,
            request_id,
        }),
    }
}

pub fn response_from(request_id: String, result: Result<Value, String>) -> Response {
    match result {
        Ok(data) => response_ok(request_id, data),
        Err(message) => response_error(request_id, "INVALID_INPUT", message),
    }
}

pub fn response_serialized<T: Serialize>(request_id: String, data: T) -> Response {
    match serde_json::to_value(data) {
        Ok(data) => response_ok(request_id, data),
        Err(_) => response_error(request_id, "INTERNAL", "Không mã hóa được phản hồi CLI."),
    }
}

pub type ServiceHandler<Input> =
    fn(Input) -> Pin<Box<dyn Future<Output = Result<Value, String>> + Send>>;
pub type ServiceRoutes<Input> = &'static [(&'static str, ServiceHandler<Input>)];

pub fn service_handler<Input>(
    routes: ServiceRoutes<Input>,
    name: &str,
) -> Option<ServiceHandler<Input>> {
    routes
        .iter()
        .find_map(|(key, handle)| (*key == name).then_some(*handle))
}
