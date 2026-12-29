//! Loopback commands of the Messenger and Discord backends (same names and input shapes as the former Tauri commands).
use crate::discord::personal as discord;
use crate::messenger;
use lumina_common::host;
use serde_json::Value;

const INVALID: &str = "Yêu cầu không hợp lệ.";

struct Input(Value);

impl Input {
    fn field<T: serde::de::DeserializeOwned>(&self, name: &str) -> Result<T, String> {
        serde_json::from_value(self.0.get(name).cloned().unwrap_or(Value::Null))
            .map_err(|_| INVALID.to_owned())
    }

    fn text(&self, key: &str) -> Result<String, String> {
        self.field(key)
    }

    fn optional(&self, key: &str) -> Result<Option<String>, String> {
        self.field(key)
    }
}

/// Brings the signed-in accounts back once per service process. Every command that reads or writes the slot lists does this first,
/// so a new account is never saved over the stored list. Events and web-only commands do not start any browser.
pub fn restore() {
    static RESTORED: std::sync::Once = std::sync::Once::new();
    RESTORED.call_once(|| {
        messenger::restore_personal();
        discord::restore();
    });
}

type ResultValue = Result<Value, String>;
type Handler =
    fn(Input) -> std::pin::Pin<Box<dyn std::future::Future<Output = ResultValue> + Send>>;

struct Route {
    name: &'static str,
    needs_restore: bool,
    handle: Handler,
}

macro_rules! routes {
    ($( $name:literal => ($handler:ident, $restore:literal) ),+ $(,)?) => {
        const ROUTES: &[Route] = &[$( Route {
            name: $name, needs_restore: $restore,
            handle: |input| Box::pin($handler(input)),
        } ),+];
    };
}

routes! {
    "social_restore" => (social_restore, true),
    "social_notify_settings" => (social_notify_settings, false),
    "events_publish" => (events_publish, false),
    "facebook_publish_page" => (facebook_publish_page, false),
    "messenger_connect" => (messenger_connect, false),
    "messenger_accounts" => (messenger_accounts, false),
    "messenger_forget" => (messenger_forget, false),
    "messenger_conversations" => (messenger_conversations, false),
    "messenger_messages" => (messenger_messages, false),
    "messenger_send" => (messenger_send, false),
    "messenger_react" => (messenger_react, true),
    "messenger_unsend" => (messenger_unsend, true),
    "messenger_download_file" => (messenger_download_file, true),
    "open_messenger_personal" => (open_messenger_personal, true),
    "messenger_open_facebook" => (messenger_open_facebook, true),
    "messenger_personal_post_login" => (messenger_personal_post_login, true),
    "messenger_personal_post_ack" => (messenger_personal_post_ack, true),
    "messenger_diagnose_personal" => (messenger_diagnose_personal, true),
    "messenger_publish_personal" => (messenger_publish_personal, true),
    "messenger_sync_facebook_groups" => (messenger_sync_facebook_groups, true),
    "messenger_facebook_groups_status" => (messenger_facebook_groups_status, true),
    "messenger_enter_pin" => (messenger_enter_pin, true),
    "messenger_personal_accounts" => (messenger_personal_accounts, true),
    "messenger_web_profile_open" => (messenger_web_profile_open, false),
    "shop_browser_open" => (shop_browser_open, true),
    "shop_browser_step" => (shop_browser_step, true),
    "logout_messenger" => (logout_messenger, true),
    "messenger_api_start" => (messenger_api_start, true),
    "messenger_api_stop" => (messenger_api_stop, true),
    "messenger_api_status" => (messenger_api_status, true),
    "open_discord_personal" => (open_discord_personal, true),
    "discord_personal_accounts" => (discord_personal_accounts, true),
    "discord_personal_conversations" => (discord_personal_conversations, true),
    "discord_personal_guilds" => (discord_personal_guilds, true),
    "discord_personal_open_guild" => (discord_personal_open_guild, true),
    "discord_personal_messages" => (discord_personal_messages, true),
    "discord_personal_send" => (discord_personal_send, true),
    "discord_personal_send_file" => (discord_personal_send_file, true),
    "discord_personal_pins" => (discord_personal_pins, true),
    "discord_personal_edit" => (discord_personal_edit, true),
    "discord_personal_delete" => (discord_personal_delete, true),
    "discord_personal_react" => (discord_personal_react, true),
    "logout_discord_personal" => (logout_discord_personal, true),
}

