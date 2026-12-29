//! Personal Discord accounts (several at once), read from the Discord web app the user signed in to in their own the Lumina browser.
//! Source of truth is Discord: names, direct-message lists and message text are what that page shows on screen; Lumina only mirrors them in memory.
//! Every account is a slot: its own browser profile folder (`personal-browser/discord/<slot>`), process and snapshot. browser is visible for the login and headless afterwards.
//! No cookie, token or network request of the page is read; the page script only reports visible text to the runner (`web_profile`), which checks a per-process nonce.
//! Limits: direct and group messages only (no servers), text only, newest messages loaded by the page.
use lumina_accounts::slot_registry::Registry;
use lumina_accounts::slot_registry::Slot;
use lumina_tools::web_profile;
use lumina_tools::web_profile::Launch;
use lumina_tools::web_profile::Mode;
use serde_json::{json, Value};
use std::{
    sync::{atomic::Ordering, Arc},
    time::Duration,
};

const CHANNEL: &str = "discord";
// hcaptcha.com: the "Are you human?" check on the login page loads in a frame from that host.
const PERSONAL_HOSTS: &[&str] = &["discord.com", "hcaptcha.com"];
const EVENT: &str = "discord-personal";
const SLOTS_FILE: &str = "discord-personal-slots.json";
const MAX_THREADS: usize = 40;
const MAX_MESSAGES: usize = 50;
const MAX_GUILDS: usize = 100;
const MAX_CHANNELS: usize = 400;
const MAX_TEXT_CHARS: usize = 2000;
const DISCORD_EPOCH_MS: u64 = 1_420_070_400_000;
const DUPLICATE_ACCOUNT: &str =
    "Tài khoản Discord này đã được kết nối ở một tài khoản Discord cá nhân khác trong Lumina.";
const SIGNED_OUT: &str =
    "Phiên Discord của tài khoản này chưa đăng nhập hoặc đã hết hạn. Hãy bấm Đăng nhập cá nhân.";

// ---------- pure helpers ----------

/// Discord ids ("snowflakes") are decimal numbers; anything else never reaches a script or a result.
fn valid_snowflake(id: &str) -> bool {
    (5..=25).contains(&id.len()) && id.bytes().all(|byte| byte.is_ascii_digit())
}

fn clean(value: &str, max: usize, keep_newlines: bool) -> String {
    value
        .chars()
        .filter(|ch| !ch.is_control() || (keep_newlines && (*ch == '\n' || *ch == '\t')))
        .take(max)
        .collect()
}

/// Milliseconds since epoch encoded in a snowflake; 0 when it does not fit.
fn snowflake_ms(id: &str) -> i64 {
    id.parse::<u64>()
        .ok()
        .map(|number| ((number >> 22) + DISCORD_EPOCH_MS) as i64)
        .unwrap_or(0)
}

static SLOTS: Registry = Registry::new(SLOTS_FILE, 8, "Discord");
// Page reports arrive on different reader threads. Serialize identity claims so two
// slots cannot both pass account_owner() before either stores its first snapshot.
static ACCOUNT_CLAIM: std::sync::Mutex<()> = std::sync::Mutex::new(());
/// Woken whenever any page reports a snapshot; senders wait on it to confirm what the page shows.
static CHAT_CHANGED: tokio::sync::Notify = tokio::sync::Notify::const_new();

use lumina_accounts::account_slot::lowercase_hex_id as valid_slot;
fn signed_in(snapshot: &Value) -> bool {
    snapshot["signedIn"] == true
}
fn has_account_identity(snapshot: &Value) -> bool {
    signed_in(snapshot) && snapshot["accountId"].as_str().is_some_and(valid_snowflake)
}

/// Another slot that already holds this Discord user.
fn account_owner(slot: &str, account: &str) -> Option<String> {
    SLOTS
        .accounts()
        .into_iter()
        .find(|(other, id)| other != slot && id == account)
        .map(|(other, _)| other)
}

// ---------- page script ----------

