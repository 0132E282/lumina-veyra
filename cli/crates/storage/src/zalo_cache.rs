//! Account-scoped partial Zalo cache; the provider remains the source of truth.
use super::{now_ms, Result, Store, StoreError};
use rusqlite::{params, OptionalExtension, TransactionBehavior};

#[derive(Debug, Clone)]
pub struct ZaloCachedGroup {
    pub id: String,
    pub name: Option<String>,
}
#[derive(Debug, Clone)]
pub struct ZaloCachedMessage {
    pub thread_id: String,
    pub group: bool,
    pub id: String,
    pub sender: String,
    pub sender_id: Option<String>,
    pub unsupported: bool,
    pub text: String,
    pub timestamp: String,
    pub own: bool,
    pub kind: Option<String>,
}
#[derive(Debug, Clone)]
pub struct ZaloSnapshot {
    pub remote_account_id: String,
    pub account_name: Option<String>,
    pub status_text: Option<String>,
    pub groups: Vec<ZaloCachedGroup>,
    pub messages: Vec<ZaloCachedMessage>,
}
fn valid_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 128 && value.bytes().all(|b| b.is_ascii_digit())
}
fn account_id(remote: &str) -> String {
    format!("zalo:{remote}")
}
fn thread_remote(group: bool, id: &str) -> String {
    format!("{}:{id}", if group { "g" } else { "u" })
}