fn route(name: &str) -> Option<&'static Route> {
    ROUTES.iter().find(|entry| entry.name == name)
}

pub fn supports(name: &str) -> bool {
    route(name).is_some()
}

pub async fn command(name: &str, input: Value) -> ResultValue {
    host::attach_runtime();
    let route = route(name).ok_or_else(|| INVALID.to_owned())?;
    if route.needs_restore {
        restore();
    }
    (route.handle)(Input(input)).await
}

async fn shop_browser(input: Input, open: bool) -> ResultValue {
    let shop = input.text("shop")?;
    let id = input.text("id")?;
    let action = input.0["action"].clone();
    let ai = input.0["ai"].as_bool() == Some(true);
    tokio::task::spawn_blocking(move || {
        if ai && !open {
            crate::shop::step_ai(&shop, &action)
        } else if open {
            crate::shop::open(&shop, &id).map(|()| Value::Null)
        } else {
            crate::shop::step(&shop, &id, &action)
        }
    })
    .await
    .map_err(|_| "Không chạy được Trình duyệt Lumina.".to_owned())?
}

async fn social_restore(_input: Input) -> ResultValue {
    Ok(Value::Null)
}

async fn social_notify_settings(input: Input) -> ResultValue {
    crate::notices::configure(input.field("mutedChats")?, input.field("accountSettings")?)
        .map(|()| Value::Null)
}

async fn events_publish(input: Input) -> ResultValue {
    lumina_common::feed::events_publish(input.field("event")?).map(|()| Value::Null)
}

async fn facebook_publish_page(input: Input) -> ResultValue {
    messenger::facebook_publish_page(
        input.text("pageId")?,
        input.text("message")?,
        input.field("scheduledAt")?,
    )
    .await
    .map(Value::String)
}

async fn messenger_connect(input: Input) -> ResultValue {
    messenger::messenger_connect(input.text("pageId")?, input.text("accessToken")?).await
}

async fn messenger_accounts(_input: Input) -> ResultValue {
    messenger::messenger_accounts()
}

async fn messenger_forget(input: Input) -> ResultValue {
    messenger::messenger_forget(input.text("pageId")?).map(|()| Value::Null)
}

async fn messenger_conversations(input: Input) -> ResultValue {
    messenger::messenger_conversations(input.text("pageId")?).await
}

async fn messenger_messages(input: Input) -> ResultValue {
    messenger::messenger_messages(input.text("pageId")?, input.text("conversationId")?).await
}

async fn messenger_send(input: Input) -> ResultValue {
    messenger::messenger_send(
        input.text("pageId")?,
        input.text("recipientId")?,
        input.text("text")?,
    )
    .await
}

async fn messenger_react(input: Input) -> ResultValue {
    messenger::messenger_react(
        input.text("threadId")?,
        input.text("messageId")?,
        input.text("emoji")?,
        input.text("requestId")?,
        input.optional("account")?,
    )
    .map(|()| Value::Null)
}

async fn messenger_unsend(input: Input) -> ResultValue {
    messenger::messenger_unsend(
        input.text("threadId")?,
        input.text("messageId")?,
        input.text("requestId")?,
        input.optional("account")?,
    )
    .map(|()| Value::Null)
}

async fn messenger_download_file(input: Input) -> ResultValue {
    messenger::messenger_download_file(
        input.text("threadId")?,
        input.text("messageId")?,
        input.text("requestId")?,
        input.text("name")?,
        input.optional("account")?,
    )
    .map(|()| Value::Null)
}

async fn open_messenger_personal(input: Input) -> ResultValue {
    messenger::open_messenger_personal(input.optional("slot")?)
        .await
        .map(Value::String)
}

async fn messenger_open_facebook(input: Input) -> ResultValue {
    messenger::messenger_open_facebook(input.text("slot")?, input.text("destination")?)
        .map(|()| Value::Null)
}

async fn messenger_personal_post_login(input: Input) -> ResultValue {
    messenger::messenger_personal_post_login(input.text("slot")?)
        .await
        .map(|()| Value::Null)
}

async fn messenger_personal_post_ack(input: Input) -> ResultValue {
    messenger::messenger_personal_post_ack(input.text("slot")?, input.text("message")?)
        .await
        .map(|()| Value::Null)
}

async fn messenger_diagnose_personal(input: Input) -> ResultValue {
    messenger::messenger_diagnose_personal(input.text("slot")?)
        .await
        .map(|()| Value::Null)
}