const SCRIPT: &str = r##"(() => {
  if (window.top !== window || location.hostname !== 'discord.com') return;
  const NONCE = '__NONCE__';
  let last = '',
    busy = false,
    again = false;
  const clip = (text, max) =>
    String(text || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  const firstLine = (el) =>
    (el ? el.innerText : '')
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean) || '';
  // A group direct message lists "N Members" under its name (and often has its own icon); a one-to-one chat shows a status or nothing.
  const MEMBERS = /^(\d{1,3})\s+(?:members?|thành viên)$/i;
  const groupOf = (link) => {
    for (const line of link.innerText.split('\n')) {
      const match = MEMBERS.exec(line.trim());
      if (match) return { group: true, members: Number(match[1]) };
    }
    return { group: !!link.querySelector('img[src*="/channel-icons/"]'), members: 0 };
  };
  // Server channels live at /channels/<server>/<channel>; the server list on the left names every server.
  const GUILD_PATH = /^\/channels\/(\d{5,25})(?:\/(\d{5,25}))?\/?$/;
  // Labels carry a status prefix ("unread, ") and a mention count suffix; only the name is wanted.
  const plain = (text) =>
    clip(text, 120)
      .replace(/^(?:tin nhắn chưa đọc|chưa đọc|unread(?: messages)?)\s*,\s*/i, '')
      .replace(/\s*,\s*\d+\s*(?:lời nhắc|mentions?).*$/i, '')
      .replace(/\s*\((?:kênh|text|voice|forum|announcement|stage|thread|chủ đề|diễn đàn)[^)]*\).*$/i, '')
      .replace(/\s*\([^)]*\)\s*$/, '');
  const guildNav = () =>
    Promise.all(
      [...document.querySelectorAll('[data-list-item-id^="guildsnav___"]')].map(async (el) => {
        const named = el.closest('[data-dnd-name]') || el.querySelector('[data-dnd-name]');
        const icon = el.querySelector('img[src*="/icons/"]');
        return {
          id: el.getAttribute('data-list-item-id').slice('guildsnav___'.length),
          name: plain((named && named.getAttribute('data-dnd-name')) || el.getAttribute('aria-label') || firstLine(el)).slice(0, 80),
          icon: icon ? await picture(icon.currentSrc || icon.getAttribute('src'), 128, 0.85) : '',
        };
      }),
    ).then((list) => list.filter((guild) => /^\d{5,25}$/.test(guild.id) && guild.name).slice(0, 100));
  // Channels come in page order under their category header; threads and forum posts (listed under their parent channel) are indented one step further.
  // Rows are found by their link, wherever the page puts it, so a thread entry counts even when its wrapper carries no list id.
  const channelsOf = (guildId, why) => {
    const out = [],
      seen = new Set(),
      tally = (key) => {
        if (why) why[key] = (why[key] || 0) + 1;
      };
    let section = '',
      base = Infinity;
    const list = document.querySelector('[data-list-id="channels"]') || document;
    const rows = [...list.querySelectorAll('[data-list-item-id^="channels___"], a[href^="/channels/"]')].filter(
      (row) => !row.closest('[id^="chat-messages-"], [class*="messagesWrapper"], [role="dialog"]'),
    );
    const linkOf = (row) => (row.tagName === 'A' ? row : row.querySelector('a[href^="/channels/"]'));
    for (const row of rows) {
      const link = linkOf(row);
      if (link) base = Math.min(base, link.getBoundingClientRect().left);
    }
    for (const row of rows) {
      const link = linkOf(row);
      if (!link) {
        if (row.hasAttribute('aria-expanded')) section = plain(row.getAttribute('aria-label') || firstLine(row)).slice(0, 80);
        continue;
      }
      const channel = rowChannel(row, link, guildId, seen, tally);
      if (!channel) continue;
      const { id, name, label } = channel;
      seen.add(id);
      tally(out.length >= 400 ? 'overLimit' : 'accepted');
      // A server channel shows a red number badge only for messages that tag the user.
      const badge = link.querySelector('[class*="numberBadge"]') || row.querySelector('[class*="numberBadge"]');
      out.push({
        id,
        name,
        category: section,
        depth: Number(link.getBoundingClientRect().left > base + 8),
        mentions: badgeCount(badge),
        thread: /\([^)]*(?:thread|luồng|chuỗi)[^)]*\)\s*$/i.test(label),
      });
    }
    return out.slice(0, 400);
  };
  // Temporary diagnostics: a structure-only snapshot of the channel list (no message text, no full ids), sent as its own report at most once a minute.
  const diagShape = (why) => {
    const list = document.querySelector('[data-list-id="channels"]');
    if (!list) return { listFound: false, why };
    const idOf = (text) => String(text || '').replace(/\d{8,}/g, (digits) => '#' + digits.slice(-4));
    const cut = (text, max) =>
      String(text || '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max);
    const picked = [...list.querySelectorAll('[data-list-item-id], a[href^="/channels/"]')]
      .filter((el) => el.tagName !== 'A' || !el.closest('[data-list-item-id]'))
      .slice(0, 80);
    const base = listBaseline(picked);
    const rows = picked.map((el) => {
      const link = el.tagName === 'A' ? el : el.querySelector('a[href^="/channels/"]');
      const href = link ? (link.getAttribute('href') || '').split('/').filter(Boolean) : [];
      const icon = el.querySelector('svg[aria-label], svg[role="img"]');
      return {
        t: el.tagName,
        r: el.getAttribute('role') || '',
        i: cut(idOf(el.getAttribute('data-list-item-id')), 60),
        l: cut(el.getAttribute('aria-label'), 40),
        a: !!link,
        h: link
          ? href.length +
            ':' +
            href
              .slice(1)
              .map((part) => part.length)
              .join(',')
          : '',
        d: Math.round((link || el).getBoundingClientRect().left - base),
        k: el.children.length,
        c: cut(el.getAttribute('class'), 60),
        ex: el.hasAttribute('aria-expanded'),
        lv: el.hasAttribute('aria-level'),
        dn: el.hasAttribute('data-dnd-name'),
        ic: icon ? cut(icon.getAttribute('aria-label') || icon.getAttribute('role'), 30) : '',
      };
    });
    // The report is capped (about 8000 characters on the Rust side): drop trailing rows until it fits.
    const body = { listFound: true, total: list.querySelectorAll('[data-list-item-id], a[href^="/channels/"]').length, why, rows };
    while (rows.length && JSON.stringify(body).length > 7600) rows.pop();
    return body;
  };
  let lastDiag = 0;
  const dmId = (link) => {
    const match = /^\/channels\/@me\/(\d{5,25})$/.exec(link.getAttribute('href') || '');
    return match ? match[1] : '';
  };
  // Avatars carry the user id in their address; the page never shows the id as text.
  const avatarOwner = (root) => {
    for (const img of root ? root.querySelectorAll('img[src*="/avatars/"]') : []) {
      if (img.closest('[class*="repliedMessage"]')) continue;
      const match = /\/avatars\/(\d{5,25})\//.exec(img.getAttribute('src') || '');
      if (match) return match[1];
    }
    return '';
  };
  // Photos and avatars are fetched by the page itself (same session) and shrunk to small JPEG data URLs; no address leaves the page.
  const MEDIA_HOST = /^(?:cdn\.discordapp\.com|media\.discordapp\.net)$/;
  const pictures = new Map();
  // `clear` keeps the transparent background (a custom emoji, as a PNG); otherwise the picture is a JPEG on white.
  const picture = async (src, side, quality, clear = false) => {
    const url = originalMedia(src, side);
    if (!url) return '';
    const key = side + '|' + clear + '|' + url.href;
    if (pictures.has(key)) return pictures.get(key);
    let data = '';
    try {
      const response = await fetch(url.href, { credentials: 'omit' });
      const bitmap = await createImageBitmap(await response.blob());
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      if (!clear) {
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      data = clear ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', quality);
      bitmap.close();
    } catch (failure) {
      data = '';
    }
    if (pictures.size > 300) pictures.delete(pictures.keys().next().value);
    pictures.set(key, data);
    return data;
  };
  const avatarOf = (root) => {
    const img = root && root.querySelector('img[src*="/avatars/"], img[src*="/channel-icons/"]');
    return img ? picture(img.currentSrc || img.getAttribute('src'), 128, 0.85) : Promise.resolve('');
  };
  const attachmentsOf = (item, budget, tasks) => {
    const out = [],
      seen = new Set();
    for (const img of item.querySelectorAll('img[src*="/attachments/"]')) {
      const src = img.currentSrc || img.getAttribute('src');
      if (!seen.has(src) && out.length < 20) {
        seen.add(src);
        const entry = { kind: 'image', name: '', image: '' };
        out.push(entry);
        if (budget.left-- > 0)
          tasks.push(
            picture(src, 1280, 0.82).then((data) => {
              entry.image = data;
            }),
          );
      }
    }
    for (const link of item.querySelectorAll('a[href*="/attachments/"]')) {
      const href = link.getAttribute('href') || '';
      // A photo's own link is not a second, file-like attachment.
      if (/\.(?:png|jpe?g|gif|webp|avif|bmp)(?:\?|$)/i.test(href) || link.querySelector('img') || out.length >= 20) continue;
      let name = clip(link.innerText, 100);
      if (!name) {
        try {
          name = decodeURIComponent(new URL(href, location.href).pathname.split('/').pop() || '');
        } catch (failure) {
          name = '';
        }
      }
      out.push({ kind: 'file', name: clip(name, 100) });
    }
    return out;
  };
  // Message text with what innerText drops: emoji pictures (their alt text) and list bullets; the "(edited)" marker is left out.
  const textOf = (root) => {
    let out = '';
    const inside = (node) => {
      for (const child of node.childNodes) walk(child);
    };
    const wrap = (node, mark) => {
      out += mark;
      inside(node);
      out += mark;
    };
    const heading = (node) => {
      if (out && !out.endsWith('\n')) out += '\n';
      out += '# ';
      inside(node);
      out += '\n';
    };
    const blockText = (node) => {
      const block = /^(P|DIV|LI|UL|OL|BLOCKQUOTE)$/.test(node.tagName);
      if (block && out && !out.endsWith('\n')) out += '\n';
      if (node.tagName === 'LI') out += '• ';
      inside(node);
      if (block && !out.endsWith('\n')) out += '\n';
    };
    const render = {
      IMG: (node) => {
        out += node.getAttribute('alt') || '';
      },
      BR: () => {
        out += '\n';
      },
      PRE: (node) => {
        const block = node.querySelector('code');
        const language = block
          ? [...block.classList]
              .reverse()
              .find((name) => /^[a-z0-9+#-]{1,15}$/i.test(name) && !/^(?:hljs|scrollbar|language)/i.test(name)) || ''
          : '';
        out += '\n```' + language + '\n' + node.innerText.replace(/\n+$/, '') + '\n```\n';
      },
      CODE: (node) => {
        out += '`' + node.innerText + '`';
      },
      STRONG: (node) => wrap(node, '**'),
      B: (node) => wrap(node, '**'),
      EM: (node) => wrap(node, '*'),
      I: (node) => wrap(node, '*'),
      S: (node) => wrap(node, '~~'),
      DEL: (node) => wrap(node, '~~'),
      H1: heading,
      H2: heading,
      H3: heading,
      A: (node) => {
        if (!/^https?:/.test(node.href || '')) return blockText(node);
        const label = node.innerText.trim();
        out += label && label !== node.href ? '[' + label + '](' + node.href + ')' : node.href;
      },
    };
    const walk = (node) => {
      if (node.nodeType === 3) {
        out += node.nodeValue;
        return;
      }
      if (node.nodeType !== 1 || node.matches('[class*="edited"], [class*="hiddenVisually"]')) return;
      const renderer = Object.hasOwn(render, node.tagName) ? render[node.tagName] : blockText;
      renderer(node);
    };
    walk(root);
    return out
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  };
  // The author line also holds the server tag and the APP badge; only the name itself is wanted.
  // A name's role colour, when it is a real colour (Discord's default text colour and near white/black ones are left to the app's own).
  const colorOf = (el) => {
    const match = el && /^rgb\((\d+), (\d+), (\d+)\)$/.exec(getComputedStyle(el).color);
    if (!match) return '';
    const [red, green, blue] = [match[1], match[2], match[3]].map(Number);
    const light = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
    return light > 0.12 && light < 0.72 && Math.max(red, green, blue) - Math.min(red, green, blue) > 40
      ? `rgb(${red}, ${green}, ${blue})`
      : '';
  };
  const senderName = (header) =>
    clip((header.querySelector('[class*="username"]') || header).innerText, 80)
      .replace(/,\s*(?:Tag Máy Chủ|Server Tag):.*$/i, '')
      .replace(/\s+APP$/, '');
  async function readChat(channel, selfId, selfName) {
    const messages = [],
      avatars = {},
      tasks = [],
      wanted = new Set();
    const budget = { left: 6 };
    let author = { name: '', id: '', bot: false, color: '' };
    for (const item of document.querySelectorAll('li[id^="chat-messages-"]')) {
      const parts = item.id.slice('chat-messages-'.length).split('-');
      const id = parts[parts.length - 1];
      if (!/^\d{5,25}$/.test(id) || (parts.length > 1 && parts[0] !== channel)) continue;
      // Only the first message of a run carries the author; the rest belong to the same person.
      const header = item.querySelector('[id^="message-username-"]');
      if (header) {
        author = authorOf(item, header, tasks, wanted, avatars);
      }
      const message = rowMessage(item, id, author, selfId, selfName, budget, tasks);
      if (message) messages.push(message);
    }
    // "Jason is typing…": the line under the message list while somebody writes.
    const typing = typingStatus();
    const members = memberRoster(tasks);
    // Every photo and avatar is fetched at the same time: one round trip, not one per picture.
    await Promise.all(tasks);
    return { messages: messages.slice(-50), avatars, typing, members };
  }
  async function scan() {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      const payload = /^\/(login|register)/.test(location.pathname) ? { signedIn: false } : await accountSnapshot();
      if (!payload) return;
      const json = JSON.stringify(payload);
      if (json === last) return;
      last = json;
      void window.__luminaBridge('snapshot', NONCE, json);
    } finally {
      busy = false;
      if (again) {
        again = false;
        setTimeout(scan, 50);
      }
    }
  }
  window.__luminaScan = scan;
  // Opens the channel's pinned-messages popout, copies what it lists, and closes it again; the result rides along with the next snapshot.
  window.__luminaPins = async (channel) => {
    window.__luminaPinned = null;
    const toolbar = document.querySelector('[class*="toolbar"]');
    const button =
      toolbar &&
      [...toolbar.querySelectorAll('[role="button"][aria-label]')].find((entry) => /pinned|ghim/i.test(entry.getAttribute('aria-label')));
    const items = [],
      tasks = [];
    if (button) {
      button.click();
      for (
        let attempt = 0;
        attempt < 16 && !document.querySelector('[class*="messagesPopout"], [role="dialog"] [id^="message-content-"]');
        attempt++
      )
        await new Promise((resolve) => setTimeout(resolve, 250));
      const popout = document.querySelector('[class*="messagesPopout"]') || document.querySelector('[role="dialog"]');
      await readPinnedItems(popout, items, tasks);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
      if (document.querySelector('[class*="messagesPopout"]')) button.click();
    }
    window.__luminaPinned = { channel, at: Date.now(), items };
    last = '';
    void scan();
  };
  let timer = 0,
    lastRun = 0;
  const soon = () => {
    if (timer) return;
    timer = setTimeout(
      () => {
        timer = 0;
        lastRun = Date.now();
        void scan();
      },
      Math.max(100, 500 - (Date.now() - lastRun)),
    );
  };
  new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  setInterval(scan, 5000);
  function rowChannel(row, link, guildId, seen, tally) {
    const match = /^\/channels\/(\d{5,25})\/(\d{5,25})$/.exec(link.getAttribute('href') || '');
    if (!match || match[1] !== guildId) {
      tally('badHref');
      return null;
    }
    if (seen.has(match[2])) {
      tally('duplicate');
      return null;
    }
    const label = link.getAttribute('aria-label') || row.getAttribute('aria-label') || '';
    // The kind sits in the trailing "(…)" of the label; matching the whole label would drop a thread or channel merely named "stage".
    const VOICE = /voice|stage|thoại|sân khấu/i,
      kind = /\(([^)]*)\)\s*$/.exec(label);
    if (kind ? VOICE.test(kind[1]) : VOICE.test(label)) {
      tally('voiceStage');
      return null;
    }
    const name = plain(label || firstLine(link)).slice(0, 80);
    if (!name) {
      tally('emptyName');
      return null;
    }
    return { id: match[2], name, label };
  }
  function badgeCount(badge) {
    return badge ? Math.min(parseInt(badge.innerText, 10) || 1, 999) : 0;
  }
  function listBaseline(picked) {
    const lefts = picked
      .map((el) => {
        const link = el.tagName === 'A' ? el : el.querySelector('a[href^="/channels/"]');
        return link ? link.getBoundingClientRect().left : null;
      })
      .filter((left) => left !== null);
    const base = lefts.length ? Math.min(...lefts) : 0;
    return base;
  }
  function originalMedia(src, side) {
    let url;
    try {
      url = new URL(src, location.href);
    } catch (failure) {
      return null;
    }
    if (url.protocol !== 'https:' || !MEDIA_HOST.test(url.hostname)) return null;
    // The page shows a shrunk copy (width/height in the address); ask for the original so a big photo stays sharp.
    for (const name of ['width', 'height', 'format', 'quality', 'animated']) url.searchParams.delete(name);
    // Avatars and icons come in the size the page shows them; ask Discord for a larger one so they stay sharp on a dense screen.
    if (/\/(?:avatars|icons|channel-icons|emojis)\//.test(url.pathname)) url.searchParams.set('size', side >= 128 ? '256' : '128');
    return url;
  }
  function reactionsOf(item, tasks) {
    // Reaction chips under the message: the emoji (a picture or a character) and how many people used it.
    const reactions = [];
    for (const chip of item.querySelectorAll('[class*="reactions"] [role="button"]')) {
      const count = parseInt((chip.querySelector('[class*="reactionCount"]') || {}).innerText || '', 10);
      const face = chip.querySelector('img[alt]');
      const emoji = clip(face ? face.getAttribute('alt') : (chip.querySelector('[class*="emoji"]') || {}).innerText, 40);
      const custom = face && /\/emojis\//.test(face.getAttribute('src') || '');
      if (count > 0 && emoji && reactions.length < 12) {
        const reaction = { emoji, count, image: '' };
        reactions.push(reaction);
        if (custom)
          tasks.push(
            picture(face.currentSrc || face.getAttribute('src'), 96, 0.9, true).then((data) => {
              reaction.image = data;
            }),
          );
      }
    }
    return reactions;
  }
  function embedsOf(item) {
    // Link previews: the card Discord builds under a message that holds a link.
    const embeds = [...item.querySelectorAll('[class*="embedWrapper"]')]
      .slice(0, 3)
      .map((box) => {
        const title = box.querySelector('[class*="embedTitle"]');
        const anchor = title && title.querySelector('a');
        const description = box.querySelector('[class*="embedDescription"]');
        const fields = [...box.querySelectorAll('[class*="embedField"]')]
          .slice(0, 8)
          .map((field) => ({
            name: clip((field.querySelector('[class*="embedFieldName"]') || {}).innerText, 80),
            value: textOf(field.querySelector('[class*="embedFieldValue"]') || field).slice(0, 300),
          }))
          .filter((field) => field.name || field.value);
        return {
          author: clip((box.querySelector('[class*="embedAuthorName"]') || {}).innerText, 80),
          title: clip(title && title.innerText, 160),
          description: description ? textOf(description).slice(0, 600) : '',
          url: anchor ? anchor.href : '',
          color: getComputedStyle(box).borderLeftColor,
          fields,
        };
      })
      .filter((embed) => embed.title || embed.description || embed.fields.length);
    return embeds;
  }
  function typingStatus() {
    let typing = '';
    for (const el of document.querySelectorAll('[class*="typing"]')) {
      const line = clip(el.innerText, 100);
      if (/(đang nhập|is typing|are typing|several people|nhiều người)/i.test(line)) {
        typing = line;
        break;
      }
    }
    return typing;
  }
  function memberRoster(tasks) {
    // The member list on the right of a server channel: group headers ("Trực tuyến — 2") and the names under them, in page order.
    const members = [];
    const roster = document.querySelector('[aria-label="Members"], [aria-label="Thành viên"], [class*="membersWrap"]');
    let group = '';
    for (const entry of roster ? roster.querySelectorAll('h3, [class*="membersGroup"], [role="listitem"], [class*="member_"]') : []) {
      if (entry.matches('h3, [class*="membersGroup"]')) {
        group = clip(entry.innerText, 60).replace(/\s*[—-]\s*\d+\s*$/, '');
        continue;
      }
      const named = entry.querySelector('[class*="username"], [class*="name_"]');
      const name = clip(firstLine(named || entry), 80);
      if (!name || members.length >= 200 || members.some((known) => known.name === name && known.group === group)) continue;
      const mask = entry.querySelector('[mask*="status-"]');
      const status = mask ? (/status-(online|idle|dnd|offline|streaming)/.exec(mask.getAttribute('mask') || '') || [])[1] || '' : '';
      const face = entry.querySelector('img[src*="/avatars/"]');
      const member = {
        name,
        group,
        color: colorOf(named || entry),
        status,
        badge: clip((entry.querySelector('[class*="botTag"]') || {}).innerText, 12),
        note: clip((entry.querySelector('[class*="activity"], [class*="subText"], [class*="customStatus"]') || {}).innerText, 80),
        avatar: '',
      };
      if (face && members.length < 60)
        tasks.push(
          picture(face.currentSrc || face.getAttribute('src'), 128, 0.85).then((data) => {
            member.avatar = data;
          }),
        );
      members.push(member);
    }
    return members;
  }
  function authorOf(item, header, tasks, wanted, avatars) {
    const author = {
      name: senderName(header),
      color: colorOf(header.querySelector('[class*="username"]') || header),
      id: avatarOwner(item),
      bot: !!header.parentElement.querySelector('[class*="botTag"]'),
    };
    const face = item.querySelector('img[src*="/avatars/"]');
    if (author.id && face && !wanted.has(author.id) && wanted.size < 40) {
      wanted.add(author.id);
      const owner = author.id;
      tasks.push(
        picture(face.currentSrc || face.getAttribute('src'), 128, 0.88).then((data) => {
          avatars[owner] = data;
        }),
      );
    }
    return author;
  }
  function mentionsOf(content) {
    if (!content) return [];
    return [
      ...new Set(
        [...content.querySelectorAll('[class*="mention"]')].map((el) => clip(el.innerText, 80)).filter((entry) => entry.startsWith('@')),
      ),
    ].slice(0, 10);
  }
  function rowMessage(item, id, author, selfId, selfName, budget, tasks) {
    const content = [...item.querySelectorAll('[id^="message-content-"]')].find((el) => !el.closest('[class*="repliedMessage"]'));
    // The edited marker carries a hidden tooltip with the edit time; it is not part of the message.
    const text = content
      ? textOf(content)
          .replace(/\s*\((?:đã chỉnh sửa|edited)\)[\s\S]*$/i, '')
          .trim()
          .slice(0, 4000)
      : '';
    const mentions = mentionsOf(content);
    const attachments = attachmentsOf(item, budget, tasks);
    if (!text && !attachments.length) return null;
    const mine = selfId && author.id ? author.id === selfId : !!selfName && author.name === selfName;
    const reactions = reactionsOf(item, tasks);
    // The line above a reply: who it answers and the start of that message.
    const replied = item.querySelector('[class*="repliedMessage"]');
    const reply = replied
      ? {
          sender: clip(((replied.querySelector('[class*="username"]') || {}).innerText || '').replace(/^@/, ''), 80),
          text: clip(
            ((replied.querySelector('[class*="repliedTextContent"]') || {}).innerText || '').replace(
              /\s*\((?:đã chỉnh sửa|edited)\)[\s\S]*$/i,
              '',
            ),
            160,
          ),
        }
      : null;
    const embeds = embedsOf(item);
    return {
      id,
      sender: author.name,
      senderId: author.id,
      text,
      self: mine,
      bot: author.bot,
      color: author.color,
      attachments,
      mentions,
      reactions,
      reply,
      embeds,
    };
  }
  async function privateThreads(links) {
    const seen = new Set(),
      rows = [];
    for (const link of links) {
      const id = dmId(link);
      if (seen.has(id)) continue;
      seen.add(id);
      rows.push({ id, link });
    }
    const threads = await Promise.all(
      rows.map(async ({ id, link }) => {
        const kind = groupOf(link);
        // A direct message with unread messages shows a number badge (or just a mark) on its row.
        const badge = link.querySelector('[class*="numberBadge"], [class*="unreadMentionsBadge"]');
        const unread = badge ? parseInt(badge.innerText, 10) || 1 : link.querySelector('[class*="unread"]') ? 1 : 0;
        return {
          id,
          name: clip(firstLine(link), 80),
          group: kind.group,
          members: kind.members,
          unread: Math.min(unread, 999),
          avatar: await avatarOf(link),
        };
      }),
    );
    return threads;
  }
  function openChannel(home, inGuild) {
    const open = home ? /^\/channels\/@me\/(\d{5,25})$/.exec(location.pathname) : inGuild && inGuild[2] ? [null, inGuild[2]] : null;
    return open;
  }
  function serverView(inGuild, guilds) {
    const why = {};
    const guild = inGuild
      ? { id: inGuild[1], name: (guilds.find((entry) => entry.id === inGuild[1]) || {}).name || '', channels: channelsOf(inGuild[1], why) }
      : null;
    if (inGuild && Date.now() - lastDiag >= 60000) {
      lastDiag = Date.now();
      try {
        void window.__luminaBridge('chdiag', NONCE, JSON.stringify(diagShape(why)));
      } catch (failure) {
        void window.__luminaBridge('chdiag', NONCE, JSON.stringify({ error: String(failure).slice(0, 200) }));
      }
    }
    return guild;
  }
  async function activeChat(open, selfId, selfName) {
    return open
      ? {
          id: open[1],
          ...(await readChat(open[1], selfId, selfName)),
          pins: window.__luminaPinned && window.__luminaPinned.channel === open[1] ? window.__luminaPinned : null,
        }
      : null;
  }
  async function accountSnapshot() {
    const panel = document.querySelector('section[class*="panels"]');
    const links = [...document.querySelectorAll('a[href^="/channels/@me/"]')].filter(dmId);
    const home = location.pathname.startsWith('/channels/@me');
    const inGuild = GUILD_PATH.exec(location.pathname);
    // The direct-message list only exists on the Home view and a server's channels on its own view; elsewhere (or while loading) report nothing.
    if ((!home && !inGuild) || (!panel && !(home && links.length))) return null;
    const tag = panel && (panel.querySelector('[class*="nameTag"]') || panel);
    const selfId = avatarOwner(panel),
      selfName = clip(firstLine(tag), 80);
    const threads = await privateThreads(links);
    const open = openChannel(home, inGuild);
    const guilds = await guildNav();
    const guild = serverView(inGuild, guilds);
    return {
      signedIn: true,
      view: home ? 'home' : 'guild',
      self: { id: selfId, name: selfName, avatar: await avatarOf(panel) },
      threads: home ? threads : [],
      guilds,
      guild,
      chat: await activeChat(open, selfId, selfName),
    };
  }
  function populatePinImages(pin, group, tasks) {
    const face = group && group.querySelector('img[src*="/avatars/"]');
    if (face)
      tasks.push(
        picture(face.currentSrc || face.getAttribute('src'), 128, 0.85).then((data) => {
          pin.avatar = data;
        }),
      );
    for (const photo of group ? [...group.querySelectorAll('img[src*="/attachments/"]')].slice(0, 3) : []) {
      const entry = { image: '' };
      pin.images.push(entry);
      tasks.push(
        picture(photo.currentSrc || photo.getAttribute('src'), 720, 0.75).then((data) => {
          entry.image = data;
        }),
      );
    }
  }
  function pinnedItem(content, items, tasks) {
    const id = content.id.slice('message-content-'.length);
    const group = content.closest('li') || content.parentElement;
    const header = group && group.querySelector('[id^="message-username-"]');
    if (!/^\d{5,25}$/.test(id) || items.length >= 50) return;
    const pin = {
      id,
      sender: header ? senderName(header) : '',
      text: textOf(content).slice(0, 1500),
      mentions: mentionsOf(content),
      avatar: '',
      images: [],
    };
    populatePinImages(pin, group, tasks);
    items.push(pin);
  }
  const loadedImages = (pin) => pin.images.map((entry) => entry.image).filter(Boolean);
  async function readPinnedItems(popout, items, tasks) {
    for (const content of popout ? popout.querySelectorAll('[id^="message-content-"]') : []) {
      pinnedItem(content, items, tasks);
    }
    await Promise.all(tasks);
    for (const pin of items) pin.images = loadedImages(pin);
  }
  soon();
})();"##;

// ---------- validation of what the page reports ----------

/// A CSS colour such as rgb(88, 101, 242); anything else is dropped.
fn css_color(color: &str) -> bool {
    color.len() <= 40
        && (color.starts_with("rgb(") || color.starts_with("rgba("))
        && color.chars().all(|character| {
            character.is_ascii_digit()
                || matches!(
                    character,
                    'r' | 'g' | 'b' | 'a' | '(' | ')' | ',' | ' ' | '.'
                )
        })
}

const IMAGE_MAX: usize = 1_500_000;
const AVATAR_MAX: usize = 60_000;

/// A small JPEG the page made from a picture it already shows; anything else is dropped.
fn clean_picture(value: Option<&Value>, max: usize) -> Value {
    let Some(text) = value.and_then(Value::as_str) else {
        return Value::Null;
    };
    let Some(body) = text
        .strip_prefix("data:image/jpeg;base64,")
        .or_else(|| text.strip_prefix("data:image/png;base64,"))
    else {
        return Value::Null;
    };
    if body.is_empty()
        || text.len() > max
        || !body
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/' | b'='))
    {
        return Value::Null;
    }
    json!(text)
}

fn parse_attachments(value: &Value) -> Vec<Value> {
    value.as_array().map(|list| list.iter().take(20).map(|item| {
        let kind = match item["kind"].as_str() { Some("image") => "image", Some("file") => "file", _ => "other" };
        let name = clean(item["name"].as_str().unwrap_or_default(), 100, false);
        let image = if kind == "image" { clean_picture(item.get("image"), IMAGE_MAX) } else { Value::Null };
        json!({ "kind": kind, "name": if name.is_empty() { Value::Null } else { json!(name) }, "image": image })
    }).collect()).unwrap_or_default()
}

fn message_reactions(message: &Value) -> Vec<Value> {
    message["reactions"]
        .as_array()
        .map(|list| {
            list.iter()
                .take(12)
                .filter_map(|entry| {
                    let emoji = clean(entry["emoji"].as_str().unwrap_or_default(), 40, false);
                    let count = entry["count"].as_u64().filter(|count| (1..=1_000_000).contains(count))?;
                    if emoji.is_empty() {
                        return None;
                    }
                    Some(json!({ "emoji": emoji, "count": count, "image": clean_picture(entry.get("image"), 60_000) }))
                })
                .collect()
        })
        .unwrap_or_default()
}

fn message_embeds(message: &Value) -> Vec<Value> {
    message["embeds"].as_array().map(|list| list.iter().take(3).filter_map(|entry| {
            let title = clean(entry["title"].as_str().unwrap_or_default(), 160, false);
            let description = clean(entry["description"].as_str().unwrap_or_default(), 600, true);
            let fields: Vec<Value> = entry["fields"].as_array().map(|rows| rows.iter().take(8).filter_map(|field| {
                let name = clean(field["name"].as_str().unwrap_or_default(), 80, false);
                let value = clean(field["value"].as_str().unwrap_or_default(), 300, true);
                if name.is_empty() && value.is_empty() { return None; }
                Some(json!({ "name": name, "value": value }))
            }).collect()).unwrap_or_default();
            if title.is_empty() && description.is_empty() && fields.is_empty() { return None; }
            let url = entry["url"].as_str().filter(|url| url.len() <= 500 && (url.starts_with("https://") || url.starts_with("http://")) && !url.chars().any(char::is_whitespace)).unwrap_or_default();
            // A CSS colour such as rgb(88, 101, 242); anything else is dropped.
            let color = entry["color"].as_str().filter(|color| color.len() <= 40 && (color.starts_with("rgb(") || color.starts_with("rgba(")) && color.chars().all(|character| character.is_ascii_digit() || matches!(character, 'r' | 'g' | 'b' | 'a' | '(' | ')' | ',' | ' ' | '.'))).unwrap_or_default();
            Some(json!({ "author": clean(entry["author"].as_str().unwrap_or_default(), 80, false), "title": title, "description": description, "url": url, "color": color, "fields": fields }))
        }).collect()).unwrap_or_default()
}

fn chat_pins(chat: &Value, id: &str) -> Value {
    chat["pins"].as_object().filter(|pins| pins.get("channel").and_then(Value::as_str) == Some(id)).map(|pins| json!({
        "at": pins.get("at").and_then(Value::as_u64).unwrap_or(0),
        "items": pins.get("items").and_then(Value::as_array).map(|list| list.iter().take(50).filter_map(|item| {
            let pin_id = item["id"].as_str().filter(|pin_id| valid_snowflake(pin_id))?;
            let text = clean(item["text"].as_str().unwrap_or_default(), 1500, true).trim().to_owned();
            if text.is_empty() { return None; }
            let mentions: Vec<String> = item["mentions"].as_array().map(|list| list.iter().take(10).filter_map(|entry| entry.as_str()).map(|entry| clean(entry, 80, false)).filter(|entry| entry.starts_with('@') && entry.len() > 1).collect()).unwrap_or_default();
            let images: Vec<Value> = item["images"].as_array().map(|list| list.iter().take(3).map(|entry| clean_picture(Some(entry), IMAGE_MAX)).filter(|entry| !entry.is_null()).collect()).unwrap_or_default();
            Some(json!({ "id": pin_id, "sender": clean(item["sender"].as_str().unwrap_or_default(), 80, false), "text": text, "mentions": mentions, "avatar": clean_picture(item.get("avatar"), AVATAR_MAX), "images": images, "createdTime": snowflake_ms(pin_id) }))
        }).collect::<Vec<_>>()).unwrap_or_default(),
    })).unwrap_or(Value::Null)
}

fn chat_members(chat: &Value) -> Vec<Value> {
    chat["members"].as_array().map(|list| list.iter().take(200).filter_map(|entry| {
        let name = clean(entry["name"].as_str().unwrap_or_default(), 80, false);
        if name.is_empty() { return None; }
        let status = entry["status"].as_str().filter(|status| matches!(*status, "online" | "idle" | "dnd" | "offline" | "streaming")).unwrap_or_default();
        Some(json!({ "name": name, "color": entry["color"].as_str().filter(|color| css_color(color)).unwrap_or_default(), "group": clean(entry["group"].as_str().unwrap_or_default(), 60, false), "status": status, "badge": clean(entry["badge"].as_str().unwrap_or_default(), 12, false), "note": clean(entry["note"].as_str().unwrap_or_default(), 80, false), "avatar": clean_picture(entry.get("avatar"), AVATAR_MAX) }))
    }).collect()).unwrap_or_default()
}

fn chat_messages(chat: &Value) -> Vec<Value> {
    let mut values: Vec<_> = chat["messages"].as_array().map(Vec::as_slice).unwrap_or_default().iter().rev().take(MAX_MESSAGES).filter_map(|message| {
        let message_id = message["id"].as_str().filter(|id| valid_snowflake(id))?;
        let text = clean(message["text"].as_str().unwrap_or_default(), 4000, true).trim().to_owned();
        let attachments = parse_attachments(&message["attachments"]);
        if text.is_empty() && attachments.is_empty() { return None; }
        let sender_id = message["senderId"].as_str().filter(|id| valid_snowflake(id)).unwrap_or_default();
        let mentions: Vec<String> = message["mentions"].as_array().map(|list| list.iter().take(10).filter_map(|entry| entry.as_str()).map(|entry| clean(entry, 80, false)).filter(|entry| entry.starts_with('@') && entry.len() > 1).collect()).unwrap_or_default();
        let reactions: Vec<Value> = message_reactions(message);
        let reply_text = clean(message["reply"]["text"].as_str().unwrap_or_default(), 160, false);
        let reply = if message["reply"].is_object() && !reply_text.is_empty() { json!({ "sender": clean(message["reply"]["sender"].as_str().unwrap_or_default(), 80, false), "text": reply_text }) } else { Value::Null };
        let embeds: Vec<Value> = message_embeds(message);
        Some(json!({ "id": message_id, "fromId": sender_id, "fromName": clean(message["sender"].as_str().unwrap_or_default(), 80, false), "self": message["self"] == true, "text": text, "createdTime": snowflake_ms(message_id), "attachments": attachments, "bot": message["bot"] == true, "senderColor": message["color"].as_str().filter(|color| css_color(color)).unwrap_or_default(), "mentions": mentions, "reactions": reactions, "reply": reply, "embeds": embeds }))
    }).collect();
    values.reverse();
    values
}

fn parse_chat(chat: &Value) -> Value {
    let Some(id) = chat["id"].as_str().filter(|id| valid_snowflake(id)) else {
        return Value::Null;
    };
    let messages: Vec<Value> = chat_messages(chat);
    // A sender's picture rides along once, on their first message of the list; the view reuses it for the rest.
    let avatars = chat["avatars"].as_object();
    let mut shown = std::collections::HashSet::new();
    let messages: Vec<Value> = messages
        .into_iter()
        .map(|mut message| {
            let sender = message["fromId"].as_str().unwrap_or_default().to_owned();
            if !sender.is_empty() && shown.insert(sender.clone()) {
                if let Some(picture) = avatars.and_then(|map| map.get(&sender)) {
                    let avatar = clean_picture(Some(picture), AVATAR_MAX);
                    if !avatar.is_null() {
                        message["avatar"] = avatar;
                    }
                }
            }
            message
        })
        .collect();
    let pins = chat_pins(chat, id);
    let members: Vec<Value> = chat_members(chat);
    json!({ "id": id, "messages": messages, "pins": pins, "typing": clean(chat["typing"].as_str().unwrap_or_default(), 100, false), "members": members })
}

/// Server channels in page order. An indented entry is a thread of the closest channel above it (`parentId`); a thread keeps no parent when none precedes it.
fn parse_channels(list: &Value) -> Vec<Value> {
    let mut parent: Option<String> = None;
    list.as_array().map(|list| list.iter().take(MAX_CHANNELS).filter_map(|item| {
        let channel = item["id"].as_str().filter(|id| valid_snowflake(id))?;
        let name = clean(item["name"].as_str().unwrap_or_default(), 80, false);
        if name.is_empty() { return None; }
        let nested = item["depth"].as_u64() == Some(1);
        let owner = if nested { parent.clone() } else { parent = Some(channel.to_owned()); None };
        let mut entry = json!({ "id": channel, "name": name, "category": clean(item["category"].as_str().unwrap_or_default(), 80, false), "depth": if nested { 1 } else { 0 }, "mentions": item["mentions"].as_u64().filter(|count| (1..=999).contains(count)) });
        if nested || item["thread"] == true { entry["thread"] = json!(true); }
        if let Some(owner) = owner { entry["parentId"] = json!(owner); }
        Some(entry)
    }).collect()).unwrap_or_default()
}

/// Validates the payload coming from the page; anything malformed is dropped.
fn parse_snapshot(raw: &str) -> Option<Value> {
    let Ok(Value::Object(root)) = serde_json::from_str::<Value>(raw) else {
        return None;
    };
    if root.get("signedIn") != Some(&Value::Bool(true)) {
        return Some(
            json!({ "signedIn": false, "accountId": "", "name": "", "threads": [], "chat": Value::Null }),
        );
    }
    let threads: Vec<Value> = root.get("threads")?.as_array()?.iter().take(MAX_THREADS).filter_map(|item| {
        let id = item["id"].as_str().filter(|id| valid_snowflake(id))?;
        let name = clean(item["name"].as_str().unwrap_or_default(), 80, false);
        if name.is_empty() { return None; }
        Some(json!({ "id": id, "name": name, "group": item["group"] == true, "members": item["members"].as_u64().filter(|count| (2..=1000).contains(count)), "unread": item["unread"].as_u64().filter(|count| (1..=999).contains(count)), "avatar": clean_picture(item.get("avatar"), AVATAR_MAX) }))
    }).collect();
    let guilds: Vec<Value> = root
        .get("guilds")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter().take(MAX_GUILDS).filter_map(|item| {
        let id = item["id"].as_str().filter(|id| valid_snowflake(id))?;
        let name = clean(item["name"].as_str().unwrap_or_default(), 80, false);
        if name.is_empty() { return None; }
        Some(json!({ "id": id, "name": name, "icon": clean_picture(item.get("icon"), AVATAR_MAX) }))
    }).collect()
        })
        .unwrap_or_default();
    let guild = root.get("guild").filter(|guild| guild.is_object()).and_then(|guild| {
        let id = guild["id"].as_str().filter(|id| valid_snowflake(id))?;
        let channels = parse_channels(&guild["channels"]);
        Some(json!({ "id": id, "name": clean(guild["name"].as_str().unwrap_or_default(), 80, false), "channels": channels }))
    });
    let me = &root["self"];
    Some(json!({
        "signedIn": true,
        "view": if root["view"] == "guild" { "guild" } else { "home" },
        "guilds": guilds,
        "guild": guild.unwrap_or(Value::Null),
        "accountId": me["id"].as_str().filter(|id| valid_snowflake(id)).unwrap_or_default(),
        "name": clean(me["name"].as_str().unwrap_or_default(), 80, false),
        "avatar": clean_picture(me.get("avatar"), AVATAR_MAX),
        "threads": threads,
        "chat": root.get("chat").map_or(Value::Null, parse_chat),
    }))
}

