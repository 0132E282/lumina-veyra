//! Loopback commands of the Messenger and Discord backends (same names and input shapes as the former Tauri commands).
use crate::{discord::personal as discord, host, messenger};
use serde_json::Value;

const INVALID: &str = "Yêu cầu không hợp lệ.";

pub const COMMANDS: &[&str] = &[
    "social_restore",
    "social_notify_settings",
    "events_publish",
    "facebook_publish_page",
    "messenger_connect",
    "messenger_accounts",
    "messenger_forget",
    "messenger_conversations",
    "messenger_messages",
    "messenger_send",
    "messenger_react",
    "messenger_unsend",
    "messenger_download_file",
    "open_messenger_personal",
    "messenger_open_facebook",
    "messenger_personal_post_login",
    "messenger_personal_post_ack",
    "messenger_diagnose_personal",
    "messenger_publish_personal",
    "messenger_sync_facebook_groups",
    "messenger_facebook_groups_status",
    "messenger_enter_pin",
    "messenger_personal_accounts",
    "messenger_web_profile_open",
    "shop_browser_open",
    "shop_browser_step",
    "logout_messenger",
    "messenger_api_start",
    "messenger_api_stop",
    "messenger_api_status",
    "open_discord_personal",
    "discord_personal_accounts",
    "discord_personal_conversations",
    "discord_personal_guilds",
    "discord_personal_open_guild",
    "discord_personal_messages",
    "discord_personal_send",
    "discord_personal_send_file",
    "discord_personal_pins",
    "discord_personal_edit",
    "discord_personal_delete",
    "discord_personal_react",
    "logout_discord_personal",
];

fn field<T: serde::de::DeserializeOwned>(input: &Value, name: &str) -> Result<T, String> {
    serde_json::from_value(input.get(name).cloned().unwrap_or(Value::Null)).map_err(|_| INVALID.to_owned())
}

/// Brings the signed-in accounts back once per service process. Every command that reads or writes the slot lists does this first,
/// so a new account is never saved over the stored list. Events and web-only commands do not start any browser.
pub(crate) fn restore() {
    static RESTORED: std::sync::Once = std::sync::Once::new();
    RESTORED.call_once(|| {
        messenger::restore_personal();
        discord::restore();
    });
}