async fn messenger_publish_personal(input: Input) -> ResultValue {
    messenger::messenger_publish_personal(
        input.text("slot")?,
        input.text("message")?,
        input.0["pageName"].as_str().map(str::to_owned),
    )
    .await
    .map(|()| Value::Null)
}

async fn messenger_sync_facebook_groups(input: Input) -> ResultValue {
    messenger::messenger_sync_facebook_groups(input.text("slot")?)
        .await
        .map(|()| Value::Null)
}

async fn messenger_facebook_groups_status(input: Input) -> ResultValue {
    let status = messenger::messenger_facebook_groups_status(input.text("slot")?).await?;
    serde_json::to_value(status).map_err(|_| "Không đọc được trạng thái đồng bộ nhóm.".to_owned())
}

async fn messenger_enter_pin(input: Input) -> ResultValue {
    messenger::messenger_enter_pin(input.text("slot")?, input.text("pin")?).map(|()| Value::Null)
}

async fn messenger_personal_accounts(_input: Input) -> ResultValue {
    Ok(Value::Array(messenger::messenger_personal_accounts()))
}

async fn messenger_web_profile_open(input: Input) -> ResultValue {
    messenger::web_accounts::open(&input.text("id")?)
        .await
        .map(|()| Value::Null)
}

async fn shop_browser_open(input: Input) -> ResultValue {
    shop_browser(input, true).await
}

async fn shop_browser_step(input: Input) -> ResultValue {
    shop_browser(input, false).await
}

async fn logout_messenger(input: Input) -> ResultValue {
    messenger::logout_messenger(input.optional("id")?, input.optional("slot")?).await
}

async fn messenger_api_start(_input: Input) -> ResultValue {
    messenger::api::messenger_api_start().await
}

async fn messenger_api_stop(_input: Input) -> ResultValue {
    messenger::api::messenger_api_stop().map(|()| Value::Null)
}

async fn messenger_api_status(_input: Input) -> ResultValue {
    Ok(messenger::api::messenger_api_status())
}

async fn open_discord_personal(input: Input) -> ResultValue {
    discord::open_discord_personal(input.optional("slot")?)
        .await
        .map(Value::String)
}

async fn discord_personal_accounts(_input: Input) -> ResultValue {
    Ok(Value::Array(discord::discord_personal_accounts()))
}

async fn discord_personal_conversations(input: Input) -> ResultValue {
    discord::discord_personal_conversations(input.text("slot")?)
}

async fn discord_personal_guilds(input: Input) -> ResultValue {
    discord::discord_personal_guilds(input.text("slot")?)
}

async fn discord_personal_open_guild(input: Input) -> ResultValue {
    discord::discord_personal_open_guild(input.text("slot")?, input.text("guildId")?)
        .await
        .map(|()| Value::Null)
}

async fn discord_personal_messages(input: Input) -> ResultValue {
    discord::discord_personal_messages(
        input.text("slot")?,
        input.text("channelId")?,
        input.field("activate")?,
    )
    .await
}

async fn discord_personal_send(input: Input) -> ResultValue {
    discord::discord_personal_send(
        input.text("slot")?,
        input.text("channelId")?,
        input.text("text")?,
    )
    .await
}

async fn discord_personal_send_file(input: Input) -> ResultValue {
    discord::discord_personal_send_file(
        input.text("slot")?,
        input.text("channelId")?,
        input.text("name")?,
        input.text("mime")?,
        input.text("dataBase64")?,
    )
    .await
}

async fn discord_personal_pins(input: Input) -> ResultValue {
    discord::discord_personal_pins(input.text("slot")?, input.text("channelId")?).await
}

async fn discord_personal_edit(input: Input) -> ResultValue {
    discord::discord_personal_edit(
        input.text("slot")?,
        input.text("channelId")?,
        input.text("messageId")?,
        input.text("text")?,
    )
    .await
}

async fn discord_personal_delete(input: Input) -> ResultValue {
    discord::discord_personal_delete(
        input.text("slot")?,
        input.text("channelId")?,
        input.text("messageId")?,
    )
    .await
}

async fn discord_personal_react(input: Input) -> ResultValue {
    discord::discord_personal_react(
        input.text("slot")?,
        input.text("channelId")?,
        input.text("messageId")?,
        input.text("emoji")?,
    )
    .await
}

async fn logout_discord_personal(input: Input) -> ResultValue {
    discord::logout_discord_personal(input.text("slot")?)
        .await
        .map(|()| Value::Null)
}