// ---------- browser ----------

/// Browser of one account, opened visible for the login and kept headless afterwards.
fn launch_chrome(slot: &str, mode: Mode) -> Result<(), String> {
    let launch = Launch {
        channel: CHANNEL,
        slot,
        url: lumina_config::urls().discord_inbox.as_str(),
        hosts: PERSONAL_HOSTS,
        script: SCRIPT,
        mode,
    };
    web_profile::ensure(&launch, chrome_handler(slot))?;
    // The account may have been removed while browser was starting.
    if SLOTS.get(slot).is_none() {
        web_profile::stop(CHANNEL, slot);
        return Err("Tài khoản Discord không còn trong danh sách.".into());
    }
    Ok(())
}

fn chrome_handler(slot: &str) -> web_profile::Handler {
    let slot = slot.to_owned();
    Arc::new(move |event| match event {
        web_profile::Event::Data { kind, data } => match kind.as_str() {
            "snapshot" => apply_snapshot(&slot, &data),
            "chdiag" => write_channels_diag(&data),
            _ => {}
        },
        web_profile::Event::Closed { lived } => resume_in_background(&slot, lived),
    })
}

/// Temporary diagnostics: structure of the server channel list as the page shows it, kept next to the app data so it can be inspected.
fn write_channels_diag(raw: &str) {
    if raw.len() > 8_000 || serde_json::from_str::<Value>(raw).is_err() {
        return;
    }
    if let Some(path) = lumina_common::host::app_data_dir()
        .ok()
        .map(|dir| dir.join("discord-channels-diag.json"))
    {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if std::fs::read_to_string(&path).ok().as_deref() != Some(raw) {
            let _ = std::fs::write(path, raw);
        }
    }
}