pub async fn command(name: &str, input: Value) -> Result<Value, String> {
    host::attach_runtime();
    if !matches!(name, "social_notify_settings" | "events_publish" | "messenger_web_profile_open" | "facebook_publish_page"
        | "messenger_connect" | "messenger_accounts" | "messenger_forget" | "messenger_conversations" | "messenger_messages" | "messenger_send")
    {
        restore();
    }
    let text = |key: &str| field::<String>(&input, key);
    let optional = |key: &str| field::<Option<String>>(&input, key);
    let done = |()| Value::Null;
    match name {
        "social_restore" => Ok(Value::Null),
        "social_notify_settings" => crate::notices::configure(field(&input, "mutedChats")?, field(&input, "accountSettings")?).map(done),
        "events_publish" => crate::feed::events_publish(field(&input, "event")?).map(done),
        "facebook_publish_page" => messenger::facebook_publish_page(text("pageId")?, text("message")?, field(&input, "scheduledAt")?).await.map(Value::String),
        "messenger_connect" => messenger::messenger_connect(text("pageId")?, text("accessToken")?).await,
        "messenger_accounts" => messenger::messenger_accounts(),
        "messenger_forget" => messenger::messenger_forget(text("pageId")?).map(done),
        "messenger_conversations" => messenger::messenger_conversations(text("pageId")?).await,
        "messenger_messages" => messenger::messenger_messages(text("pageId")?, text("conversationId")?).await,
        "messenger_send" => messenger::messenger_send(text("pageId")?, text("recipientId")?, text("text")?).await,
        "messenger_react" => messenger::messenger_react(text("threadId")?, text("messageId")?, text("emoji")?, text("requestId")?, optional("account")?).map(done),
        "messenger_unsend" => messenger::messenger_unsend(text("threadId")?, text("messageId")?, text("requestId")?, optional("account")?).map(done),
        "messenger_download_file" => messenger::messenger_download_file(text("threadId")?, text("messageId")?, text("requestId")?, text("name")?, optional("account")?).map(done),
        "open_messenger_personal" => messenger::open_messenger_personal(optional("slot")?).await.map(Value::String),
        "messenger_open_facebook" => messenger::messenger_open_facebook(text("slot")?, text("destination")?).map(done),
        "messenger_personal_post_login" => messenger::messenger_personal_post_login(text("slot")?).await.map(done),
        "messenger_personal_post_ack" => messenger::messenger_personal_post_ack(text("slot")?, text("message")?).await.map(done),
        "messenger_diagnose_personal" => messenger::messenger_diagnose_personal(text("slot")?).await.map(done),
        "messenger_publish_personal" => messenger::messenger_publish_personal(text("slot")?, text("message")?, input["pageName"].as_str().map(str::to_owned)).await.map(done),
        "messenger_sync_facebook_groups" => messenger::messenger_sync_facebook_groups(text("slot")?).await.map(done),
        "messenger_facebook_groups_status" => {
            let status = messenger::messenger_facebook_groups_status(text("slot")?).await?;
            serde_json::to_value(status).map_err(|_| "Không đọc được trạng thái đồng bộ nhóm.".to_owned())
        }
        "messenger_enter_pin" => messenger::messenger_enter_pin(text("slot")?, text("pin")?).map(done),
        "messenger_personal_accounts" => Ok(Value::Array(messenger::messenger_personal_accounts())),
        "messenger_web_profile_open" => messenger::web_accounts::open(&text("id")?).await.map(done),
        "shop_browser_open" | "shop_browser_step" => {
            let (shop, id) = (text("shop")?, text("id")?);
            let action = input["action"].clone();
            let open = name == "shop_browser_open";
            tokio::task::spawn_blocking(move || {
                if open { crate::shop::open(&shop, &id).map(|()| Value::Null) } else { crate::shop::step(&shop, &id, &action) }
            })
            .await
            .map_err(|_| "Không chạy được Trình duyệt Lumina.".to_owned())?
        }
        "logout_messenger" => messenger::logout_messenger(optional("id")?, optional("slot")?).await,
        "messenger_api_start" => messenger::api::messenger_api_start().await,
        "messenger_api_stop" => messenger::api::messenger_api_stop().map(done),
        "messenger_api_status" => Ok(messenger::api::messenger_api_status()),
        "open_discord_personal" => discord::open_discord_personal(optional("slot")?).await.map(Value::String),
        "discord_personal_accounts" => Ok(Value::Array(discord::discord_personal_accounts())),
        "discord_personal_conversations" => discord::discord_personal_conversations(text("slot")?),
        "discord_personal_guilds" => discord::discord_personal_guilds(text("slot")?),
        "discord_personal_open_guild" => discord::discord_personal_open_guild(text("slot")?, text("guildId")?).await.map(done),
        "discord_personal_messages" => discord::discord_personal_messages(text("slot")?, text("channelId")?, field(&input, "activate")?).await,
        "discord_personal_send" => discord::discord_personal_send(text("slot")?, text("channelId")?, text("text")?).await,
        "discord_personal_send_file" => discord::discord_personal_send_file(text("slot")?, text("channelId")?, text("name")?, text("mime")?, text("dataBase64")?).await,
        "discord_personal_pins" => discord::discord_personal_pins(text("slot")?, text("channelId")?).await,
        "discord_personal_edit" => discord::discord_personal_edit(text("slot")?, text("channelId")?, text("messageId")?, text("text")?).await,
        "discord_personal_delete" => discord::discord_personal_delete(text("slot")?, text("channelId")?, text("messageId")?).await,
        "discord_personal_react" => discord::discord_personal_react(text("slot")?, text("channelId")?, text("messageId")?, text("emoji")?).await,
        "logout_discord_personal" => discord::logout_discord_personal(text("slot")?).await.map(done),
        _ => Err(INVALID.into()),
    }
}