impl Store {
    /// Persist only allowlisted public profile fields for an already-bound account.
    pub fn upsert_zalo_profile(
        &self,
        remote_account: &str,
        display_name: Option<&str>,
        zalo_name: Option<&str>,
        status_text: Option<Option<&str>>,
    ) -> Result<()> {
        if !valid_id(remote_account)
            || display_name.is_some_and(|v| v.len() > 480)
            || zalo_name.is_some_and(|v| v.len() > 480)
            || status_text.flatten().is_some_and(|v| v.len() > 1200)
        {
            return Err(StoreError::InvalidInput("zalo profile"));
        }
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| StoreError::Io("cache lock".into()))?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let account: Option<String> = tx.query_row("SELECT id FROM accounts WHERE provider='zalo' AND account_kind='personal' AND remote_user_id=?1", [remote_account], |row| row.get(0)).optional()?;
        let account = account.ok_or(StoreError::NotFound)?;
        let changed = tx.execute("INSERT INTO account_profiles(account_id,provider_user_id,display_name,zalo_name,status_text,observed_at) VALUES (?1,?2,?3,?4,?5,?6) ON CONFLICT(account_id) DO UPDATE SET display_name=COALESCE(excluded.display_name,account_profiles.display_name),zalo_name=COALESCE(excluded.zalo_name,account_profiles.zalo_name),status_text=CASE WHEN ?7 THEN excluded.status_text ELSE account_profiles.status_text END,observed_at=excluded.observed_at WHERE account_profiles.provider_user_id=excluded.provider_user_id", params![account, remote_account, display_name, zalo_name, status_text.flatten(), now_ms(), status_text.is_some()])?;
        if changed != 1 {
            return Err(StoreError::AccountMismatch);
        }
        let name = display_name
            .filter(|v| !v.is_empty())
            .or_else(|| zalo_name.filter(|v| !v.is_empty()))
            .or_else(|| {
                if display_name.is_some() && zalo_name.is_some() {
                    Some("")
                } else {
                    None
                }
            });
        if let Some(name) = name {
            tx.execute(
                "UPDATE accounts SET display_name=?1 WHERE id=?2",
                params![name, account],
            )?;
        }
        tx.commit()?;
        Ok(())
    }
    /// Only cached direct conversations owned by this exact provider account are eligible.
    pub fn zalo_has_direct_thread(&self, remote_account: &str, thread_id: &str) -> Result<bool> {
        if !valid_id(remote_account) || !valid_id(thread_id) || remote_account == thread_id {
            return Err(StoreError::InvalidInput("zalo conversation"));
        }
        let conn = self
            .conn
            .lock()
            .map_err(|_| StoreError::Io("cache lock".into()))?;
        Ok(conn.query_row("SELECT EXISTS(SELECT 1 FROM conversations c JOIN accounts a ON a.id=c.account_id WHERE a.provider='zalo' AND a.account_kind='personal' AND a.remote_user_id=?1 AND c.remote_id=?2 AND c.kind='direct' AND c.deleted_at IS NULL)", params![remote_account, thread_remote(false, thread_id)], |row| row.get(0))?)
    }
    /// A group sender can be looked up for direct verification, never for sending without verification.
    pub fn zalo_has_group_sender(&self, owner: &str, peer: &str) -> Result<bool> {
        if !valid_id(owner) || !valid_id(peer) || owner == peer || peer == "0" {
            return Ok(false);
        }
        let conn = self
            .conn
            .lock()
            .map_err(|_| StoreError::Io("cache lock".into()))?;
        Ok(conn.query_row(
            "SELECT EXISTS(
            SELECT 1 FROM accounts a JOIN participants p ON p.account_id=a.id
            JOIN messages m ON m.account_id=a.id AND m.sender_id=p.id
            JOIN conversations c ON c.account_id=a.id AND c.id=m.conversation_id
            WHERE a.provider='zalo' AND a.account_kind='personal' AND a.remote_user_id=?1
            AND p.remote_id=?2 AND c.kind='group' AND c.zalo_membership<>'removed'
            AND m.direction='inbound' AND m.deleted_at IS NULL AND c.deleted_at IS NULL)",
            params![owner, peer],
            |row| row.get(0),
        )?)
    }

    /// Read the account picker without loading messages or group memberships.
    pub fn zalo_account_names(&self) -> Result<Vec<(String, Option<String>)>> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| StoreError::Io("cache lock".into()))?;
        let version: i64 = conn.query_row(
            "SELECT COALESCE(MAX(version),0) FROM schema_migrations",
            [],
            |row| row.get(0),
        )?;
        let sql = if version >= 3 {
            "SELECT a.remote_user_id, COALESCE(NULLIF(p.display_name,''), NULLIF(p.zalo_name,''), NULLIF(a.display_name,''))
             FROM accounts a LEFT JOIN account_profiles p ON p.account_id=a.id AND p.provider_user_id=a.remote_user_id
             WHERE a.provider='zalo' AND a.account_kind='personal' ORDER BY a.id LIMIT 101"
        } else {
            "SELECT remote_user_id,NULLIF(display_name,'') FROM accounts WHERE provider='zalo' AND account_kind='personal' ORDER BY id LIMIT 101"
        };
        let mut query = conn.prepare(sql)?;
        let rows = query
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        if rows.len() > 100 {
            return Err(StoreError::InvalidInput("too many zalo accounts"));
        }
        Ok(rows)
    }

    pub fn zalo_account_ids(&self) -> Result<Vec<String>> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| StoreError::Io("cache lock".into()))?;
        let mut query = conn.prepare("SELECT remote_user_id FROM accounts WHERE provider='zalo' AND account_kind='personal' ORDER BY id LIMIT 101")?;
        let ids = query
            .query_map([], |row| row.get(0))?
            .collect::<std::result::Result<Vec<String>, _>>()?;
        if ids.len() > 100 {
            return Err(StoreError::InvalidInput("too many zalo accounts"));
        }
        Ok(ids)
    }
    /// Removes everything stored for one Zalo account (cache, profiles, pictures, contacts) in one transaction.
    /// Rows are found by following the foreign keys from `accounts`, so tables added later are covered too.
    pub fn delete_zalo_account(&self, remote_account: &str) -> Result<()> {
        if !valid_id(remote_account) {
            return Err(StoreError::InvalidInput("zalo account"));
        }
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| StoreError::Io("cache lock".into()))?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let ids = {
            let mut query = tx.prepare("SELECT id FROM accounts WHERE provider='zalo' AND account_kind='personal' AND remote_user_id=?1")?;
            let rows = query
                .query_map([remote_account], |row| row.get::<_, String>(0))?
                .collect::<std::result::Result<Vec<_>, _>>()?;
            rows
        };
        for id in ids {
            delete_rows(&tx, "accounts", "id = ?1", &id, &mut Vec::new())?;
        }
        tx.commit()?;
        Ok(())
    }
    /// All rows are scoped to a backend-validated provider identity and committed atomically.
    pub fn upsert_zalo_cache(
        &self,
        remote_account: &str,
        display_name: Option<&str>,
        groups: &[ZaloCachedGroup],
        messages: &[ZaloCachedMessage],
        replace_groups: bool,
    ) -> Result<()> {
        self.write_zalo_cache(
            remote_account,
            display_name,
            groups,
            messages,
            replace_groups,
            false,
        )
        .map(|_| ())
    }

    /// Phone history fills gaps only. Never replace an existing message or its richer attachment metadata.
    pub fn import_zalo_history(
        &self,
        account: &str,
        messages: &[ZaloCachedMessage],
    ) -> Result<usize> {
        self.write_zalo_cache(account, None, &[], messages, false, true)
    }

    fn write_zalo_cache(
        &self,
        remote_account: &str,
        display_name: Option<&str>,
        groups: &[ZaloCachedGroup],
        messages: &[ZaloCachedMessage],
        replace_groups: bool,
        missing_only: bool,
    ) -> Result<usize> {
        validate_snapshot(remote_account, groups, messages)?;
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| StoreError::Io("cache lock".into()))?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let account = tx.query_row("SELECT id FROM accounts WHERE provider='zalo' AND account_kind='personal' AND remote_user_id=?1", [remote_account], |row| row.get::<_, String>(0)).optional()?.unwrap_or_else(|| account_id(remote_account));
        tx.execute("INSERT INTO accounts(id,provider,account_kind,remote_user_id,display_name) VALUES (?1,'zalo','personal',?2,?3) ON CONFLICT(provider,account_kind,remote_user_id) DO UPDATE SET display_name=CASE WHEN excluded.display_name<>'' THEN excluded.display_name ELSE accounts.display_name END", params![account, remote_account, display_name.unwrap_or("")])?;
        let integration: String = tx.query_row("INSERT INTO integrations(id,account_id,provider,integration_kind,created_at,updated_at) VALUES (?1,?2,'zalo','personal',?3,?3) ON CONFLICT(account_id) DO UPDATE SET updated_at=excluded.updated_at WHERE integrations.provider='zalo' AND integrations.integration_kind='personal' RETURNING id", params![format!("zalo-personal:{account}"), account, now_ms()], |row| row.get(0)).optional()?.ok_or(StoreError::AccountMismatch)?;
        let social_account: String = tx.query_row("INSERT INTO social_accounts(id,integration_id,account_id,provider_user_id) VALUES (?1,?2,?3,?4) ON CONFLICT(account_id) DO UPDATE SET provider_user_id=excluded.provider_user_id WHERE social_accounts.provider_user_id=excluded.provider_user_id AND social_accounts.integration_id=excluded.integration_id RETURNING id", params![format!("social:{account}"), integration, account, remote_account], |row| row.get(0)).optional()?.ok_or(StoreError::AccountMismatch)?;
        if replace_groups {
            tx.execute("UPDATE conversations SET zalo_membership='removed' WHERE account_id=?1 AND kind='group' AND remote_id LIKE 'g:%'", [&account])?;
        }
        for group in groups {
            let remote = thread_remote(true, &group.id);
            let id = format!(
                "zalo-conv:{}",
                super::sha256_hex(format!("{}:{account}:{remote}", account.len()).as_bytes())
            );
            tx.execute("INSERT INTO conversations(id,account_id,remote_id,kind,subject,zalo_membership) VALUES (?1,?2,?3,'group',?4,'active') ON CONFLICT(account_id,remote_id) DO UPDATE SET subject=COALESCE(excluded.subject,conversations.subject),zalo_membership='active'", params![id, account, remote, group.name])?;
        }
        let mut written = 0;
        for m in messages {
            if missing_only {
                let remote = format!("{}:{}", thread_remote(m.group, &m.thread_id), m.id);
                if tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM messages WHERE account_id=?1 AND remote_id=?2)",
                    params![account, remote],
                    |row| row.get::<_, bool>(0),
                )? {
                    continue;
                }
            }
            written += 1;
            store_message(&tx, remote_account, &account, &social_account, m)?;
        }
        tx.execute("INSERT INTO sync_states(account_id,resource_scope,last_success_at,state) VALUES (?1,'zalo_cache',?2,'partial') ON CONFLICT(account_id,resource_scope) DO UPDATE SET last_success_at=excluded.last_success_at,state='partial'", params![account, now_ms()])?;
        tx.commit()?;
        Ok(written)
    }

    pub fn zalo_cache(&self, remote_account: Option<&str>) -> Result<Option<ZaloSnapshot>> {
        self.zalo_cache_scoped(remote_account, None, None)
    }

    /// `thread` ("u:<id>" or "g:<id>") limits the snapshot to one conversation (no groups, newest `limit` messages, via idx_messages_conversation).
    pub fn zalo_cache_scoped(
        &self,
        remote_account: Option<&str>,
        thread: Option<&str>,
        limit: Option<u32>,
    ) -> Result<Option<ZaloSnapshot>> {
        if remote_account.is_some_and(|id| !valid_id(id)) {
            return Err(StoreError::InvalidInput("zalo account"));
        }
        if thread.is_some_and(|t| {
            !t.split_once(':')
                .is_some_and(|(kind, id)| matches!(kind, "u" | "g") && valid_id(id))
        }) {
            return Err(StoreError::InvalidInput("zalo thread"));
        }
        let limit = limit.unwrap_or(1000).clamp(1, 1000);
        let conn = self
            .conn
            .lock()
            .map_err(|_| StoreError::Io("cache lock".into()))?;
        let version: i64 = conn.query_row(
            "SELECT COALESCE(MAX(version),0) FROM schema_migrations",
            [],
            |row| row.get(0),
        )?;
        let account_query = if version >= 3 {
            "SELECT a.id,COALESCE(NULLIF(p.display_name,''),NULLIF(p.zalo_name,''),NULLIF(a.display_name,'')),a.remote_user_id,p.status_text FROM accounts a JOIN sync_states s ON s.account_id=a.id AND s.resource_scope='zalo_cache' LEFT JOIN account_profiles p ON p.account_id=a.id AND p.provider_user_id=a.remote_user_id WHERE a.provider='zalo' AND a.account_kind='personal' AND (?1 IS NULL OR a.remote_user_id=?1) ORDER BY s.last_success_at DESC,a.id LIMIT 1"
        } else {
            "SELECT a.id,NULLIF(a.display_name,''),a.remote_user_id,NULL FROM accounts a JOIN sync_states s ON s.account_id=a.id AND s.resource_scope='zalo_cache' WHERE a.provider='zalo' AND a.account_kind='personal' AND (?1 IS NULL OR a.remote_user_id=?1) ORDER BY s.last_success_at DESC,a.id LIMIT 1"
        };
        let account: Option<(String, Option<String>, String, Option<String>)> = conn
            .query_row(account_query, [remote_account], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })
            .optional()?;
        let Some((account, name, remote_account_id, status_text)) = account else {
            return Ok(None);
        };
        let membership: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('conversations') WHERE name='zalo_membership')", [], |row| row.get(0))?;
        let groups = cached_groups(&conn, membership, &account, thread)?;
        let message_query = if membership {
            "SELECT c.remote_id,m.remote_id,m.sender_display,m.text,m.remote_at,m.direction,m.content_kind,p.remote_id FROM messages m LEFT JOIN participants p ON p.account_id=m.account_id AND p.id=m.sender_id JOIN conversations c ON c.id=m.conversation_id AND c.account_id=m.account_id WHERE m.account_id=?1 AND (c.remote_id LIKE 'u:%' OR (c.remote_id LIKE 'g:%' AND c.zalo_membership<>'removed')) AND m.remote_id IS NOT NULL AND m.deleted_at IS NULL AND c.deleted_at IS NULL ORDER BY m.remote_at DESC,m.id DESC LIMIT 1000"
        } else {
            "SELECT c.remote_id,m.remote_id,m.sender_display,m.text,m.remote_at,m.direction,m.content_kind,p.remote_id FROM messages m LEFT JOIN participants p ON p.account_id=m.account_id AND p.id=m.sender_id JOIN conversations c ON c.id=m.conversation_id AND c.account_id=m.account_id WHERE m.account_id=?1 AND (c.remote_id LIKE 'u:%' OR c.remote_id LIKE 'g:%') AND m.remote_id IS NOT NULL AND m.deleted_at IS NULL AND c.deleted_at IS NULL ORDER BY m.remote_at DESC,m.id DESC LIMIT 1000"
        };
        let message_query = message_query
            .replacen(
                " ORDER BY m.remote_at",
                if thread.is_some() {
                    " AND c.remote_id=?2 ORDER BY m.remote_at"
                } else {
                    " ORDER BY m.remote_at"
                },
                1,
            )
            .replace("LIMIT 1000", &format!("LIMIT {limit}"));
        let mut query = conn.prepare(&message_query)?;
        let args: Vec<&str> = std::iter::once(account.as_str()).chain(thread).collect();
        let messages = query
            .query_map(rusqlite::params_from_iter(args), |r| {
                let remote: String = r.get(0)?;
                let identity: String = r.get(1)?;
                let (kind, thread_id) = remote.split_once(':').unwrap_or(("", ""));
                let id = identity
                    .strip_prefix(&format!("{remote}:"))
                    .unwrap_or("")
                    .to_owned();
                let time: Option<i64> = r.get(4)?;
                let direction: String = r.get(5)?;
                Ok(ZaloCachedMessage {
                    thread_id: thread_id.to_owned(),
                    group: kind == "g",
                    id,
                    sender: r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                    sender_id: r.get(7)?,
                    unsupported: false,
                    text: r.get::<_, Option<String>>(3)?.unwrap_or_default(),
                    timestamp: time.map(|v| v.to_string()).unwrap_or_default(),
                    own: direction == "outbound",
                    kind: r.get(6)?,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(Some(ZaloSnapshot {
            remote_account_id,
            account_name: name,
            status_text,
            groups,
            messages,
        }))
    }
}

fn validate_snapshot(
    remote_account: &str,
    groups: &[ZaloCachedGroup],
    messages: &[ZaloCachedMessage],
) -> Result<()> {
    if !valid_id(remote_account)
        || groups.len() > 500
        || messages.len() > 50
        || groups.iter().any(|g| !valid_id(&g.id))
        || messages.iter().any(|m| {
            !valid_id(&m.thread_id)
                || m.id.is_empty()
                || m.id.len() > 128
                || !m.id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                || m.text.len() > 100_000
                || m.sender.len() > 1024
                || m.sender_id.as_deref().is_some_and(|id| !valid_id(id))
                || !matches!(m.kind.as_deref(), None | Some("file") | Some("image"))
        })
    {
        return Err(StoreError::InvalidInput("zalo cache"));
    }
    Ok(())
}

fn store_sender(
    tx: &rusqlite::Transaction<'_>,
    remote_account: &str,
    account: &str,
    social_account: &str,
    m: &ZaloCachedMessage,
    timestamp: Option<i64>,
) -> Result<Option<String>> {
    let mut participant: Option<String> = None;
    if !m.own {
        if let Some(sender_id) = m.sender_id.as_deref().filter(|id| *id != remote_account) {
            let profile_id = format!(
                "zalo-profile:{}",
                super::sha256_hex(format!("{}:{account}:{sender_id}", account.len()).as_bytes())
            );
            participant = Some(tx.query_row(
                    "INSERT INTO participants(id,account_id,remote_id,display_name) VALUES (?1,?2,?3,?4)
                     ON CONFLICT(account_id,remote_id) DO UPDATE SET display_name=COALESCE(NULLIF(excluded.display_name,''),participants.display_name) RETURNING id",
                    params![profile_id, account, sender_id, m.sender], |row| row.get(0))?);
            tx.execute("INSERT INTO profiles(id,social_account_id,provider_contact_id,display_name,observed_at) VALUES (?1,?2,?3,?4,?5) ON CONFLICT(social_account_id,provider_contact_id) DO UPDATE SET display_name=excluded.display_name,observed_at=excluded.observed_at WHERE excluded.display_name IS NOT NULL AND (profiles.display_name IS NULL OR excluded.observed_at > profiles.observed_at)", params![profile_id, social_account, sender_id, if m.sender.is_empty() { None } else { Some(m.sender.as_str()) }, timestamp.unwrap_or(0)])?;
        }
    }
    Ok(participant)
}

fn store_message(
    tx: &rusqlite::Transaction<'_>,
    remote_account: &str,
    account: &str,
    social_account: &str,
    m: &ZaloCachedMessage,
) -> Result<()> {
    let timestamp = m
        .timestamp
        .parse::<i64>()
        .ok()
        .filter(|t| *t > 0)
        .and_then(|t| {
            if t < 1_000_000_000_000 {
                t.checked_mul(1000)
            } else {
                Some(t)
            }
        });
    let participant = store_sender(tx, remote_account, account, social_account, m, timestamp)?;
    let remote = thread_remote(m.group, &m.thread_id);
    let proposed_conversation = format!(
        "zalo-conv:{}",
        super::sha256_hex(format!("{}:{account}:{remote}", account.len()).as_bytes())
    );
    let remote_message = format!("{remote}:{}", m.id);
    let message = format!(
        "zalo-message:{}",
        super::sha256_hex(format!("{}:{account}:{remote_message}", account.len()).as_bytes())
    );
    let subject = if m.group || m.own || m.sender.is_empty() {
        None
    } else {
        Some(m.sender.as_str())
    };
    let conversation: String = tx.query_row("INSERT INTO conversations(id,account_id,remote_id,kind,subject,last_activity_at,zalo_membership) VALUES (?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(account_id,remote_id) DO UPDATE SET subject=COALESCE(excluded.subject,conversations.subject),last_activity_at=CASE WHEN excluded.last_activity_at IS NULL THEN conversations.last_activity_at WHEN conversations.last_activity_at IS NULL OR excluded.last_activity_at>conversations.last_activity_at THEN excluded.last_activity_at ELSE conversations.last_activity_at END,zalo_membership=CASE WHEN excluded.kind='group' THEN 'active' ELSE conversations.zalo_membership END RETURNING id", params![proposed_conversation, account, remote, if m.group { "group" } else { "direct" }, subject, timestamp, if m.group { "active" } else { "unknown" }], |row| row.get(0))?;
    tx.execute("INSERT INTO messages(id,account_id,conversation_id,remote_id,direction,text,remote_at,sender_display,content_kind,sender_id) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?11) ON CONFLICT(account_id,remote_id) WHERE remote_id IS NOT NULL DO UPDATE SET text=CASE WHEN ?10 AND excluded.content_kind IS NULL AND messages.content_kind IS NOT NULL THEN messages.text ELSE excluded.text END,remote_at=excluded.remote_at,sender_display=excluded.sender_display,sender_id=COALESCE(messages.sender_id,excluded.sender_id),content_kind=CASE WHEN excluded.content_kind IS NOT NULL THEN excluded.content_kind WHEN ?10 THEN messages.content_kind ELSE NULL END", params![message, account, conversation, remote_message, if m.own { "outbound" } else { "inbound" }, m.text, timestamp, m.sender, m.kind, m.unsupported, participant])?;
    Ok(())
}

fn cached_groups(
    conn: &rusqlite::Connection,
    membership: bool,
    account: &str,
    thread: Option<&str>,
) -> Result<Vec<ZaloCachedGroup>> {
    let group_query = if membership {
        "SELECT remote_id,subject FROM conversations WHERE account_id=?1 AND kind='group' AND remote_id LIKE 'g:%' AND zalo_membership<>'removed' AND deleted_at IS NULL ORDER BY last_activity_at DESC,id LIMIT 500"
    } else {
        "SELECT remote_id,subject FROM conversations WHERE account_id=?1 AND kind='group' AND remote_id LIKE 'g:%' AND deleted_at IS NULL ORDER BY last_activity_at DESC,id LIMIT 500"
    };
    let mut query = conn.prepare(group_query)?;
    let groups = if thread.is_some() {
        Vec::new()
    } else {
        query
            .query_map([&account], |r| {
                let remote: String = r.get(0)?;
                Ok(ZaloCachedGroup {
                    id: remote.strip_prefix("g:").unwrap_or("").to_owned(),
                    name: r.get(1)?,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    Ok(groups)
}

fn child_filter(columns: &[(i64, String, Option<String>)], table: &str, condition: &str) -> String {
    let from = columns
        .iter()
        .map(|(_, from, _)| format!("\"{from}\""))
        .collect::<Vec<_>>()
        .join(",");
    let target = columns
        .iter()
        .map(|(_, _, to)| format!("\"{}\"", to.clone().unwrap_or_else(|| "rowid".into())))
        .collect::<Vec<_>>()
        .join(",");
    let sub = format!("SELECT {target} FROM \"{table}\" WHERE {condition}");
    format!("({from}) IN ({sub})")
}

fn delete_referencing_rows(
    tx: &rusqlite::Transaction<'_>,
    table: &str,
    child: &str,
    condition: &str,
    value: &str,
    path: &mut Vec<String>,
) -> Result<()> {
    let mut keys: Vec<(i64, String, Option<String>)> = Vec::new();
    {
        let mut query = tx.prepare(&format!(
            "SELECT id, \"from\", \"to\" FROM pragma_foreign_key_list('{}') WHERE \"table\" = ?1 ORDER BY id, seq",
            child.replace('\'', "''")
        ))?;
        let rows = query.query_map([table], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        })?;
        for row in rows {
            keys.push(row?);
        }
    }
    let mut index = 0;
    while index < keys.len() {
        let group = keys[index].0;
        let mut end = index;
        while end < keys.len() && keys[end].0 == group {
            end += 1;
        }
        let columns = &keys[index..end];
        index = end;
        let child_condition = child_filter(columns, table, condition);
        delete_rows(tx, &child, &child_condition, value, path)?;
    }
    Ok(())
}

/// Deletes the rows of `table` matching `condition` (one bound text parameter) after deleting every row that references them.
fn delete_rows(
    tx: &rusqlite::Transaction<'_>,
    table: &str,
    condition: &str,
    value: &str,
    path: &mut Vec<String>,
) -> Result<()> {
    if path.len() > 8 {
        return Err(StoreError::InvalidInput("foreign key depth"));
    }
    path.push(table.to_owned());
    let tables = {
        let mut query = tx.prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
        )?;
        let rows = query
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        rows
    };
    for child in tables {
        if child == table || path.contains(&child) {
            continue;
        }
        delete_referencing_rows(tx, table, &child, condition, value, path)?;
    }
    tx.execute(
        &format!("DELETE FROM \"{table}\" WHERE {condition}"),
        [value],
    )?;
    path.pop();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn message(id: &str, text: &str) -> ZaloCachedMessage {
        ZaloCachedMessage {
            thread_id: "123".into(),
            group: true,
            id: id.into(),
            sender: "An".into(),
            sender_id: None,
            unsupported: false,
            text: text.into(),
            timestamp: "1700000000".into(),
            own: false,
            kind: None,
        }
    }
    #[test]
    fn phone_sync_only_inserts_missing_rows_for_the_requested_account() {
        let store = Store::open_in_memory().unwrap();
        let direct = |text| ZaloCachedMessage {
            group: false,
            ..message("1", text)
        };
        assert_eq!(
            store
                .import_zalo_history("101", &[direct("original")])
                .unwrap(),
            1
        );
        assert_eq!(
            store
                .import_zalo_history("101", &[direct("duplicate")])
                .unwrap(),
            0
        );
        assert_eq!(
            store
                .import_zalo_history("202", &[direct("other")])
                .unwrap(),
            1
        );
        assert_eq!(
            store.zalo_cache(Some("101")).unwrap().unwrap().messages[0].text,
            "original"
        );
        assert_eq!(
            store.zalo_cache(Some("202")).unwrap().unwrap().messages[0].text,
            "other"
        );
    }
    #[test]
    fn deleting_an_account_removes_only_its_rows() {
        let store = Store::open_in_memory().unwrap();
        store
            .upsert_zalo_cache(
                "101",
                Some("A"),
                &[ZaloCachedGroup {
                    id: "123".into(),
                    name: Some("G".into()),
                }],
                &[message("1", "A")],
                false,
            )
            .unwrap();
        store
            .upsert_zalo_cache("202", Some("B"), &[], &[message("1", "B")], false)
            .unwrap();
        store.delete_zalo_account("101").unwrap();
        assert!(store.zalo_cache(Some("101")).unwrap().is_none());
        assert_eq!(
            store.zalo_cache(Some("202")).unwrap().unwrap().messages[0].text,
            "B"
        );
        assert_eq!(store.zalo_account_ids().unwrap(), vec!["202".to_string()]);
        store.delete_zalo_account("999").unwrap();
        assert!(store.delete_zalo_account("abc").is_err());
    }
    #[test]
    fn account_scopes_and_upserts_are_isolated() {
        let store = Store::open_in_memory().unwrap();
        store
            .upsert_zalo_cache(
                "101",
                Some("Account A"),
                &[ZaloCachedGroup {
                    id: "123".into(),
                    name: Some("Group A".into()),
                }],
                &[message("1", "A")],
                false,
            )
            .unwrap();
        store
            .upsert_zalo_cache("101", None, &[], &[message("1", "A updated")], false)
            .unwrap();
        store
            .upsert_zalo_cache(
                "202",
                Some("Account B"),
                &[ZaloCachedGroup {
                    id: "123".into(),
                    name: Some("Group B".into()),
                }],
                &[message("1", "B")],
                false,
            )
            .unwrap();
        let names = store.zalo_account_names().unwrap();
        assert_eq!(
            names,
            vec![
                ("101".into(), Some("Account A".into())),
                ("202".into(), Some("Account B".into()))
            ]
        );
        let a = store.zalo_cache(Some("101")).unwrap().unwrap();
        let b = store.zalo_cache(Some("202")).unwrap().unwrap();
        assert_eq!(a.messages.len(), 1);
        assert_eq!(a.messages[0].text, "A updated");
        assert_eq!(a.groups[0].name.as_deref(), Some("Group A"));
        assert_eq!(b.messages.len(), 1);
        assert_eq!(b.messages[0].text, "B");
        assert_eq!(b.groups[0].name.as_deref(), Some("Group B"));
        assert_eq!(a.messages[0].timestamp, "1700000000000");
        assert!(store.zalo_cache(Some("303")).unwrap().is_none());
    }
    #[test]
    fn scoped_load_returns_one_thread_newest_first_and_limited() {
        let store = Store::open_in_memory().unwrap();
        let mut other = message("9", "other");
        other.thread_id = "456".into();
        store
            .upsert_zalo_cache(
                "101",
                None,
                &[],
                &[message("1", "a"), message("2", "b"), other],
                false,
            )
            .unwrap();
        let scoped = store
            .zalo_cache_scoped(Some("101"), Some("g:123"), Some(1))
            .unwrap()
            .unwrap();
        assert!(scoped.groups.is_empty());
        assert_eq!(scoped.messages.len(), 1);
        assert_eq!(scoped.messages[0].thread_id, "123");
        assert_eq!(
            store
                .zalo_cache_scoped(Some("101"), Some("g:123"), None)
                .unwrap()
                .unwrap()
                .messages
                .len(),
            2
        );
        assert!(store
            .zalo_cache_scoped(Some("101"), Some("x:1"), None)
            .is_err());
        assert!(store
            .zalo_cache_scoped(Some("101"), Some("g:../1"), None)
            .is_err());
    }
    #[test]
    fn group_senders_survive_cache_and_keep_account_scope() {
        let store = Store::open_in_memory().unwrap();
        for (owner, peer) in [("101", "301"), ("102", "302")] {
            let mut m = message("1", "hello");
            m.sender_id = Some(peer.into());
            store
                .upsert_zalo_cache(owner, None, &[], &[m], false)
                .unwrap();
            store
                .upsert_zalo_cache(owner, None, &[], &[message("1", "hello")], false)
                .unwrap();
        }
        for (owner, peer) in [("101", "301"), ("102", "302")] {
            let snapshot = store.zalo_cache(Some(owner)).unwrap().unwrap();
            assert!(store.zalo_has_group_sender(owner, peer).unwrap());
            assert!(!store.zalo_has_direct_thread(owner, peer).unwrap());
            assert!(!store.zalo_has_group_sender("999", peer).unwrap());
            assert_eq!(snapshot.messages[0].sender_id.as_deref(), Some(peer));
        }
    }
    #[test]
    fn direct_thread_verification_is_scoped_to_owner() {
        let store = Store::open_in_memory().unwrap();
        let mut direct = message("1", "hello");
        direct.group = false;
        direct.thread_id = "123".into();
        store
            .upsert_zalo_cache("101", None, &[], &[direct], false)
            .unwrap();
        store
            .upsert_zalo_cache("202", None, &[], &[], false)
            .unwrap();
        assert!(store.zalo_has_direct_thread("101", "123").unwrap());
        assert!(!store.zalo_has_direct_thread("202", "123").unwrap());
        assert!(store.zalo_has_direct_thread("101", "101").is_err());
    }
    #[test]
    fn placeholder_does_not_overwrite_acknowledged_attachment() {
        let store = Store::open_in_memory().unwrap();
        let mut attachment = message("51", "document.pdf");
        attachment.kind = Some("file".into());
        attachment.own = true;
        store
            .upsert_zalo_cache("101", None, &[], &[attachment.clone()], false)
            .unwrap();
        let mut placeholder = attachment.clone();
        placeholder.kind = None;
        placeholder.unsupported = true;
        placeholder.text = "[Tệp Zalo chưa được hỗ trợ]".into();
        store
            .upsert_zalo_cache("101", None, &[], &[placeholder], false)
            .unwrap();
        let saved = store
            .zalo_cache(Some("101"))
            .unwrap()
            .unwrap()
            .messages
            .remove(0);
        assert_eq!(saved.text, "document.pdf");
        assert_eq!(saved.kind.as_deref(), Some("file"));
        let mut real = attachment;
        real.kind = None;
        real.text = "actual text".into();
        store
            .upsert_zalo_cache("101", None, &[], &[real], false)
            .unwrap();
        let saved = store
            .zalo_cache(Some("101"))
            .unwrap()
            .unwrap()
            .messages
            .remove(0);
        assert_eq!(saved.text, "actual text");
        assert_eq!(saved.kind, None);
    }
    #[test]
    fn invalid_batch_does_not_create_account_or_partial_data() {
        let store = Store::open_in_memory().unwrap();
        let mut invalid = message("1", "text");
        invalid.thread_id = "../other".into();
        assert!(store
            .upsert_zalo_cache("101", None, &[], &[invalid], false)
            .is_err());
        assert!(store.zalo_cache(Some("101")).unwrap().is_none());
    }
    #[test]
    fn complete_group_sync_hides_absent_groups_without_deleting_their_messages() {
        let store = Store::open_in_memory().unwrap();
        let a = ZaloCachedGroup {
            id: "123".into(),
            name: Some("A".into()),
        };
        let b = ZaloCachedGroup {
            id: "456".into(),
            name: Some("B".into()),
        };
        let mut b_message = message("2", "retained");
        b_message.thread_id = "456".into();
        store
            .upsert_zalo_cache("101", None, &[a.clone(), b.clone()], &[b_message], true)
            .unwrap();
        store
            .upsert_zalo_cache("101", None, &[a.clone()], &[], false)
            .unwrap();
        assert_eq!(
            store.zalo_cache(Some("101")).unwrap().unwrap().groups.len(),
            2,
            "partial sync retains unknown groups"
        );
        store
            .upsert_zalo_cache("101", None, &[a], &[], true)
            .unwrap();
        let snapshot = store.zalo_cache(Some("101")).unwrap().unwrap();
        assert_eq!(snapshot.groups.len(), 1);
        assert!(snapshot.messages.is_empty());
        store
            .upsert_zalo_cache("101", None, &[b], &[], false)
            .unwrap();
        assert_eq!(
            store.zalo_cache(Some("101")).unwrap().unwrap().messages[0].text,
            "retained"
        );
    }
    #[test]
    fn profile_fields_remain_scoped_to_provider_account() {
        let store = Store::open_in_memory().unwrap();
        store
            .upsert_zalo_cache("101", None, &[], &[], false)
            .unwrap();
        store
            .upsert_zalo_cache("202", None, &[], &[], false)
            .unwrap();
        store
            .upsert_zalo_profile(
                "101",
                Some("Account A"),
                Some("Zalo A"),
                Some(Some("Hello A")),
            )
            .unwrap();
        store
            .upsert_zalo_profile("202", Some("Account B"), None, Some(Some("Hello B")))
            .unwrap();
        assert!(store
            .upsert_zalo_profile("303", Some("Unknown"), None, None)
            .is_err());
        let names = store.zalo_account_names().unwrap();
        assert_eq!(
            names,
            vec![
                ("101".into(), Some("Account A".into())),
                ("202".into(), Some("Account B".into()))
            ]
        );
        let a = store.zalo_cache(Some("101")).unwrap().unwrap();
        let b = store.zalo_cache(Some("202")).unwrap().unwrap();
        assert_eq!(a.account_name.as_deref(), Some("Account A"));
        assert_eq!(a.status_text.as_deref(), Some("Hello A"));
        assert_eq!(b.account_name.as_deref(), Some("Account B"));
        assert_eq!(b.status_text.as_deref(), Some("Hello B"));
    }
}