fn report_error(slot: &str, message: &str) {
    let _ = lumina_common::host::emit(
        "discord-personal-error",
        json!({ "slot": slot, "message": message }),
    );
}

/// Moves a signed-in account's browser to the background (headless) without blocking the thread that reads its page reports.
fn run_in_background(slot: &str) {
    let slot = slot.to_owned();
    std::thread::spawn(move || {
        if let Err(message) = launch_chrome(&slot, Mode::Headless) {
            report_error(&slot, &message);
        }
    });
}

/// The user closed the visible browser (or it crashed) while the account is signed in: keep reading it in the background.
fn resume_in_background(slot: &str, lived: Duration) {
    if SLOTS.snapshot(slot).as_ref().is_some_and(signed_in) && lived >= Duration::from_secs(5) {
        run_in_background(slot);
    }
}

fn guild_icon(next: &Value, cache: &serde_json::Map<String, Value>, id: &str) -> Value {
    next["guilds"]
        .as_array()
        .and_then(|list| list.iter().find(|entry| entry["id"] == id))
        .map(|entry| entry["icon"].clone())
        .filter(|icon| icon.is_string())
        .or_else(|| cache.get(id).map(|entry| entry["icon"].clone()))
        .unwrap_or(Value::Null)
}

fn merge_guild(cache: &mut serde_json::Map<String, Value>, next: &Value) {
    if let Some(guild) = next["guild"]
        .as_object()
        .filter(|guild| guild.get("id").is_some())
    {
        if let Some(id) = guild["id"].as_str() {
            // The first report of a server can still be empty while its channels load: do not erase what is known.
            let empty = guild["channels"]
                .as_array()
                .is_none_or(|list| list.is_empty());
            if !empty || !cache.contains_key(id) {
                let name = guild["name"]
                    .as_str()
                    .filter(|name| !name.is_empty())
                    .or_else(|| cache.get(id).and_then(|entry| entry["name"].as_str()))
                    .unwrap_or_default()
                    .to_owned();
                let icon = guild_icon(next, cache, id);
                cache.insert(
                    id.to_owned(),
                    json!({ "name": name, "icon": icon, "channels": guild["channels"] }),
                );
            }
        }
    }
}

/// The page shows either the direct messages or one server at a time: keep what the other view reported earlier, so the lists stay complete.
fn merge_previous(previous: Option<&Value>, mut next: Value) -> Value {
    if !signed_in(&next) {
        return next;
    }
    let previous = previous.filter(|snapshot| signed_in(snapshot));
    if next["view"] == "guild" {
        next["threads"] = previous.map_or(json!([]), |snapshot| snapshot["threads"].clone());
    }
    let mut cache = previous
        .and_then(|snapshot| snapshot["guildChannels"].as_object().cloned())
        .unwrap_or_default();
    merge_guild(&mut cache, &next);
    // Servers the user left disappear from the list.
    let known: Vec<String> = next["guilds"]
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|item| item["id"].as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    if !known.is_empty() {
        cache.retain(|id, _| known.contains(id));
    }
    next["guildChannels"] = Value::Object(cache);
    next
}

/// What the page reported; everything in it came from the page, so it is validated first.
fn apply_snapshot(slot: &str, raw: &str) {
    let Some(state) = SLOTS.get(slot) else { return };
    let Some(next) = parse_snapshot(raw) else {
        return;
    };
    let Ok(_claim) = ACCOUNT_CLAIM.lock() else {
        return;
    };
    // Identity claims are serialized, so concurrent first snapshots cannot both
    // register the same Discord account in different browser profiles.
    if next["accountId"]
        .as_str()
        .filter(|id| !id.is_empty())
        .is_some_and(|id| account_owner(slot, id).is_some())
    {
        reject_duplicate(slot);
        return;
    }
    let Ok(mut guard) = state.snapshot.lock() else {
        return;
    };
    let next = merge_previous(guard.as_ref(), next);
    if guard.as_ref() == Some(&next) {
        diag_unchanged(slot);
        return;
    }
    let was_signed_in = guard.as_ref().is_some_and(signed_in);
    let now_signed_in = signed_in(&next);
    notify_unread(slot, guard.as_ref(), &next);
    *guard = Some(next);
    drop(guard);
    CHAT_CHANGED.notify_one();
    if now_signed_in && !was_signed_in {
        web_profile::mark_signed_in(CHANNEL, slot);
    }
    // Signed in: the visible browser is no longer needed, the app reads the same profile in the background.
    if now_signed_in && state.login_pending.swap(false, Ordering::SeqCst) {
        run_in_background(slot);
    }
    let _ = lumina_common::host::emit(EVENT, json!({ "slot": slot }));
}

