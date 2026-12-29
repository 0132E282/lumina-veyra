use super::*;

type Handler = fn(&LocalZaloService, Input<'_>) -> Result<Value, String>;

fn invalid() -> String {
    "Yêu cầu Zalo không hợp lệ.".to_owned()
}

struct Input<'a>(&'a Value);

impl Input<'_> {
    fn text(&self, key: &str) -> Result<String, String> {
        self.0
            .get(key)
            .and_then(Value::as_str)
            .map(str::to_owned)
            .ok_or_else(invalid)
    }

    fn boolean(&self, key: &str) -> Result<bool, String> {
        self.0.get(key).and_then(Value::as_bool).ok_or_else(invalid)
    }

    fn optional<T: serde::de::DeserializeOwned>(&self, key: &str) -> Result<Option<T>, String> {
        self.0
            .get(key)
            .filter(|value| !value.is_null())
            .map(|value| serde_json::from_value(value.clone()).map_err(|_| invalid()))
            .transpose()
    }
}

pub(super) fn run(service: &LocalZaloService, name: &str, args: &Value) -> Result<Value, String> {
    let (_, handle) = HANDLERS
        .iter()
        .find(|(key, _)| *key == name)
        .ok_or_else(invalid)?;
    handle(service, Input(args))
}

const HANDLERS: &[(&str, Handler)] = &[
    ("zalo_cached_load", |service, input| {
        Ok(zalo_cached_load(
            service.app.clone(),
            &service.workers,
            input.optional("account")?,
            input.optional("thread")?,
            input.optional("limit")?,
        )?
        .unwrap_or(Value::Null))
    }),
    ("zalo_accounts", |service, _input| {
        zalo_accounts(service.app.clone(), &service.workers)
    }),
    ("zalo_start", |service, input| {
        zalo_start(
            service.app.clone(),
            &service.workers,
            input.text("attemptId")?,
        )?;
        Ok(Value::Null)
    }),
    ("zalo_restore", |service, input| {
        Ok(json!(zalo_restore(
            service.app.clone(),
            &service.workers,
            input.text("attemptId")?,
            input.optional("account")?
        )?))
    }),
    ("zalo_restore_background", |service, _input| {
        Ok(json!(zalo_restore_background(
            service.app.clone(),
            &service.workers
        )?))
    }),
    ("zalo_forget_session", |service, input| {
        Ok(json!(zalo_forget_session(
            service.app.clone(),
            &service.workers,
            input.optional("account")?
        )?))
    }),
    ("zalo_cleanup_sessions", |service, _input| {
        zalo_cleanup_sessions(service.app.clone(), &service.workers)?;
        Ok(Value::Null)
    }),
    ("zalo_stop", |service, input| {
        zalo_stop(
            &service.workers,
            input.optional("account")?,
            input.optional("qrOnly")?,
        )?;
        Ok(Value::Null)
    }),
    ("zalo_download_attachment", |service, input| {
        Ok(zalo_download_attachment(
            &service.workers,
            input.text("threadId")?,
            input.boolean("group")?,
            input.text("messageId")?,
            input.optional("account")?,
            input.optional("maxBytes")?,
        )?)
    }),
    ("zalo_verify_direct", |service, input| {
        Ok(json!(zalo_verify_direct(
            service.app.clone(),
            &service.workers,
            input.text("threadId")?,
            input.optional("account")?
        )?))
    }),
    ("zalo_group_history", |service, input| {
        zalo_group_history(
            &service.workers,
            input.text("threadId")?,
            input.optional("account")?,
        )?;
        Ok(Value::Null)
    }),
    ("zalo_phone_sync", |service, input| {
        zalo_phone_sync(&service.workers, input.text("account")?)?;
        Ok(Value::Null)
    }),
    ("zalo_groups_sync", |service, input| {
        zalo_groups_sync(&service.workers, input.optional("account")?)?;
        Ok(Value::Null)
    }),
    ("zalo_read_only_configure", |_service, input| {
        let accounts = input
            .0
            .get("accounts")
            .and_then(Value::as_array)
            .ok_or_else(invalid)?
            .iter()
            .map(|value| value.as_str().map(str::to_owned).ok_or_else(invalid))
            .collect::<Result<Vec<_>, _>>()?;
        zalo_read_only_configure(
            accounts,
            input.optional("threads")?,
            input.optional("deniedThreads")?,
        )?;
        Ok(Value::Null)
    }),
    ("zalo_link_preview", |_service, input| {
        let task = links::zalo_link_preview(
            input.text("account")?,
            input.text("thread")?,
            input.boolean("group")?,
            input.text("id")?,
        );
        Ok(
            std::thread::spawn(move || lumina_providers::cli::runtime().block_on(task))
                .join()
                .map_err(|_| invalid())?,
        )
    }),
    ("zalo_typing", |service, input| {
        zalo_typing(
            &service.workers,
            input.text("account")?,
            input.text("threadId")?,
            input.boolean("group")?,
            input.optional("automated")?,
        )?;
        Ok(Value::Null)
    }),
    ("zalo_react", |service, input| {
        zalo_react(
            &service.workers,
            input.text("account")?,
            input.text("threadId")?,
            input.boolean("group")?,
            input.text("messageId")?,
            input.text("emoji")?,
            input.text("requestId")?,
        )?;
        Ok(Value::Null)
    }),
    ("zalo_undo", |service, input| {
        zalo_undo(
            &service.workers,
            input.text("account")?,
            input.text("threadId")?,
            input.boolean("group")?,
            input.text("messageId")?,
            input.text("requestId")?,
        )?;
        Ok(Value::Null)
    }),
    ("zalo_send", |service, input| {
        zalo_send(
            &service.workers,
            input.text("threadId")?,
            input.boolean("group")?,
            input.text("text")?,
            input.text("requestId")?,
            input.optional("quoteId")?,
            input.optional("account")?,
            input.optional("automated")?,
        )?;
        Ok(Value::Null)
    }),
    ("zalo_sticker_pack", |_service, input| {
        let task = stickers::zalo_sticker_pack(input.text("link")?);
        std::thread::spawn(move || lumina_providers::cli::runtime().block_on(task))
            .join()
            .map_err(|_| invalid())?
    }),
    ("zalo_sticker_store", |_service, _input| {
        std::thread::spawn(|| {
            lumina_providers::cli::runtime().block_on(stickers::zalo_sticker_store())
        })
        .join()
        .map_err(|_| invalid())?
    }),
    ("zalo_sticker_suggest", |service, input| {
        let worker = service
            .workers
            .pick_for(input.optional::<String>("account")?.as_deref())?;
        stickers::request_suggestions(&worker, &input.text("keyword")?)?;
        Ok(Value::Null)
    }),
    ("zalo_send_sticker", |service, input| {
        let account: Option<String> = input.optional("account")?;
        let worker = service.workers.pick_for(account.as_deref())?;
        let expected = account.or_else(|| worker_account(&worker));
        zalo_send_sticker(
            &worker,
            expected.as_deref(),
            input.text("threadId")?,
            input.boolean("group")?,
            input
                .0
                .get("stickerId")
                .and_then(Value::as_u64)
                .ok_or_else(invalid)?,
            input.text("requestId")?,
        )?;
        Ok(Value::Null)
    }),
    ("zalo_send_file", |service, input| {
        zalo_send_file(
            &service.workers,
            input.text("threadId")?,
            input.boolean("group")?,
            input.text("filename")?,
            input.text("data")?,
            input.optional("width")?,
            input.optional("height")?,
            input.text("requestId")?,
            input.optional("account")?,
            input.optional("more")?,
        )?;
        Ok(Value::Null)
    }),
];