/// A direct or group conversation whose unread count grew since the previous report raises a notification (the page lists no message text, so it only says how many are new).
/// The first report after signing in, and reports made while the page shows a server, raise none.
fn notify_unread(slot: &str, previous: Option<&Value>, next: &Value) {
    let Some(previous) = previous.filter(|snapshot| signed_in(snapshot)) else {
        crate::notices::diag(&format!(
            "discord.unread slot=..{} early_return={} view={}",
            crate::notices::tail(slot),
            if previous.is_none() {
                "previous_none"
            } else {
                "previous_not_signed_in"
            },
            next["view"].as_str().unwrap_or("?")
        ));
        return;
    };
    diag_unread_state(slot, previous, next);
    let account = format!("discord:personal:{slot}");
    // Máy chủ mặc định chỉ báo khi được nhắc; nhóm DM mặc định báo hết (như trước khi có tùy chọn này).
    let guild_scope = crate::notices::notify_scope(&account, "mentions");
    let group_scope = crate::notices::notify_scope(&account, "mentions");
    let mut notified = notify_counts(slot, previous, next, &group_scope);
    crate::notices::diag(&format!(
        "discord.counts notified_channels={} guild_scope={guild_scope} group_scope={group_scope}",
        notified.len()
    ));
    // The open channel counts a message as read at once, so neither count above grows for it.
    let open = new_incoming_in_open_chat(previous, next, &guild_scope, &group_scope);
    diag_incoming(&open, &notified, previous, next, &guild_scope, &group_scope);
    if let Some((channel, sender, text)) = open {
        if notified.contains(&channel) {
            return;
        }
        let title = open_chat_title(next, &channel);
        let body = if sender.is_empty() || sender == title {
            text
        } else {
            format!("{sender}: {text}")
        };
        let id = next["chat"]["messages"]
            .as_array()
            .and_then(|list| list.last())
            .and_then(|m| m["id"].as_str())
            .unwrap_or_default();
        crate::notices::message(
            &format!("discord:personal:{slot}"),
            &format!("{channel}:{id}"),
            &title,
            &body,
            crate::notices::NotificationTarget::new("discord", slot, &channel, None).as_ref(),
        );
        notified.insert(channel);
    }
}

fn diag_incoming(
    open: &Option<(String, String, String)>,
    notified: &std::collections::HashSet<String>,
    previous: &Value,
    next: &Value,
    guild_scope: &str,
    group_scope: &str,
) {
    match open {
        Some((channel, _, _)) => crate::notices::diag(&format!(
            "discord.open_chat result=Some channel=..{} already_notified={}",
            crate::notices::tail(channel),
            notified.contains(channel)
        )),
        None => crate::notices::diag(&format!(
            "discord.open_chat result=None reason={}",
            open_chat_none_reason(previous, next, guild_scope, group_scope)
        )),
    }
}

/// Temporary diagnostics: ids as last 4 chars, counts only.
fn max_message_id(snapshot: &Value) -> Option<u64> {
    snapshot["chat"]["messages"]
        .as_array()?
        .iter()
        .filter_map(|m| m["id"].as_str()?.parse::<u64>().ok())
        .max()
}

/// Temporary diagnostics.
fn diag_unread_state(slot: &str, previous: &Value, next: &Value) {
    let tail = crate::notices::tail;
    let id = |v: &Value| tail(v["chat"]["id"].as_str().unwrap_or_default());
    let count = |v: &Value| v["chat"]["messages"].as_array().map_or(0, Vec::len);
    let max = |v: &Value| {
        max_message_id(v)
            .map(|n| tail(&n.to_string()))
            .unwrap_or_else(|| "-".into())
    };
    let unread = |v: &Value| {
        v["threads"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|t| t["unread"].as_u64())
            .sum::<u64>()
    };
    crate::notices::diag(&format!("discord.unread slot=..{} view={} threads={}->{} unread_sum={}->{} chat=..{}->..{} msgs={}->{} maxid=..{}->..{}",
        tail(slot), next["view"].as_str().unwrap_or("?"),
        previous["threads"].as_array().map_or(0, Vec::len), next["threads"].as_array().map_or(0, Vec::len), unread(previous), unread(next),
        id(previous), id(next), count(previous), count(next), max(previous), max(next)));
}

/// Temporary diagnostics: a report identical to the stored one, logged at most once per 10 seconds (with how many were skipped).
fn diag_unchanged(slot: &str) {
    static LAST: std::sync::Mutex<Option<(std::time::Instant, u32)>> = std::sync::Mutex::new(None);
    let Ok(mut last) = LAST.lock() else { return };
    let (at, skipped) = last.get_or_insert((
        std::time::Instant::now() - std::time::Duration::from_secs(60),
        0,
    ));
    *skipped += 1;
    if at.elapsed() < std::time::Duration::from_secs(10) {
        return;
    }
    let line = format!(
        "discord.report unchanged slot=..{} reports_since_last_line={}",
        crate::notices::tail(slot),
        skipped
    );
    *at = std::time::Instant::now();
    *skipped = 0;
    drop(last);
    crate::notices::diag(&line);
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum IncomingStage {
    Unchanged,
    Own,
    Muted,
    Empty,
    Eligible,
}

impl IncomingStage {
    fn reason(self) -> &'static str {
        match self {
            Self::Unchanged => "no_message_with_greater_id",
            Self::Own => "only_own_messages",
            Self::Muted => "scope_mentions_and_not_mentioned",
            Self::Empty => "no_text_and_no_attachment",
            Self::Eligible => "unknown",
        }
    }
}

fn incoming_stage(
    next: &Value,
    channel: &str,
    guild_scope: &str,
    group_scope: &str,
    newest: u64,
    old: &[Value],
    message: &Value,
) -> Option<(u64, IncomingStage)> {
    let id = message["id"].as_str()?.parse::<u64>().ok()?;
    if id <= newest || old.iter().any(|previous| previous["id"] == message["id"]) {
        return None;
    }
    if message["self"] == true {
        return Some((id, IncomingStage::Own));
    }
    let mentions_only = (next["view"] == "guild" && guild_scope == "mentions")
        || (next["view"] != "guild" && group_scope == "mentions" && is_group_thread(next, channel));
    if mentions_only && !mentions_me(message, next["name"].as_str().unwrap_or_default()) {
        return Some((id, IncomingStage::Muted));
    }
    let content = message["text"]
        .as_str()
        .is_some_and(|text| !text.trim().is_empty())
        || message["attachments"]
            .as_array()
            .is_some_and(|list| !list.is_empty());
    Some((
        id,
        if content {
            IncomingStage::Eligible
        } else {
            IncomingStage::Empty
        },
    ))
}

/// Temporary diagnostics: why `new_incoming_in_open_chat` returned None (mirrors its filters in order).
fn open_chat_none_reason(
    prev: &Value,
    next: &Value,
    guild_scope: &str,
    group_scope: &str,
) -> &'static str {
    let Some(channel) = next["chat"]["id"].as_str().filter(|id| !id.is_empty()) else {
        return "no_open_chat";
    };
    if prev["chat"]["id"].as_str() != Some(channel) {
        return "different_channel_than_before";
    }
    let Some(old) = prev["chat"]["messages"].as_array() else {
        return "previous_has_no_messages_array";
    };
    let Some(newest) = max_message_id(prev) else {
        return "previous_has_no_message_ids";
    };
    let Some(list) = next["chat"]["messages"].as_array() else {
        return "next_has_no_messages_array";
    };
    let highest = list
        .iter()
        .filter_map(|message| {
            incoming_stage(
                next,
                channel,
                guild_scope,
                group_scope,
                newest,
                old,
                message,
            )
        })
        .map(|(_, stage)| stage)
        .max()
        .unwrap_or(IncomingStage::Unchanged);
    highest.reason()
}

/// Name shown for a conversation: its entry in the list, else the chat's own name, else the server name.
fn open_chat_title(next: &Value, channel: &str) -> String {
    let listed = next["threads"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|t| t["id"].as_str() == Some(channel))
        .and_then(|t| t["name"].as_str());
    [
        listed,
        next["chat"]["name"].as_str(),
        next["guild"]["name"].as_str(),
    ]
    .into_iter()
    .flatten()
    .map(str::trim)
    .find(|n| !n.is_empty())
    .unwrap_or("Discord")
    .to_owned()
}

fn incoming_text(message: &Value) -> &str {
    message["text"]
        .as_str()
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .unwrap_or("[Đính kèm]")
}

/// The open channel (same one as before) got a message from someone else newer than every message seen before.
/// Returns (channel id, sender, text). Older history loaded by scrolling is ignored because its ids are smaller.
/// In a server channel (scope "mentions") or a group DM (scope "mentions") the message must also mention this account.
/// Mention detection reads the page's mention chips: "@everyone", "@here" or "@<display name of this account>"; a different server nickname is not recognised.
fn new_incoming_in_open_chat(
    prev: &Value,
    next: &Value,
    guild_scope: &str,
    group_scope: &str,
) -> Option<(String, String, String)> {
    let channel = next["chat"]["id"].as_str().filter(|id| !id.is_empty())?;
    if prev["chat"]["id"].as_str() != Some(channel) {
        return None;
    }
    let old = prev["chat"]["messages"].as_array()?;
    let newest = max_message_id(prev)?;
    let (message, _) = next["chat"]["messages"]
        .as_array()?
        .iter()
        .filter_map(|message| {
            let (id, stage) = incoming_stage(
                next,
                channel,
                guild_scope,
                group_scope,
                newest,
                old,
                message,
            )?;
            (stage == IncomingStage::Eligible).then_some((message, id))
        })
        .max_by_key(|(_, id)| *id)?;
    let text = incoming_text(message);
    Some((
        channel.to_owned(),
        message["fromName"].as_str().unwrap_or_default().to_owned(),
        text.to_owned(),
    ))
}

fn is_group_thread(next: &Value, channel: &str) -> bool {
    next["threads"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|t| t["id"].as_str() == Some(channel) && t["group"] == true)
}

fn mentions_me(message: &Value, name: &str) -> bool {
    let name = name.trim().to_lowercase();
    message["mentions"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.as_str())
        .any(|entry| {
            let entry = entry.trim().to_lowercase();
            entry == "@everyone"
                || entry == "@here"
                || (!name.is_empty() && entry == format!("@{name}"))
        })
}

/// Direct messages: unread count grew. Servers: the per-channel mention count grew (only with `mentions` on); the page lists no per-channel unread
/// number for servers, so "all messages" there is limited to the open channel (see `new_incoming_in_open_chat`).
fn notify_counts(
    slot: &str,
    previous: &Value,
    next: &Value,
    group_scope: &str,
) -> std::collections::HashSet<String> {
    if next["view"] == "guild" {
        notify_guild_counts(slot, previous, next)
    } else {
        notify_thread_counts(slot, previous, next, group_scope)
    }
}

fn notify_guild_counts(
    slot: &str,
    previous: &Value,
    next: &Value,
) -> std::collections::HashSet<String> {
    let mut notified = std::collections::HashSet::new();
    // Máy chủ: theo cách của Discord chỉ báo khi có người nhắc (@) bạn; so số lần nhắc của từng kênh với lần báo trước (cùng máy chủ).
    // Cả hai chế độ ("all", "mentions") đều báo lần nhắc; "all" chỉ thêm tin mới ở kênh đang mở vì trang không có số chưa đọc từng kênh máy chủ.
    let (Some(id), Some(channels)) = (
        next["guild"]["id"].as_str(),
        next["guild"]["channels"].as_array(),
    ) else {
        return notified;
    };
    if previous["guild"]["id"].as_str() != Some(id) {
        return notified;
    }
    let before: std::collections::HashMap<&str, u64> = previous["guild"]["channels"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|channel| {
            Some((
                channel["id"].as_str()?,
                channel["mentions"].as_u64().unwrap_or(0),
            ))
        })
        .collect();
    let server = next["guild"]["name"].as_str().unwrap_or("Discord");
    for channel in channels {
        let (Some(channel_id), Some(count)) =
            (channel["id"].as_str(), channel["mentions"].as_u64())
        else {
            continue;
        };
        if count <= before.get(channel_id).copied().unwrap_or(0) {
            continue;
        }
        let text = if count == 1 {
            format!(
                "Bạn được nhắc (@) trong #{}",
                channel["name"].as_str().unwrap_or("kênh")
            )
        } else {
            format!(
                "Bạn được nhắc (@) {count} lần trong #{}",
                channel["name"].as_str().unwrap_or("kênh")
            )
        };
        crate::notices::message(
            &format!("discord:personal:{slot}"),
            &format!("{channel_id}:mention:{count}"),
            server,
            &text,
            crate::notices::NotificationTarget::new("discord", slot, channel_id, None).as_ref(),
        );
        notified.insert(channel_id.to_owned());
    }
    notified
}

fn notify_thread_counts(
    slot: &str,
    previous: &Value,
    next: &Value,
    group_scope: &str,
) -> std::collections::HashSet<String> {
    let mut notified = std::collections::HashSet::new();
    let Some(threads) = next["threads"].as_array() else {
        return notified;
    };
    let before: std::collections::HashMap<&str, u64> = previous["threads"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|thread| {
            Some((
                thread["id"].as_str()?,
                thread["unread"].as_u64().unwrap_or(0),
            ))
        })
        .collect();
    for (position, thread) in threads.iter().enumerate() {
        // The page gives only an unread count per conversation, so a group DM set to "mentions" is covered by the open chat only.
        if thread["group"] == true && group_scope == "mentions" {
            continue;
        }
        let (Some(id), Some(count)) = (thread["id"].as_str(), thread["unread"].as_u64()) else {
            continue;
        };
        // A conversation that was not listed before is new only when Discord put it on top; further down it just scrolled into view.
        let known = before
            .get(id)
            .copied()
            .or(if position == 0 { Some(0) } else { None });
        if known.is_none_or(|old| count <= old) {
            continue;
        }
        let text = if count == 1 {
            "Có tin nhắn mới".to_owned()
        } else {
            format!("Có {count} tin nhắn mới")
        };
        crate::notices::message(
            &format!("discord:personal:{slot}"),
            &format!("{id}:{count}"),
            thread["name"].as_str().unwrap_or("Discord"),
            &text,
            crate::notices::NotificationTarget::new("discord", slot, id, None).as_ref(),
        );
        notified.insert(id.to_owned());
    }
    notified
}

/// A second slot reported a Discord user another slot already holds: tell the UI and drop the newer slot with its browser profile.
fn reject_duplicate(slot: &str) {
    report_error(slot, DUPLICATE_ACCOUNT);
    let slot = slot.to_owned();
    lumina_common::host::spawn(async move {
        let _ = remove_slot(&slot).await;
    });
}

/// Called at startup: every account that was signed in before gets its browser back in the background so its lists keep syncing.
pub fn restore() {
    let slots: Vec<String> = SLOTS
        .stored(valid_slot)
        .into_iter()
        .take(SLOTS.max())
        .filter(|slot| SLOTS.register(slot).is_ok())
        .collect();
    std::thread::spawn(move || {
        for slot in slots
            .iter()
            .filter(|slot| web_profile::was_signed_in(CHANNEL, slot))
        {
            if let Err(message) = launch_chrome(slot, Mode::Headless) {
                report_error(slot, &message);
            }
        }
    });
}

/// Closes the account's browser, deletes its profile folder (the login) and forgets the slot. Lumina's own choices (labels, pins, notes) stay.
async fn remove_slot(slot: &str) -> Result<(), String> {
    // Forget the current snapshot before closing the browser: otherwise, when it exits, the app still sees the account as signed in and
    // reopens it in the background, and deleting the profile right after fails ("Không xóa được phiên Discord").
    if let Some(state) = SLOTS.get(slot) {
        state.login_pending.store(false, Ordering::SeqCst);
        if let Ok(mut snapshot) = state.snapshot.lock() {
            *snapshot = None;
        }
    }
    let target = slot.to_owned();
    tokio::task::spawn_blocking(move || {
        web_profile::stop(CHANNEL, &target);
        web_profile::remove_profile(
            CHANNEL,
            &target,
            "Không xóa được phiên Discord của tài khoản này.",
        )
    })
    .await
    .map_err(|_| "Không đóng được Trình duyệt Lumina.".to_owned())??;
    if let Some(state) = SLOTS.get(slot) {
        state.login_pending.store(false, Ordering::SeqCst);
        *state
            .snapshot
            .lock()
            .map_err(|_| "Không đặt lại được Discord.")? = None;
    }
    SLOTS.unregister(slot, true);
    let _ = lumina_common::host::emit("discord-personal-logout", json!({ "slot": slot }));
    Ok(())
}

fn checked_slot(slot: &str) -> Result<Arc<Slot>, String> {
    if !valid_slot(slot) {
        return Err("Tài khoản Discord không hợp lệ.".into());
    }
    SLOTS
        .get(slot)
        .ok_or_else(|| "Tài khoản Discord không còn trong danh sách.".to_owned())
}

/// Runs a script in the account's browser page; the outcome is confirmed by the next page report, not by this call.
fn page_eval(slot: &str, script: &str, failure: &str) -> Result<(), String> {
    if !web_profile::is_running(CHANNEL, slot) {
        return Err(
            "Trình duyệt Lumina Discord của tài khoản này chưa chạy. Hãy bấm Đăng nhập cá nhân."
                .into(),
        );
    }
    web_profile::eval(CHANNEL, slot, script).map_err(|_| failure.to_owned())
}

/// Address of a conversation in the page: a server channel (found in the servers read so far) or, otherwise, a direct message.
fn channel_path(slot: &str, channel_id: &str) -> String {
    let guild = SLOTS.snapshot(slot).and_then(|snapshot| {
        snapshot["guildChannels"].as_object().and_then(|guilds| {
            guilds
                .iter()
                .find(|(_, entry)| {
                    entry["channels"]
                        .as_array()
                        .is_some_and(|list| list.iter().any(|channel| channel["id"] == channel_id))
                })
                .map(|(id, _)| id.clone())
        })
    });
    match guild {
        Some(guild) if valid_snowflake(&guild) => format!("/channels/{guild}/{channel_id}"),
        _ => format!("/channels/@me/{channel_id}"),
    }
}

/// Opens the account's conversation in the page (an in-page click on its list entry), then asks the page to report it.
fn open_thread(slot: &str, thread_id: &str) -> Result<(), String> {
    if !valid_snowflake(thread_id) {
        return Err("Hội thoại không hợp lệ.".into());
    }
    let path = channel_path(slot, thread_id);
    let script = format!(
        r#"(() => {{
      const path = '{path}';
      if (location.pathname !== path) {{
        const link = [...document.querySelectorAll('a[href^="/channels/"]')].find(a => a.getAttribute('href') === path);
        if (link) link.click(); else location.assign(path);
      }}
      for (const delay of [150, 450, 1000, 2000]) setTimeout(() => window.__luminaScan?.(), delay);
    }})();"#
    );
    page_eval(slot, &script, "Không mở được hội thoại.")
}

/// Waits until `check` accepts the slot's current chat; returns what `check` returned.
async fn wait_for_chat(
    slot: &str,
    seconds: u64,
    check: impl Fn(&Value) -> Option<usize>,
) -> Option<usize> {
    tokio::time::timeout(Duration::from_secs(seconds), async {
        loop {
            if let Some(found) = SLOTS
                .snapshot(slot)
                .and_then(|snapshot| check(&snapshot["chat"]))
            {
                return found;
            }
            let _ = tokio::time::timeout(Duration::from_millis(500), CHAT_CHANGED.notified()).await;
        }
    })
    .await
    .ok()
}

fn matching_count(chat: &Value, id: &str, text: &str) -> Option<usize> {
    if chat["id"] != id {
        return None;
    }
    Some(
        chat["messages"]
            .as_array()?
            .iter()
            .filter(|message| text.is_empty() || message["text"] == text)
            .count(),
    )
}

// ---------- commands ----------

/// Opens discord.com in the account's own the Lumina browser; the logged-out page shows Discord's own login (password or QR), so the user signs in themselves.
fn login_slot(slot: Option<String>) -> Result<String, String> {
    let slot = match slot.filter(|slot| !slot.is_empty()) {
        Some(slot) => {
            if !valid_slot(&slot) || !SLOTS.ids().contains(&slot) {
                return Err("Tài khoản Discord không còn trong danh sách.".into());
            }
            slot
        }
        None => match SLOTS.ids().into_iter().find(|id| {
            SLOTS
                .get(id)
                .is_some_and(|state| state.login_pending.load(Ordering::SeqCst))
        }) {
            Some(pending) => pending,
            None => {
                let mut random = [0u8; 16];
                getrandom::fill(&mut random)
                    .map_err(|_| "Không tạo được mã an toàn.".to_owned())?;
                random.iter().map(|byte| format!("{byte:02x}")).collect()
            }
        },
    };
    Ok(slot)
}

/// Without `slot` a new account (own profile) is added, or the slot still waiting for a login is shown again. With the slot of a signed-in account its visible browser is brought back.
/// Returns the slot id.
pub async fn open_discord_personal(slot: Option<String>) -> Result<String, String> {
    let slot = login_slot(slot)?;
    let created = SLOTS.get(&slot).is_none();
    let state = SLOTS.register(&slot)?;
    state.login_pending.store(
        !SLOTS.snapshot(&slot).as_ref().is_some_and(signed_in),
        Ordering::SeqCst,
    );
    let target = slot.clone();
    let opened = tokio::task::spawn_blocking(move || {
        launch_chrome(&target, Mode::Headed)?;
        web_profile::focus(CHANNEL, &target)
    })
    .await
    .map_err(|_| "Không mở được Trình duyệt Lumina.".to_owned())
    .and_then(|result| result);
    if let Err(message) = opened {
        state.login_pending.store(false, Ordering::SeqCst);
        if created {
            SLOTS.unregister(&slot, true);
            let _ = web_profile::remove_profile(
                CHANNEL,
                &slot,
                "Không xóa được hồ sơ Trình duyệt Lumina.",
            );
        }
        return Err(message);
    }
    Ok(slot)
}

/// Every registered slot with its Discord name once known; `connected` means signed in with a live window.
pub fn discord_personal_accounts() -> Vec<Value> {
    let mut seen = std::collections::BTreeMap::<String, usize>::new();
    let mut accounts: Vec<(String, Value, bool)> = Vec::new();
    for slot in SLOTS.ids() {
        let snapshot = SLOTS.snapshot(&slot).unwrap_or(Value::Null);
        let open = web_profile::is_running(CHANNEL, &slot);
        let connected = open && signed_in(&snapshot);
        let account_id = has_account_identity(&snapshot).then(|| {
            snapshot["accountId"]
                .as_str()
                .unwrap_or_default()
                .to_owned()
        });
        let row = json!({ "slot": slot, "name": snapshot["name"].as_str().unwrap_or_default(), "avatar": snapshot["avatar"], "connected": connected });
        if let Some(account_id) = account_id {
            if let Some(index) = seen.get(&account_id).copied() {
                if connected && !accounts[index].2 {
                    accounts[index] = (slot, row, true);
                }
                continue;
            }
            seen.insert(account_id, accounts.len());
        }
        accounts.push((slot, row, connected));
    }
    accounts.into_iter().map(|(_, row, _)| row).collect()
}

fn private_conversations(snapshot: &Value) -> Vec<Value> {
    snapshot["threads"].as_array().map(|threads| threads.iter().map(|thread| json!({ "id": thread["id"], "kind": if thread["group"] == true { "group" } else { "dm" }, "name": thread["name"], "members": thread["members"], "avatar": thread["avatar"], "guildId": "", "guildName": "", "snippet": "", "updatedTime": 0, "unreadCount": thread["unread"] })).collect()).unwrap_or_default()
}

/// Direct and group conversations in the order Discord lists them (most recent first); Discord shows no times here.
pub fn discord_personal_conversations(slot: String) -> Result<Value, String> {
    checked_slot(&slot)?;
    let snapshot = SLOTS
        .snapshot(&slot)
        .filter(signed_in)
        .ok_or_else(|| SIGNED_OUT.to_owned())?;
    let mut list = private_conversations(&snapshot);
    // Text channels of the servers the page has shown so far, in the order Discord lists them.
    if let Some(guilds) = snapshot["guildChannels"].as_object() {
        for (guild_id, guild) in guilds {
            for channel in guild["channels"].as_array().into_iter().flatten() {
                list.push(json!({ "id": channel["id"], "kind": "guild", "name": channel["name"], "members": Value::Null, "category": channel["category"], "depth": channel["depth"], "thread": channel["thread"], "parentId": channel["parentId"], "guildIcon": guild["icon"], "guildId": guild_id, "guildName": guild["name"], "snippet": "", "updatedTime": 0, "unreadCount": channel["mentions"] }));
            }
        }
    }
    Ok(Value::Array(list))
}

/// Servers shown in the account's server list; `loaded` once their channels have been read.
pub fn discord_personal_guilds(slot: String) -> Result<Value, String> {
    checked_slot(&slot)?;
    let snapshot = SLOTS
        .snapshot(&slot)
        .filter(signed_in)
        .ok_or_else(|| SIGNED_OUT.to_owned())?;
    let list: Vec<Value> = snapshot["guilds"].as_array().map(|guilds| guilds.iter().map(|guild| json!({ "id": guild["id"], "name": guild["name"], "loaded": snapshot["guildChannels"].get(guild["id"].as_str().unwrap_or_default()).is_some_and(|entry| entry["channels"].as_array().is_some_and(|channels| !channels.is_empty())) })).collect()).unwrap_or_default();
    Ok(Value::Array(list))
}

/// Shows one server in the account's page so that its channels are read; resolves once they were reported (or after a short wait).
pub async fn discord_personal_open_guild(slot: String, guild_id: String) -> Result<(), String> {
    checked_slot(&slot)?;
    if !valid_snowflake(&guild_id) {
        return Err("Máy chủ không hợp lệ.".into());
    }
    if !SLOTS.snapshot(&slot).as_ref().is_some_and(signed_in) {
        return Err(SIGNED_OUT.into());
    }
    let script = format!(
        r#"(() => {{
      if (new RegExp('^/channels/{guild_id}(/|$)').test(location.pathname)) {{ setTimeout(() => window.__luminaScan?.(), 300); return; }}
      const item = document.querySelector('[data-list-item-id="guildsnav___{guild_id}"]');
      if (item) item.click(); else location.assign('/channels/{guild_id}');
      setTimeout(() => window.__luminaScan?.(), 800);
    }})();"#
    );
    page_eval(&slot, &script, "Không mở được máy chủ.")?;
    let loaded = |snapshot: &Value| {
        snapshot["guildChannels"]
            .get(guild_id.as_str())
            .is_some_and(|entry| {
                entry["channels"]
                    .as_array()
                    .is_some_and(|list| !list.is_empty())
            })
            && snapshot["guild"]["id"] == guild_id.as_str()
    };
    let _ = tokio::time::timeout(Duration::from_secs(6), async {
        loop {
            if SLOTS
                .snapshot(&slot)
                .is_some_and(|snapshot| loaded(&snapshot))
            {
                return;
            }
            let _ = tokio::time::timeout(Duration::from_millis(500), CHAT_CHANGED.notified()).await;
        }
    })
    .await;
    Ok(())
}

/// With `activate` the page first opens that conversation; without it only a conversation the page already shows is returned (`pending` otherwise).
pub async fn discord_personal_messages(
    slot: String,
    channel_id: String,
    activate: bool,
) -> Result<Value, String> {
    checked_slot(&slot)?;
    if !valid_snowflake(&channel_id) {
        return Err("Mã kênh không hợp lệ.".into());
    }
    if !SLOTS.snapshot(&slot).as_ref().is_some_and(signed_in) {
        return Err(SIGNED_OUT.into());
    }
    if activate {
        open_thread(&slot, &channel_id)?;
        wait_for_chat(&slot, 6, |chat| matching_count(chat, &channel_id, "")).await;
    }
    let chat = SLOTS
        .snapshot(&slot)
        .map(|snapshot| snapshot["chat"].clone())
        .unwrap_or(Value::Null);
    if chat["id"] != channel_id.as_str() {
        return Ok(json!({ "pending": true, "messages": [] }));
    }
    Ok(
        json!({ "pending": false, "messages": chat["messages"], "typing": chat["typing"], "members": chat["members"] }),
    )
}

const MAX_FILE_BYTES: usize = 8 * 1024 * 1024;

fn valid_file_name(name: &str) -> bool {
    !name.is_empty()
        && name.chars().count() <= 100
        && !name
            .chars()
            .any(|character| character.is_control() || matches!(character, '/' | '\\'))
}
fn valid_mime(mime: &str) -> bool {
    let mut parts = mime.split('/');
    let (Some(kind), Some(subtype), None) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    let token = |part: &str| {
        !part.is_empty()
            && part.len() <= 60
            && part
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'+' | b'-'))
    };
    token(kind) && token(subtype)
}

fn require_live_browser(slot: &str) -> Result<(), String> {
    if !SLOTS.snapshot(slot).as_ref().is_some_and(signed_in) {
        return Err(SIGNED_OUT.into());
    }
    if !web_profile::is_running(CHANNEL, slot) {
        return Err(
            "Trình duyệt Lumina Discord của tài khoản này chưa chạy. Hãy bấm Đăng nhập cá nhân."
                .into(),
        );
    }
    Ok(())
}

/// Gives the open conversation's hidden file input one file, exactly like picking it with the attach button, then sends it with Enter.
/// Sent only when the page then shows one more message of ours with an attachment; nothing is left half-attached otherwise.
pub async fn discord_personal_send_file(
    slot: String,
    channel_id: String,
    name: String,
    mime: String,
    data_base64: String,
) -> Result<Value, String> {
    checked_slot(&slot)?;
    if !valid_snowflake(&channel_id) {
        return Err("Mã kênh không hợp lệ.".into());
    }
    if !valid_file_name(&name) || !valid_mime(&mime) {
        return Err("Tên hoặc loại tệp không hợp lệ.".into());
    }
    if data_base64.is_empty()
        || data_base64.len() > MAX_FILE_BYTES * 4 / 3 + 8
        || !data_base64
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/' | b'='))
    {
        return Err("Tệp trống hoặc quá lớn (tối đa 8 MB).".into());
    }
    require_live_browser(&slot)?;
    let name_literal =
        serde_json::to_string(&name).map_err(|_| "Tên tệp không hợp lệ.".to_owned())?;
    let mime_literal =
        serde_json::to_string(&mime).map_err(|_| "Loại tệp không hợp lệ.".to_owned())?;
    let path = channel_path(&slot, &channel_id);
    open_thread(&slot, &channel_id)?;
    wait_for_chat(&slot, 6, |chat| matching_count(chat, &channel_id, ""))
        .await
        .ok_or_else(|| "Chưa mở được đúng hội thoại để gửi.".to_owned())?;
    let with_files = |chat: &Value| -> Option<usize> {
        if chat["id"] != channel_id.as_str() {
            return None;
        }
        Some(
            chat["messages"]
                .as_array()?
                .iter()
                .filter(|message| {
                    message["self"] == true
                        && message["attachments"]
                            .as_array()
                            .is_some_and(|list| !list.is_empty())
                })
                .count(),
        )
    };
    let prior = SLOTS
        .snapshot(&slot)
        .and_then(|snapshot| with_files(&snapshot["chat"]))
        .unwrap_or(0);
    let script = format!(
        r#"(async () => {{
  const path = '{path}', name = {name_literal}, type = {mime_literal}, encoded = '{data_base64}';
  const wait = (milliseconds) => new Promise(resolve => setTimeout(resolve, milliseconds));
  if (location.pathname !== path || !navigator.onLine) return;
  const form = [...document.querySelectorAll('form')].find(entry => entry.querySelector('[role="textbox"][contenteditable="true"]') && !entry.closest('[role="dialog"]'));
  const input = form && form.querySelector('input[type="file"]');
  const box = form && form.querySelector('[role="textbox"][contenteditable="true"]');
  if (!input || !box || box.innerText.trim()) return;
  const binary = atob(encoded), bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  const transfer = new DataTransfer();
  transfer.items.add(new File([bytes], name, {{ type }}));
  input.files = transfer.files;
  input.dispatchEvent(new Event('input', {{ bubbles: true }}));
  input.dispatchEvent(new Event('change', {{ bubbles: true }}));
  await wait(2000);
  if (location.pathname !== path || !navigator.onLine) return;
  const dialog = document.querySelector('[role="dialog"]');
  const confirm = dialog && [...dialog.querySelectorAll('button')].find(button => /^(upload|tải lên|gửi)$/i.test(button.innerText.trim()));
  if (confirm) {{ confirm.click(); }}
  else {{
    box.focus();
    const key = (kind) => box.dispatchEvent(new KeyboardEvent(kind, {{ key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }}));
    key('keydown'); key('keypress'); key('keyup');
  }}
  setTimeout(() => window.__luminaScan?.(), 1500);
}})();"#
    );
    page_eval(&slot, &script, "Không gửi được tệp.")?;
    if wait_for_chat(&slot, 20, |chat| {
        with_files(chat).filter(|count| *count > prior)
    })
    .await
    .is_some()
    {
        return Ok(json!({ "accepted": true }));
    }
    Err("Chưa xác nhận được tệp đã gửi. Hãy kiểm tra cuộc trò chuyện trên Discord trước khi gửi lại.".into())
}

/// Row of one message in the page, shown with its hover toolbar so the page's own edit and delete buttons can be pressed like a click.
const MESSAGE_ROW_SCRIPT: &str = r#"
  const wait = (milliseconds) => new Promise(resolve => setTimeout(resolve, milliseconds));
  const row = document.getElementById('chat-messages-' + channel + '-' + id) || document.querySelector('li[id$="-' + id + '"]');
  if (!row) return;
  row.scrollIntoView({ block: 'center' });
  for (const kind of ['pointerover', 'mouseover', 'mouseenter', 'mousemove']) row.dispatchEvent(new MouseEvent(kind, { bubbles: true, cancelable: true }));
  await wait(400);
  const tool = (pattern) => [...row.querySelectorAll('[role="button"][aria-label]')].find(entry => pattern.test(entry.getAttribute('aria-label')));
"#;

/// The message must be one of the open conversation's own messages: neither edit nor delete is ever attempted on somebody else's.
fn own_message(slot: &str, channel_id: &str, message_id: &str) -> Result<(), String> {
    if !valid_snowflake(channel_id) || !valid_snowflake(message_id) {
        return Err("Tin nhắn không hợp lệ.".into());
    }
    if !SLOTS.snapshot(slot).as_ref().is_some_and(signed_in) {
        return Err(SIGNED_OUT.into());
    }
    let found = SLOTS.snapshot(slot).is_some_and(|snapshot| {
        snapshot["chat"]["id"] == channel_id
            && snapshot["chat"]["messages"].as_array().is_some_and(|list| {
                list.iter()
                    .any(|message| message["id"] == message_id && message["self"] == true)
            })
    });
    if found {
        Ok(())
    } else {
        Err("Chỉ sửa hoặc xóa được tin nhắn của chính bạn trong cuộc trò chuyện đang mở.".into())
    }
}

/// The few emoji the app offers, with the name Discord's emoji search knows them by.
fn reaction_name(emoji: &str) -> Option<&'static str> {
    const EMOJI_NAMES: &[(&str, &str)] = &[
        ("👍", "thumbsup"),
        ("❤️", "heart"),
        ("😂", "joy"),
        ("😮", "open_mouth"),
        ("😢", "cry"),
        ("🙏", "pray"),
        ("🎉", "tada"),
        ("✅", "white_check_mark"),
        ("👀", "eyes"),
        ("🔥", "fire"),
    ];
    let key = emoji;
    EMOJI_NAMES
        .iter()
        .find_map(|&(candidate, value)| (candidate == key).then_some(value))
}

/// Reacts to a message with one emoji: presses the matching reaction chip when the message already carries it, otherwise opens Discord's own emoji picker and picks it by name.
/// Done only when the page then shows that reaction on the message with a changed count.
pub async fn discord_personal_react(
    slot: String,
    channel_id: String,
    message_id: String,
    emoji: String,
) -> Result<Value, String> {
    checked_slot(&slot)?;
    if !valid_snowflake(&channel_id) || !valid_snowflake(&message_id) {
        return Err("Tin nhắn không hợp lệ.".into());
    }
    let name = reaction_name(&emoji).ok_or_else(|| "Biểu cảm này chưa được hỗ trợ.".to_owned())?;
    if !SLOTS.snapshot(&slot).as_ref().is_some_and(signed_in) {
        return Err(SIGNED_OUT.into());
    }
    let count_of = |chat: &Value| -> Option<u64> {
        if chat["id"] != channel_id.as_str() {
            return None;
        }
        let message = chat["messages"]
            .as_array()?
            .iter()
            .find(|message| message["id"] == message_id.as_str())?;
        Some(
            message["reactions"]
                .as_array()
                .and_then(|list| list.iter().find(|entry| entry["emoji"] == emoji.as_str()))
                .and_then(|entry| entry["count"].as_u64())
                .unwrap_or(0),
        )
    };
    let before = SLOTS
        .snapshot(&slot)
        .and_then(|snapshot| count_of(&snapshot["chat"]))
        .ok_or_else(|| "Hãy mở cuộc trò chuyện chứa tin này trước.".to_owned())?;
    let literal = serde_json::to_string(&emoji).map_err(|_| "Biểu cảm không hợp lệ.".to_owned())?;
    let script = format!(
        r#"(async () => {{
  const channel = '{channel_id}', id = '{message_id}', emoji = {literal}, name = '{name}';
  {MESSAGE_ROW_SCRIPT}
  const chip = [...row.querySelectorAll('[class*="reactions"] [role="button"]')].find(entry => {{ const face = entry.querySelector('img[alt]'); return face && face.getAttribute('alt') === emoji; }});
  if (chip) {{ chip.click(); setTimeout(() => window.__luminaScan?.(), 800); return; }}
  const add = tool(/^(add reaction|thêm biểu cảm)/i);
  if (!add) return;
  add.click();
  let search = null;
  for (let attempt = 0; attempt < 20 && !search; attempt++) {{ await wait(150); search = document.querySelector('[class*="emojiPicker"] input, [role="dialog"] input[type="text"]'); }}
  if (!search) return;
  search.focus();
  document.execCommand('insertText', false, name);
  await wait(600);
  const first = document.querySelector('[class*="emojiPicker"] [role="gridcell"] [class*="emojiItem"], [class*="emojiPicker"] [data-type="emoji"], [class*="emojiPicker"] [role="gridcell"]');
  if (first) first.click();
  document.dispatchEvent(new KeyboardEvent('keydown', {{ key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }}));
  setTimeout(() => window.__luminaScan?.(), 800);
}})();"#
    );
    page_eval(&slot, &script, "Không thả được biểu cảm.")?;
    let changed = |chat: &Value| -> Option<usize> {
        count_of(chat).filter(|count| *count != before).map(|_| 0)
    };
    if wait_for_chat(&slot, 10, changed).await.is_some() {
        return Ok(json!({ "accepted": true }));
    }
    Err("Chưa xác nhận được biểu cảm đã thả. Hãy kiểm tra trên Discord.".into())
}

/// Deletes one of the user's own messages with Discord's own delete button and its confirmation; done only when the message is gone from the page afterwards.
pub async fn discord_personal_delete(
    slot: String,
    channel_id: String,
    message_id: String,
) -> Result<Value, String> {
    checked_slot(&slot)?;
    own_message(&slot, &channel_id, &message_id)?;
    let script = format!(
        r#"(async () => {{
  const channel = '{channel_id}', id = '{message_id}';
  {MESSAGE_ROW_SCRIPT}
  const remove = tool(/^(delete|xóa)/i);
  if (!remove) return;
  remove.click();
  for (let attempt = 0; attempt < 20; attempt++) {{
    await wait(200);
    const confirm = [...document.querySelectorAll('[role="dialog"] button')].find(entry => /^(delete|xóa)$/i.test(entry.innerText.trim()));
    if (confirm) {{ confirm.click(); break; }}
  }}
  setTimeout(() => window.__luminaScan?.(), 800);
}})();"#
    );
    page_eval(&slot, &script, "Không xóa được tin nhắn.")?;
    let gone = |chat: &Value| -> Option<usize> {
        if chat["id"] != channel_id.as_str() {
            return None;
        }
        (!chat["messages"]
            .as_array()?
            .iter()
            .any(|message| message["id"] == message_id.as_str()))
        .then_some(0)
    };
    if wait_for_chat(&slot, 10, gone).await.is_some() {
        return Ok(json!({ "accepted": true }));
    }
    Err("Chưa xác nhận được tin đã xóa. Hãy kiểm tra trên Discord.".into())
}

/// Replaces the text of one of the user's own messages through Discord's own edit box (Enter saves it); done only when the page then shows the new text.
pub async fn discord_personal_edit(
    slot: String,
    channel_id: String,
    message_id: String,
    text: String,
) -> Result<Value, String> {
    checked_slot(&slot)?;
    own_message(&slot, &channel_id, &message_id)?;
    let body = text.trim();
    if body.is_empty()
        || body.chars().count() > MAX_TEXT_CHARS
        || body.chars().any(char::is_control)
    {
        return Err("Tin nhắn phải là một dòng, tối đa 2000 ký tự.".into());
    }
    if body.starts_with('/') {
        return Err(
            "Tin bắt đầu bằng dấu / là lệnh của Discord, Lumina không gửi loại này.".into(),
        );
    }
    let literal = serde_json::to_string(body).map_err(|_| "Tin nhắn không hợp lệ.".to_owned())?;
    let script = format!(
        r#"(async () => {{
  const channel = '{channel_id}', id = '{message_id}', text = {literal};
  {MESSAGE_ROW_SCRIPT}
  const edit = tool(/^(edit|chỉnh sửa|sửa)/i);
  if (!edit) return;
  edit.click();
  let box = null;
  for (let attempt = 0; attempt < 20 && !box; attempt++) {{ await wait(150); box = row.querySelector('[role="textbox"][contenteditable="true"]'); }}
  if (!box) return;
  box.focus();
  document.execCommand('selectAll');
  if (!document.execCommand('insertText', false, text)) return;
  await wait(150);
  const key = (type) => box.dispatchEvent(new KeyboardEvent(type, {{ key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }}));
  key('keydown'); key('keypress'); key('keyup');
  setTimeout(() => window.__luminaScan?.(), 800);
}})();"#
    );
    page_eval(&slot, &script, "Không sửa được tin nhắn.")?;
    let expected = body.to_owned();
    let changed = |chat: &Value| -> Option<usize> {
        if chat["id"] != channel_id.as_str() {
            return None;
        }
        chat["messages"]
            .as_array()?
            .iter()
            .any(|message| {
                message["id"] == message_id.as_str() && message["text"] == expected.as_str()
            })
            .then_some(0)
    };
    if wait_for_chat(&slot, 10, changed).await.is_some() {
        return Ok(json!({ "accepted": true }));
    }
    Err("Chưa xác nhận được tin đã sửa. Hãy kiểm tra trên Discord.".into())
}

/// Reads the pinned messages of a conversation by opening Discord's own pinned-messages popout in the account's page (nothing is changed on Discord).
pub async fn discord_personal_pins(slot: String, channel_id: String) -> Result<Value, String> {
    checked_slot(&slot)?;
    if !valid_snowflake(&channel_id) {
        return Err("Mã kênh không hợp lệ.".into());
    }
    if !SLOTS.snapshot(&slot).as_ref().is_some_and(signed_in) {
        return Err(SIGNED_OUT.into());
    }
    open_thread(&slot, &channel_id)?;
    wait_for_chat(&slot, 6, |chat| matching_count(chat, &channel_id, ""))
        .await
        .ok_or_else(|| "Chưa mở được đúng hội thoại.".to_owned())?;
    let requested = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0);
    page_eval(
        &slot,
        &format!("window.__luminaPins && window.__luminaPins('{channel_id}');"),
        "Không đọc được tin nhắn đã ghim.",
    )?;
    let loaded = |chat: &Value| -> Option<usize> {
        if chat["id"] != channel_id.as_str() {
            return None;
        }
        (chat["pins"]["at"].as_u64()? >= requested).then_some(0)
    };
    if wait_for_chat(&slot, 10, loaded).await.is_none() {
        return Err("Discord chưa trả về tin nhắn đã ghim.".into());
    }
    let items = SLOTS
        .snapshot(&slot)
        .map(|snapshot| snapshot["chat"]["pins"]["items"].clone())
        .unwrap_or(Value::Null);
    Ok(if items.is_array() { items } else { json!([]) })
}

/// Types a plain one-line message into the composer of the open conversation and presses Enter, exactly like the user would.
/// Sent only when the page shows the same text back; otherwise the composer is cleared and the user is told to check.
pub async fn discord_personal_send(
    slot: String,
    channel_id: String,
    text: String,
) -> Result<Value, String> {
    checked_slot(&slot)?;
    if !valid_snowflake(&channel_id) {
        return Err("Mã kênh không hợp lệ.".into());
    }
    let body = text.trim();
    if body.is_empty()
        || body.chars().count() > MAX_TEXT_CHARS
        || body.chars().any(char::is_control)
    {
        return Err("Tin nhắn phải là một dòng, tối đa 2000 ký tự.".into());
    }
    // A leading slash opens Discord's command picker, which would swallow Enter.
    if body.starts_with('/') {
        return Err(
            "Tin bắt đầu bằng dấu / là lệnh của Discord, Lumina không gửi loại này.".into(),
        );
    }
    require_live_browser(&slot)?;
    let literal = serde_json::to_string(body).map_err(|_| "Tin nhắn không hợp lệ.".to_owned())?;
    let path = channel_path(&slot, &channel_id);
    open_thread(&slot, &channel_id)?;
    let prior = wait_for_chat(&slot, 6, |chat| matching_count(chat, &channel_id, body))
        .await
        .ok_or_else(|| "Chưa mở được đúng hội thoại để gửi.".to_owned())?;
    let script = format!(
        r#"(async () => {{
  const path = '{path}', text = {literal};
  if (location.pathname !== path || !navigator.onLine) return;
  const boxes = [...document.querySelectorAll('form [role="textbox"][contenteditable="true"]')]
    .filter(el => el.getClientRects().length && !el.closest('[role="dialog"]'));
  if (boxes.length !== 1) return;
  const box = boxes[0];
  if (box.innerText.trim()) return;
  box.focus();
  if (!document.execCommand('insertText', false, text)) return;
  await new Promise(resolve => setTimeout(resolve, 150));
  if (!navigator.onLine || location.pathname !== path || box.innerText.trim() !== text) return;
  const key = (type) => box.dispatchEvent(new KeyboardEvent(type, {{ key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }}));
  key('keydown'); key('keypress'); key('keyup');
  setTimeout(() => window.__luminaScan?.(), 300);
}})();"#
    );
    page_eval(&slot, &script, "Không gửi được tin nhắn.")?;
    if wait_for_chat(&slot, 10, |chat| {
        matching_count(chat, &channel_id, body).filter(|count| *count > prior)
    })
    .await
    .is_some()
    {
        return Ok(json!({ "accepted": true }));
    }
    // Unconfirmed: leave no half-typed text behind that would block the next send.
    let cleanup = format!(
        r#"(() => {{
      if (location.pathname !== '{path}') return;
      const boxes = [...document.querySelectorAll('form [role="textbox"][contenteditable="true"]')].filter(el => el.getClientRects().length && !el.closest('[role="dialog"]'));
      if (boxes.length === 1 && boxes[0].innerText.trim()) {{ boxes[0].focus(); document.execCommand('selectAll'); document.execCommand('delete'); }}
    }})();"#
    );
    let _ = page_eval(&slot, &cleanup, "Không dọn được ô soạn tin.");
    Err("Discord chưa xác nhận. Kiểm tra cuộc trò chuyện trước khi gửi lại.".into())
}

/// Signs this account out: its browser is closed and its profile folder deleted. Other accounts are not touched.
pub async fn logout_discord_personal(slot: String) -> Result<(), String> {
    checked_slot(&slot)?;
    remove_slot(&slot).await
}

#[cfg(test)]
mod open_chat_tests {
    use super::*;

    fn snap(channel: &str, messages: Vec<Value>) -> Value {
        json!({ "chat": { "id": channel, "messages": messages } })
    }
    fn msg(id: &str, from: &str, text: &str, mine: bool) -> Value {
        json!({ "id": id, "fromName": from, "text": text, "self": mine })
    }

    #[test]
    fn new_message_in_open_discord_chat() {
        let prev = snap("5", vec![msg("100", "A", "hi", false)]);
        let got = new_incoming_in_open_chat(
            &prev,
            &snap(
                "5",
                vec![msg("100", "A", "hi", false), msg("101", "B", "yo", false)],
            ),
            "mentions",
            "all",
        );
        assert_eq!(got, Some(("5".into(), "B".into(), "yo".into())));
        assert_eq!(
            new_incoming_in_open_chat(
                &prev,
                &snap(
                    "5",
                    vec![msg("100", "A", "hi", false), msg("101", "Me", "ok", true)]
                ),
                "mentions",
                "all"
            ),
            None
        );
        assert_eq!(
            new_incoming_in_open_chat(
                &prev,
                &snap("6", vec![msg("101", "B", "yo", false)]),
                "mentions",
                "all"
            ),
            None
        );
        assert_eq!(
            new_incoming_in_open_chat(
                &prev,
                &snap(
                    "5",
                    vec![msg("90", "B", "old", false), msg("100", "A", "hi", false)]
                ),
                "mentions",
                "all"
            ),
            None
        );
        assert_eq!(
            new_incoming_in_open_chat(&prev, &prev.clone(), "mentions", "all"),
            None
        );
    }

    #[test]
    fn server_channel_needs_mention_or_all_messages() {
        let mut prev = snap("5", vec![msg("100", "A", "hi", false)]);
        prev["view"] = json!("guild");
        let mut next = snap(
            "5",
            vec![msg("100", "A", "hi", false), msg("101", "B", "yo", false)],
        );
        next["view"] = json!("guild");
        next["name"] = json!("Me");
        assert_eq!(
            new_incoming_in_open_chat(&prev, &next, "mentions", "all"),
            None
        );
        assert!(new_incoming_in_open_chat(&prev, &next, "all", "all").is_some());
        next["chat"]["messages"][1]["mentions"] = json!(["@me"]);
        assert!(new_incoming_in_open_chat(&prev, &next, "mentions", "all").is_some());
        assert!(new_incoming_in_open_chat(&prev, &next, "mentions", "all").is_some());
    }

    #[test]
    fn group_dm_follows_its_own_scope() {
        let mut prev = snap("5", vec![msg("100", "A", "hi", false)]);
        prev["threads"] = json!([{ "id": "5", "group": true }]);
        let mut next = snap(
            "5",
            vec![msg("100", "A", "hi", false), msg("101", "B", "yo", false)],
        );
        next["threads"] = json!([{ "id": "5", "group": true }]);
        next["name"] = json!("Me");
        assert!(new_incoming_in_open_chat(&prev, &next, "mentions", "all").is_some());
        assert_eq!(
            new_incoming_in_open_chat(&prev, &next, "all", "mentions"),
            None
        );
        next["chat"]["messages"][1]["mentions"] = json!(["@Me"]);
        assert!(new_incoming_in_open_chat(&prev, &next, "all", "mentions").is_some());
        next["threads"] = json!([{ "id": "5", "group": false }]);
        next["chat"]["messages"][1]["mentions"] = json!([]);
        assert!(new_incoming_in_open_chat(&prev, &next, "mentions", "mentions").is_some());
    }
}

#[cfg(test)]
mod channel_tests {
    use super::*;

    #[test]
    fn threads_keep_their_parent() {
        let list = json!([
            { "id": "11111", "name": "general", "depth": 0 },
            { "id": "22222", "name": "Khối vận hành", "depth": 1, "mentions": 2 },
            { "id": "33333", "name": "random", "depth": 0 },
            { "id": "44444", "name": "stage talk", "depth": 0, "thread": true },
            { "id": "55555", "name": "x", "depth": 1 },
            { "id": "bad", "name": "skip", "depth": 1 }
        ]);
        let got = parse_channels(&list);
        assert_eq!(got.len(), 5);
        assert_eq!(got[0].get("thread"), None);
        assert_eq!(got[1]["parentId"], "11111");
        assert_eq!(got[1]["thread"], true);
        assert_eq!(got[1]["mentions"], 2);
        assert_eq!(got[2].get("parentId"), None);
        assert_eq!(got[3]["thread"], true);
        assert_eq!(got[3].get("parentId"), None);
        assert_eq!(got[4]["parentId"], "44444");
    }
}
