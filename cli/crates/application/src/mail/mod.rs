//! Mail channel: IMAP (read) + SMTP (send) with an app password.
//! The password lives only in the OS keychain; the webview never receives it, nor any attachment bytes.
//! TLS (certificate + hostname verification) is mandatory, there is no plaintext fallback, and HTML bodies are
//! returned as plain strings for the webview to sanitize: native code never renders or fetches remote content.
pub mod avatar;
pub mod google;
use imap::{Client, Session};
use mailparse::{MailHeaderMap, ParsedMail};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{Read, Write},
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream, ToSocketAddrs},
    path::PathBuf,
    sync::Mutex,
    time::Duration,
};

const KEYCHAIN_SERVICE: &str = "lumina-veyra-mail";
const TIMEOUT: Duration = Duration::from_secs(15);
const MAX_MESSAGE_BYTES: u32 = 5 * 1024 * 1024;
const MAX_LIST: u32 = 50;
const MAX_SEND_BYTES: usize = 100 * 1024;
const MAX_ACCOUNTS: usize = 10;
const MAX_TEXT_CHARS: usize = 200_000;
const MAX_HTML_BYTES: usize = 1024 * 1024;
const SNIPPET_BYTES: u32 = 1024;
const SNIPPET_CHARS: usize = 140;
const MAX_PARTS: usize = 200;
const MAX_DEPTH: usize = 8;
static REGISTRY_LOCK: Mutex<()> = Mutex::new(());

const E_AUTH: &str = "Sai email hoặc mật khẩu ứng dụng. Hãy kiểm tra lại và dùng mật khẩu ứng dụng nếu nhà cung cấp yêu cầu.";
const E_TLS: &str = "Không thiết lập được kết nối TLS an toàn với máy chủ thư (chứng chỉ không hợp lệ hoặc máy chủ không hỗ trợ TLS).";
const E_TIMEOUT: &str = "Máy chủ thư không phản hồi kịp thời. Hãy thử lại.";
const E_NET: &str = "Không kết nối được máy chủ thư. Hãy kiểm tra mạng, địa chỉ máy chủ và cổng.";
const E_MAILBOX: &str = "Không mở được hộp thư đến.";
const E_PROTO: &str = "Máy chủ thư trả về dữ liệu không hợp lệ.";
const E_SMTP: &str = "Máy chủ SMTP từ chối thư hoặc xảy ra lỗi khi gửi.";
const E_KEYCHAIN: &str = "Không truy cập được kho khóa hệ điều hành.";

// ---------- validation (pure) ----------

fn has_control(s: &str) -> bool {
    s.chars().any(char::is_control)
}

/// Strict single-address check: no display names, no lists, no CR/LF or any control character (header injection).
pub fn valid_address(s: &str) -> bool {
    if s.is_empty() || s.len() > 254 || has_control(s) {
        return false;
    }
    let Some((local, domain)) = s.rsplit_once('@') else {
        return false;
    };
    if local.is_empty()
        || local.len() > 64
        || local.starts_with('.')
        || local.ends_with('.')
        || local.contains("..")
    {
        return false;
    }
    if !local
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b".!#$%&'*+/=?^_`{|}~-".contains(&b))
    {
        return false;
    }
    valid_domain(domain)
}

fn valid_domain(host: &str) -> bool {
    if host.is_empty() || host.len() > 253 || !host.contains('.') {
        return false;
    }
    let labels: Vec<&str> = host.split('.').collect();
    if labels.iter().any(|l| {
        l.is_empty()
            || l.len() > 63
            || l.starts_with('-')
            || l.ends_with('-')
            || !l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    }) {
        return false;
    }
    // Reject IP literals, including odd forms such as 0x7f.1 or 127.1: the last label of a real host is not numeric.
    labels.last().is_some_and(|l| {
        !l.bytes()
            .all(|b| b.is_ascii_digit() || b == b'x' || b == b'X')
            && host.parse::<IpAddr>().is_err()
    })
}

pub fn valid_host(host: &str) -> bool {
    valid_domain(host)
}

fn valid_message_id(id: &str) -> bool {
    id.len() >= 3
        && id.len() <= 998
        && id.starts_with('<')
        && id.ends_with('>')
        && !id.chars().any(|c| c.is_control() || c.is_whitespace())
        && id[1..id.len() - 1].find(['<', '>']).is_none()
}

fn clean(value: &str, max: usize) -> String {
    value
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(max)
        .collect()
}

/// Rejects addresses that must never be dialled by a mail client (loopback, private, link-local, ...).
pub fn ip_allowed(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => ipv4_allowed(v4),
        IpAddr::V6(v6) => ipv6_allowed(v6),
    }
}
fn ipv4_allowed(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    !(ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_documentation()
        || o[0] == 0
        || (o[0] == 100 && (64..128).contains(&o[1]))
        || (o[0] == 192 && o[1] == 0 && o[2] == 0)
        || (o[0] == 198 && (o[1] == 18 || o[1] == 19))
        || o[0] >= 240)
}
fn ipv6_allowed(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return ipv4_allowed(v4);
    }
    let s = ip.segments();
    !(ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || (s[0] & 0xfe00) == 0xfc00
        || (s[0] & 0xffc0) == 0xfe80
        || (s[0] == 0x2001 && s[1] == 0x0db8)
        || s[0] == 0x64 && s[1] == 0xff9b)
}

// ---------- subjects, ids, threading (pure) ----------

fn reply_counter_len(after: &str) -> usize {
    if !matches!(after.as_bytes().first(), Some(b'[') | Some(b'(')) {
        return 0;
    }
    let Some(end) = after.find([']', ')']) else {
        return 0;
    };
    if after[1..end].bytes().all(|b| b.is_ascii_digit()) {
        end + 1
    } else {
        0
    }
}

fn strip_reply_prefix(subject: &str) -> &str {
    let mut rest = subject.trim();
    loop {
        let lower = rest.to_ascii_lowercase();
        let mut stripped = false;
        for prefix in ["re", "fwd", "fw", "tr", "aw", "sv", "res"] {
            if let Some(after) = lower.strip_prefix(prefix) {
                let idx = prefix.len() + reply_counter_len(after);
                if lower[idx..].starts_with(':') {
                    rest = rest[idx + 1..].trim_start();
                    stripped = true;
                    break;
                }
            }
        }
        if !stripped {
            return rest;
        }
    }
}

/// Subject without reply/forward prefixes, whitespace collapsed (case preserved).
pub fn base_subject(subject: &str) -> String {
    clean(strip_reply_prefix(subject), 300)
}
/// Case-insensitive grouping key.
pub fn normalize_subject(subject: &str) -> String {
    base_subject(subject).to_lowercase()
}
pub fn reply_subject(subject: &str) -> String {
    let base = base_subject(subject);
    if base.is_empty() {
        "Re: (không có tiêu đề)".into()
    } else {
        format!("Re: {base}")
    }
}

fn valid_header_id(id: &str) -> bool {
    id.len() <= 998 && !id.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// Every `<id>` token of a Message-ID / In-Reply-To / References header, lowercased.
pub fn extract_ids(value: &str) -> Vec<String> {
    let mut ids = Vec::new();
    let mut rest = value;
    while let Some(start) = rest.find('<') {
        let Some(len) = rest[start..].find('>') else {
            break;
        };
        let id = &rest[start..start + len + 1];
        if valid_header_id(id) {
            ids.push(id.to_lowercase());
        }
        rest = &rest[start + len + 1..];
    }
    ids
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MessageRef {
    pub uid: u32,
    pub message_id: Option<String>,
    pub from_name: String,
    pub from_address: String,
    pub reply_to: String,
    pub timestamp: i64,
    #[serde(rename = "self")]
    pub is_self: bool,
}

#[derive(Clone, Debug)]
pub struct Header {
    pub uid: u32,
    pub message_id: Option<String>,
    pub refs: Vec<String>,
    pub subject: String,
    pub from_name: String,
    pub from_address: String,
    pub reply_to: String,
    pub timestamp: i64,
    pub snippet: String,
    pub unseen: bool,
    pub is_self: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub id: String,
    pub subject: String,
    pub name: String,
    pub snippet: String,
    pub timestamp: i64,
    pub unread: bool,
    pub messages: Vec<MessageRef>,
}

fn find(parent: &mut [usize], mut i: usize) -> usize {
    while parent[i] != i {
        parent[i] = parent[parent[i]];
        i = parent[i];
    }
    i
}

fn thread_keys(item: &Header) -> impl Iterator<Item = String> + '_ {
    let ids = item
        .message_id
        .iter()
        .chain(&item.refs)
        .map(|id| format!("id:{id}"));
    let subject = normalize_subject(&item.subject);
    ids.chain((!subject.is_empty()).then(|| format!("subject:{subject}")))
}

fn thread_parents(items: &[Header]) -> Vec<usize> {
    let mut parent: Vec<usize> = (0..items.len()).collect();
    let mut anchors: HashMap<String, usize> = HashMap::new();
    for (i, item) in items.iter().enumerate() {
        let keys = thread_keys(item);
        for key in keys {
            match anchors.get(&key) {
                Some(&j) => {
                    let (a, b) = (find(&mut parent, i), find(&mut parent, j));
                    if a != b {
                        parent[a] = b;
                    }
                }
                None => {
                    anchors.insert(key, i);
                }
            }
        }
    }
    parent
}

impl From<&Header> for MessageRef {
    fn from(h: &Header) -> Self {
        Self {
            uid: h.uid,
            message_id: h.message_id.clone(),
            from_name: h.from_name.clone(),
            from_address: h.from_address.clone(),
            reply_to: h.reply_to.clone(),
            timestamp: h.timestamp,
            is_self: h.is_self,
        }
    }
}

fn thread_summary(items: &[Header], mut members: Vec<usize>) -> Thread {
    members.sort_by_key(|&i| (items[i].timestamp, items[i].uid));
    let last = &items[*members.last().expect("nonempty thread")];
    let mut messages = Vec::with_capacity(members.len());
    let mut min_uid = last.uid;
    let mut unread = false;
    let mut title = "";
    for i in members {
        let h = &items[i];
        min_uid = min_uid.min(h.uid);
        unread |= h.unseen;
        if !h.is_self {
            title = if h.from_name.is_empty() {
                &h.from_address
            } else {
                &h.from_name
            };
        }
        messages.push(MessageRef::from(h));
    }
    let subject = base_subject(&last.subject);
    let name = match (title.is_empty(), subject.is_empty()) {
        (false, _) => title.to_owned(),
        (true, false) => subject.clone(),
        (true, true) => "(không có tiêu đề)".into(),
    };
    Thread {
        id: format!("t{min_uid}"),
        subject,
        name,
        snippet: last.snippet.clone(),
        timestamp: last.timestamp,
        unread,
        messages,
    }
}

/// Groups headers into threads by Message-ID / In-Reply-To / References, then by normalized subject.
pub fn group_threads(items: Vec<Header>) -> Vec<Thread> {
    let mut parent = thread_parents(&items);
    let mut groups: HashMap<usize, Vec<usize>> = HashMap::new();
    for i in 0..items.len() {
        let root = find(&mut parent, i);
        groups.entry(root).or_default().push(i);
    }
    let mut threads: Vec<_> = groups
        .into_values()
        .map(|members| thread_summary(&items, members))
        .collect();
    threads.sort_by(|a, b| b.timestamp.cmp(&a.timestamp).then_with(|| b.id.cmp(&a.id)));
    threads
}

// ---------- MIME parsing (pure) ----------

#[derive(Debug, Serialize, Default, PartialEq)]
pub struct Attachment {
    pub name: String,
    pub size: usize,
}

#[derive(Debug, Default)]
pub struct Bodies {
    pub text: Option<String>,
    pub html: Option<String>,
    pub attachments: Vec<Attachment>,
    cids: HashMap<String, String>,
    cid_bytes: usize,
}

const MAX_CID_IMAGE_BYTES: usize = 1024 * 1024;
const MAX_CID_TOTAL_BYTES: usize = 4 * 1024 * 1024;
/// Raster formats only: SVG can carry script/links, so it is never inlined.
const INLINE_IMAGE_TYPES: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/// Embedded image referenced from the HTML as `cid:<Content-ID>`: kept as a data URL (size-limited) instead of an attachment.
fn collect_cid_image(part: &ParsedMail, mime: &str, out: &mut Bodies) -> bool {
    if !INLINE_IMAGE_TYPES.contains(&mime) {
        return false;
    }
    let Some(id) = part.headers.get_first_value("Content-ID") else {
        return false;
    };
    let id = id
        .trim()
        .trim_start_matches('<')
        .trim_end_matches('>')
        .trim()
        .to_ascii_lowercase();
    if id.is_empty() || id.len() > 300 || has_control(&id) {
        return false;
    }
    let Ok(bytes) = part.get_body_raw() else {
        return false;
    };
    if bytes.is_empty()
        || bytes.len() > MAX_CID_IMAGE_BYTES
        || out.cid_bytes + bytes.len() > MAX_CID_TOTAL_BYTES
        || out.cids.len() >= 100
    {
        return false;
    }
    use base64::Engine;
    out.cid_bytes += bytes.len();
    out.cids.insert(
        id,
        format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ),
    );
    true
}

fn cid_reference_end(html: &str, id_start: usize) -> usize {
    html[id_start..]
        .find(|c: char| {
            matches!(
                c,
                '"' | '\'' | '(' | ')' | '<' | '>' | ' ' | '\t' | '\r' | '\n'
            )
        })
        .map(|e| id_start + e)
        .unwrap_or(html.len())
}

/// Replaces `cid:` references with the matching embedded image data URL; unknown ids stay as `cid:` (the webview drops them).
pub fn inline_cid_images(html: &str, cids: &HashMap<String, String>) -> String {
    if cids.is_empty() {
        return html.to_owned();
    }
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len());
    let mut i = 0;
    while let Some(p) = lower[i..].find("cid:") {
        let start = i + p;
        let id_start = start + 4;
        let id_end = cid_reference_end(html, id_start);
        out.push_str(&html[i..start]);
        match cids.get(&html[id_start..id_end].to_ascii_lowercase()) {
            Some(url) => out.push_str(url),
            None => out.push_str(&html[start..id_end]),
        }
        i = id_end;
    }
    out.push_str(&html[i..]);
    out
}

fn walk(part: &ParsedMail, out: &mut Bodies, depth: usize, count: &mut usize) {
    *count += 1;
    if *count > MAX_PARTS || depth > MAX_DEPTH {
        return;
    }
    let mime = part.ctype.mimetype.to_ascii_lowercase();
    if mime.starts_with("multipart/") {
        for sub in &part.subparts {
            walk(sub, out, depth + 1, count);
        }
        return;
    }
    if collect_cid_image(part, &mime, out) {
        return;
    }
    collect_body(part, &mime, out);
}

fn collect_body(part: &ParsedMail, mime: &str, out: &mut Bodies) {
    let disposition = part.get_content_disposition();
    let filename = disposition
        .params
        .get("filename")
        .or_else(|| part.ctype.params.get("name"))
        .map(|n| clean(n, 200))
        .filter(|n| !n.is_empty());
    let attached = matches!(
        disposition.disposition,
        mailparse::DispositionType::Attachment
    ) || filename.is_some();
    if !attached && (mime == "text/plain" || mime == "text/html") {
        let Ok(body) = part.get_body() else { return };
        if mime == "text/plain" && out.text.is_none() {
            out.text = Some(body.chars().take(MAX_TEXT_CHARS).collect());
        }
        if mime == "text/html" && out.html.is_none() && body.len() <= MAX_HTML_BYTES {
            out.html = Some(body);
        }
    } else if attached && out.attachments.len() < 50 {
        let size = part.get_body_raw().map(|b| b.len()).unwrap_or(0);
        out.attachments.push(Attachment {
            name: filename.unwrap_or_else(|| "tệp đính kèm".into()),
            size,
        });
    }
}

pub fn parse_bodies(raw: &[u8]) -> Result<Bodies, String> {
    let parsed = mailparse::parse_mail(raw).map_err(|_| E_PROTO.to_owned())?;
    let mut out = Bodies::default();
    let mut count = 0;
    walk(&parsed, &mut out, 0, &mut count);
    if out.text.is_none() {
        out.text = out.html.as_deref().map(html_to_text);
    }
    if let Some(html) = out.html.take() {
        out.html = Some(inline_cid_images(&html, &out.cids));
    }
    Ok(out)
}

fn hidden_tag_name(lower: &str, i: usize) -> Option<&'static str> {
    const HIDDEN: [&str; 6] = ["script", "style", "head", "title", "noscript", "template"];
    // The name must end at the tag name ("head" is not "header").
    HIDDEN
        .iter()
        .find(|name| {
            lower[i + 1..].starts_with(**name)
                && !lower
                    .as_bytes()
                    .get(i + 1 + name.len())
                    .is_some_and(u8::is_ascii_alphanumeric)
        })
        .copied()
}

fn after_html_tag(html: &str, lower: &str, i: usize) -> Option<usize> {
    let hidden = hidden_tag_name(lower, i);
    let from = match hidden {
        Some(name) => match lower[i..].find(&format!("</{name}")) {
            Some(end) => i + end,
            None => return None,
        },
        None => i,
    };
    html[from..].find('>').map(|end| from + end + 1)
}

/// Crude tag stripper used only for previews/plain fallback; the HTML itself is sanitized in the webview.
/// Comments (also the "<!--[if mso]>…<![endif]-->" blocks), and the elements that hold no readable text (style, script, head, title…) are dropped together with what is inside them.
pub fn html_to_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len() / 2);
    let lower = html.to_ascii_lowercase();
    let bytes = html.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'<' {
            let ch = html[i..].chars().next().unwrap_or(' ');
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }
        out.push(' ');
        if lower[i..].starts_with("<!--") {
            i = lower[i..]
                .find("-->")
                .map_or(bytes.len(), |end| i + end + 3);
            continue;
        }
        let Some(next) = after_html_tag(html, &lower, i) else {
            break;
        };
        i = next;
    }
    normalize_html_preview(&out)
}

fn normalize_html_preview(out: &str) -> String {
    let decoded = out
        .replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&");
    decoded
        .lines()
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
        .chars()
        .take(MAX_TEXT_CHARS)
        .collect()
}

struct Sender {
    name: String,
    address: String,
}

fn parse_sender(headers: &[mailparse::MailHeader], name: &str) -> Sender {
    let list = headers
        .iter()
        .find(|h| h.get_key_ref().eq_ignore_ascii_case(name))
        .and_then(|h| mailparse::addrparse_header(h).ok());
    match list.and_then(|l| l.extract_single_info()) {
        Some(info) => Sender {
            name: clean(info.display_name.as_deref().unwrap_or(""), 120),
            address: clean(&info.addr, 254).to_lowercase(),
        },
        None => Sender {
            name: String::new(),
            address: String::new(),
        },
    }
}

/// Builds a header record from the raw RFC 822 header block (and an optional truncated body for the snippet).
pub fn header_from_raw(
    uid: u32,
    header: &[u8],
    partial_body: Option<&[u8]>,
    fallback_ts_ms: i64,
    unseen: bool,
    account: &str,
) -> Header {
    let (headers, _) = mailparse::parse_headers(header).unwrap_or((Vec::new(), 0));
    let value = |k: &str| headers.get_first_value(k).unwrap_or_default();
    let from = parse_sender(&headers, "From");
    let reply = parse_sender(&headers, "Reply-To");
    let mut refs = extract_ids(&value("References"));
    refs.extend(extract_ids(&value("In-Reply-To")));
    let message_id = extract_ids(&value("Message-ID")).into_iter().next();
    let timestamp = mailparse::dateparse(&value("Date"))
        .ok()
        .map(|s| s * 1000)
        .filter(|t| *t > 0)
        .unwrap_or(fallback_ts_ms);
    let snippet = partial_body
        .map(|b| {
            let mut raw = header.to_vec();
            if !raw.ends_with(b"\r\n\r\n") && !raw.ends_with(b"\n\n") {
                raw.extend_from_slice(b"\r\n");
            }
            raw.extend_from_slice(b);
            snippet_of(&raw)
        })
        .unwrap_or_default();
    Header {
        uid,
        message_id,
        refs,
        subject: clean(&value("Subject"), 300),
        is_self: from.address == account.to_lowercase(),
        reply_to: if reply.address.is_empty() {
            from.address.clone()
        } else {
            reply.address
        },
        from_name: from.name,
        from_address: from.address,
        timestamp,
        snippet,
        unseen,
    }
}

fn snippet_of(raw: &[u8]) -> String {
    let Ok(bodies) = parse_bodies(raw) else {
        return String::new();
    };
    clean(&bodies.text.unwrap_or_default(), SNIPPET_CHARS)
}

// ---------- settings, registry, keychain ----------

#[derive(Clone, Serialize, serde::Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub email: String,
    pub imap_host: String,
    pub imap_port: u16,
    pub smtp_host: String,
    pub smtp_port: u16,
    #[serde(default)]
    pub provider: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub picture: String,
}

impl Settings {
    fn is_google(&self) -> bool {
        self.provider == "google"
    }
}

fn validate_settings(s: &Settings) -> Result<(), String> {
    if !valid_address(&s.email) {
        return Err("Địa chỉ email không hợp lệ.".into());
    }
    if !valid_host(&s.imap_host) {
        return Err("Máy chủ IMAP không hợp lệ (cần tên miền, không dùng địa chỉ IP).".into());
    }
    if !valid_host(&s.smtp_host) {
        return Err("Máy chủ SMTP không hợp lệ (cần tên miền, không dùng địa chỉ IP).".into());
    }
    if s.imap_port == 0 || s.smtp_port == 0 {
        return Err("Cổng không hợp lệ.".into());
    }
    Ok(())
}

fn validate_password(p: &str) -> Result<(), String> {
    if p.is_empty() || p.len() > 256 || has_control(p) {
        return Err("Mật khẩu không hợp lệ.".into());
    }
    Ok(())
}

fn keychain_entry(email: &str) -> Result<lumina_auth::keyring::Entry, String> {
    if !valid_address(email) {
        return Err("Tài khoản mail không hợp lệ.".into());
    }
    lumina_auth::keyring::Entry::new(KEYCHAIN_SERVICE, email).map_err(|_| E_KEYCHAIN.to_owned())
}

/// Same directory the desktop app used (its Tauri app data dir), so existing accounts stay connected.
fn registry_path() -> Result<PathBuf, String> {
    let root = dirs::data_dir()
        .ok_or_else(|| "Không tìm được thư mục dữ liệu.".to_owned())?
        .join("app.luminaveyra.desktop");
    Ok(crate::zalo::cache::prepare_authority_dir(&root)?.join("mail-accounts.json"))
}

fn read_registry(path: &PathBuf) -> Result<Vec<Settings>, String> {
    match std::fs::read(path) {
        Ok(bytes) if bytes.len() <= 256 * 1024 => {
            Ok(serde_json::from_slice::<Vec<Settings>>(&bytes)
                .map(|v| {
                    v.into_iter()
                        .filter(|s| validate_settings(s).is_ok())
                        .collect()
                })
                .unwrap_or_default())
        }
        Ok(_) => Err("Danh sách tài khoản mail đã lưu không hợp lệ.".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(_) => Err("Không đọc được danh sách tài khoản mail.".into()),
    }
}

fn write_registry(path: &PathBuf, accounts: &[Settings]) -> Result<(), String> {
    let bytes = serde_json::to_vec(accounts)
        .map_err(|_| "Không lưu được danh sách tài khoản mail.".to_owned())?;
    let temp = path.with_extension("json.tmp");
    #[cfg(unix)]
    let written = {
        use std::os::unix::fs::OpenOptionsExt;
        std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&temp)
            .and_then(|mut f| f.write_all(&bytes))
    };
    #[cfg(not(unix))]
    let written = std::fs::write(&temp, &bytes);
    written
        .and_then(|_| std::fs::rename(&temp, path))
        .map_err(|_| "Không lưu được danh sách tài khoản mail.".to_owned())
}

fn load_account(account: &str) -> Result<Settings, String> {
    let path = registry_path()?;
    let _guard = REGISTRY_LOCK
        .lock()
        .map_err(|_| "Không đọc được danh sách tài khoản mail.".to_owned())?;
    read_registry(&path)?
        .into_iter()
        .find(|s| s.email.eq_ignore_ascii_case(account))
        .ok_or_else(|| "Không tìm thấy tài khoản mail.".to_owned())
}

fn load_password(email: &str) -> Result<String, String> {
    match keychain_entry(email)?.get_password() {
        Ok(p) => Ok(p),
        Err(keyring::Error::NoEntry) => {
            Err("Chưa lưu mật khẩu cho tài khoản này. Hãy kết nối lại.".into())
        }
        Err(_) => Err(E_KEYCHAIN.into()),
    }
}

/// What IMAP/SMTP authenticate with: the app password, or a fresh Google access token for a Google account.
fn credential(s: &Settings) -> Result<String, String> {
    if s.is_google() {
        crate::mail::google::access_token(&s.email)
    } else {
        load_password(&s.email)
    }
}

// ---------- network ----------

type Tls = rustls_connector::TlsStream<TcpStream>;

fn is_timeout(e: &std::io::Error) -> bool {
    matches!(
        e.kind(),
        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
    )
}

/// Resolves the host and keeps only public addresses so a hostname cannot be used to reach the local network.
fn resolve_public(host: &str, port: u16) -> Result<Vec<SocketAddr>, String> {
    if !valid_host(host) {
        return Err("Máy chủ thư không hợp lệ.".into());
    }
    let addrs: Vec<SocketAddr> = (host, port)
        .to_socket_addrs()
        .map_err(|_| E_NET.to_owned())?
        .filter(|a| ip_allowed(a.ip()))
        .collect();
    if addrs.is_empty() {
        Err("Máy chủ thư phân giải về địa chỉ không được phép.".into())
    } else {
        Ok(addrs)
    }
}

fn open_tcp(host: &str, port: u16) -> Result<TcpStream, String> {
    let mut last = E_NET.to_owned();
    for addr in resolve_public(host, port)? {
        match TcpStream::connect_timeout(&addr, TIMEOUT) {
            Ok(stream) => {
                stream
                    .set_read_timeout(Some(TIMEOUT))
                    .and_then(|_| stream.set_write_timeout(Some(TIMEOUT)))
                    .map_err(|_| E_NET.to_owned())?;
                return Ok(stream);
            }
            Err(e) => {
                last = if is_timeout(&e) {
                    E_TIMEOUT.into()
                } else {
                    E_NET.into()
                }
            }
        }
    }
    Err(last)
}

#[derive(Clone, Copy, PartialEq)]
enum Phase {
    Login,
    Mailbox,
    Fetch,
}

impl Phase {
    fn rejected_message(self) -> String {
        match self {
            Phase::Login => E_AUTH.into(),
            Phase::Mailbox => E_MAILBOX.into(),
            Phase::Fetch => "Không tìm thấy thư hoặc máy chủ từ chối yêu cầu.".into(),
        }
    }
}

fn map_imap(e: imap::Error, phase: Phase) -> String {
    match e {
        imap::Error::Io(io) if is_timeout(&io) => E_TIMEOUT.into(),
        imap::Error::Io(_) | imap::Error::ConnectionLost | imap::Error::Bye(_) => E_NET.into(),
        imap::Error::No(_) | imap::Error::Bad(_) => phase.rejected_message(),
        _ => E_PROTO.into(),
    }
}

fn open_imap(s: &Settings, password: &str) -> Result<Session<Tls>, String> {
    let tcp = open_tcp(&s.imap_host, s.imap_port)?;
    // Loading the system certificates is slow; do it once and reuse the connector for every connection.
    static CONNECTOR: std::sync::OnceLock<rustls_connector::RustlsConnector> =
        std::sync::OnceLock::new();
    let connector = match CONNECTOR.get() {
        Some(c) => c.clone(),
        None => {
            let c = rustls_connector::RustlsConnector::new_with_native_certs()
                .map_err(|_| E_TLS.to_owned())?;
            let _ = CONNECTOR.set(c.clone());
            c
        }
    };
    let tls = connector.connect(&s.imap_host, tcp).map_err(|e| match e {
        rustls_connector::HandshakeError::Failure(io) if is_timeout(&io) => E_TIMEOUT.to_owned(),
        _ => E_TLS.to_owned(),
    })?;
    if s.is_google() {
        return login_xoauth2(tls, &s.email, password);
    }
    login(tls, &s.email, password)
}

struct XOauth2(String);
impl imap::Authenticator for XOauth2 {
    type Response = String;
    fn process(&self, _challenge: &[u8]) -> Self::Response {
        self.0.clone()
    }
}

fn login_xoauth2<T: Read + Write>(
    stream: T,
    user: &str,
    token: &str,
) -> Result<Session<T>, String> {
    let mut client = Client::new(stream);
    client
        .read_greeting()
        .map_err(|e| map_imap(e, Phase::Login))?;
    client
        .authenticate(
            "XOAUTH2",
            &XOauth2(crate::mail::google::xoauth2(user, token)),
        )
        .map_err(|(e, _)| map_imap(e, Phase::Login))
}

fn login<T: Read + Write>(stream: T, user: &str, password: &str) -> Result<Session<T>, String> {
    let mut client = Client::new(stream);
    client
        .read_greeting()
        .map_err(|e| map_imap(e, Phase::Login))?;
    client
        .login(user, password)
        .map_err(|(e, _)| map_imap(e, Phase::Login))
}

/// The real mailbox name of a folder. Servers mark them with special-use attributes (\\Sent, \\Drafts, \\Junk, \\Trash); names differ by language, so the attribute wins and a name guess is the fallback.
/// Folder names do not change between connections: the LIST round trip is made once per account and folder.
static MAILBOXES: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

fn resolve_mailbox<T: Read + Write>(
    session: &mut Session<T>,
    account: &str,
    folder: &str,
) -> Result<String, String> {
    let cache_key = format!("{account}|{folder}");
    if let Some(name) = MAILBOXES
        .lock()
        .ok()
        .and_then(|c| c.as_ref().and_then(|m| m.get(&cache_key).cloned()))
    {
        return Ok(name);
    }
    let name = resolve_mailbox_uncached(session, folder)?;
    if let Ok(mut cache) = MAILBOXES.lock() {
        cache
            .get_or_insert_with(HashMap::new)
            .insert(cache_key, name.clone());
    }
    Ok(name)
}

fn resolve_mailbox_uncached<T: Read + Write>(
    session: &mut Session<T>,
    folder: &str,
) -> Result<String, String> {
    if folder == "inbox" {
        return Ok("INBOX".into());
    }
    const FOLDERS: &[(&str, &str, &[&str])] = &[
        (
            "sent",
            "sent",
            &["sent mail", "sent items", "sent", "đã gửi"],
        ),
        ("drafts", "drafts", &["drafts", "draft", "thư nháp"]),
        ("spam", "junk", &["spam", "junk", "junk email", "thư rác"]),
        (
            "trash",
            "trash",
            &["trash", "bin", "deleted items", "thùng rác"],
        ),
    ];
    let (_, attribute, guesses) = FOLDERS
        .iter()
        .find(|(key, _, _)| *key == folder)
        .ok_or("Thư mục không hợp lệ.")?;
    let names = session
        .list(Some(""), Some("*"))
        .map_err(|e| map_imap(e, Phase::Mailbox))?;
    let all: Vec<(String, String)> = names
        .iter()
        .map(|n| {
            (
                n.name().to_owned(),
                n.attributes()
                    .iter()
                    .map(|a| format!("{a:?}"))
                    .collect::<Vec<_>>()
                    .join(" ")
                    .to_lowercase(),
            )
        })
        .collect();
    select_mailbox(&all, attribute, guesses)
}

fn select_mailbox(
    all: &[(String, String)],
    attribute: &str,
    guesses: &[&str],
) -> Result<String, String> {
    let flag = format!("\\{attribute}");
    if let Some((name, _)) = all
        .iter()
        .find(|(_, attributes)| attributes.contains(&flag))
    {
        return Ok(name.clone());
    }
    let leaf = |name: &str| {
        name.rsplit(['/', '.'])
            .next()
            .unwrap_or(name)
            .to_lowercase()
    };
    all.iter()
        .find(|(name, _)| guesses.contains(&leaf(name).as_str()))
        .map(|(name, _)| name.clone())
        .ok_or_else(|| "Tài khoản này không có thư mục đó.".to_owned())
}

/// Latest `limit` INBOX headers with a short snippet, read-only (EXAMINE, BODY.PEEK).
fn fetch_headers<T: Read + Write>(
    session: &mut Session<T>,
    limit: u32,
    account: &str,
    folder: &str,
) -> Result<Vec<Header>, String> {
    let name = resolve_mailbox(session, account, folder)?;
    let mailbox = session
        .examine(&name)
        .map_err(|e| map_imap(e, Phase::Mailbox))?;
    if mailbox.exists == 0 {
        return Ok(vec![]);
    }
    let start = mailbox
        .exists
        .saturating_sub(limit.clamp(1, MAX_LIST) - 1)
        .max(1);
    let query =
        format!("(UID FLAGS INTERNALDATE BODY.PEEK[HEADER] BODY.PEEK[TEXT]<0.{SNIPPET_BYTES}>)");
    let fetches = session
        .fetch(format!("{start}:{}", mailbox.exists), query)
        .map_err(|e| map_imap(e, Phase::Fetch))?;
    let mut out = Vec::new();
    for f in fetches.iter() {
        let (Some(uid), Some(header)) = (f.uid, f.header()) else {
            continue;
        };
        let ts = f.internal_date().map(|d| d.timestamp_millis()).unwrap_or(0);
        out.push(header_from_raw(
            uid,
            header,
            f.text(),
            ts,
            !f.flags()
                .iter()
                .any(|fl| matches!(fl, imap::types::Flag::Seen)),
            account,
        ));
    }
    Ok(out)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchedMail {
    uid: u32,
    message_id: Option<String>,
    from_name: String,
    from_address: String,
    to: String,
    subject: String,
    timestamp: i64,
    text: String,
    html: Option<String>,
    attachments: Vec<Attachment>,
    #[serde(rename = "self")]
    is_self: bool,
}

fn fetch_message<T: Read + Write>(
    session: &mut Session<T>,
    uid: u32,
    account: &str,
    folder: &str,
) -> Result<FetchedMail, String> {
    let name = resolve_mailbox(session, account, folder)?;
    // SELECT (not EXAMINE) so the message can be marked as read once it was opened.
    session
        .select(&name)
        .map_err(|e| map_imap(e, Phase::Mailbox))?;
    let sized = session
        .uid_fetch(uid.to_string(), "(UID RFC822.SIZE)")
        .map_err(|e| map_imap(e, Phase::Fetch))?;
    let size = sized
        .iter()
        .find_map(|f| f.size)
        .ok_or_else(|| "Không tìm thấy thư.".to_owned())?;
    if size > MAX_MESSAGE_BYTES {
        return Err("Thư quá lớn (trên 5 MB), không thể tải.".into());
    }
    let fetches = session
        .uid_fetch(uid.to_string(), "(UID BODY.PEEK[])")
        .map_err(|e| map_imap(e, Phase::Fetch))?;
    let raw = fetches
        .iter()
        .find_map(|f| f.body())
        .ok_or_else(|| "Không tìm thấy thư.".to_owned())?;
    let mail = parse_message(uid, raw, account)?;
    // Best effort: failing to flag the message as read must not hide a message that was fetched correctly.
    let _ = session.uid_store(uid.to_string(), "+FLAGS (\\Seen)");
    Ok(mail)
}

/// Several messages of one folder over one connection: one SELECT, one size check, one body fetch, one \\Seen update.
/// Messages over the size limit are left out; the caller shows a placeholder for them.
fn fetch_messages<T: Read + Write>(
    session: &mut Session<T>,
    uids: &[u32],
    account: &str,
    folder: &str,
) -> Result<Vec<FetchedMail>, String> {
    let name = resolve_mailbox(session, account, folder)?;
    session
        .select(&name)
        .map_err(|e| map_imap(e, Phase::Mailbox))?;
    let set = |ids: &[u32]| ids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    let sized = session
        .uid_fetch(set(uids), "(UID RFC822.SIZE)")
        .map_err(|e| map_imap(e, Phase::Fetch))?;
    let small: Vec<u32> = sized
        .iter()
        .filter_map(|f| match (f.uid, f.size) {
            (Some(uid), Some(size)) if size <= MAX_MESSAGE_BYTES => Some(uid),
            _ => None,
        })
        .collect();
    if small.is_empty() {
        return Ok(vec![]);
    }
    let fetches = session
        .uid_fetch(set(&small), "(UID BODY.PEEK[])")
        .map_err(|e| map_imap(e, Phase::Fetch))?;
    let mut out = Vec::new();
    for f in fetches.iter() {
        if let (Some(uid), Some(raw)) = (f.uid, f.body()) {
            if let Ok(mail) = parse_message(uid, raw, account) {
                out.push(mail);
            }
        }
    }
    // Best effort, like for a single message.
    let _ = session.uid_store(set(&small), "+FLAGS (\\Seen)");
    Ok(out)
}

pub fn parse_message(uid: u32, raw: &[u8], account: &str) -> Result<FetchedMail, String> {
    let (headers, _) = mailparse::parse_headers(raw).map_err(|_| E_PROTO.to_owned())?;
    let from = parse_sender(&headers, "From");
    let to = parse_sender(&headers, "To");
    let value = |k: &str| headers.get_first_value(k).unwrap_or_default();
    let bodies = parse_bodies(raw)?;
    Ok(FetchedMail {
        uid,
        message_id: extract_ids(&value("Message-ID")).into_iter().next(),
        is_self: from.address == account.to_lowercase(),
        from_name: from.name,
        from_address: from.address,
        to: to.address,
        subject: clean(&value("Subject"), 300),
        timestamp: mailparse::dateparse(&value("Date"))
            .ok()
            .map(|s| s * 1000)
            .unwrap_or(0),
        text: bodies.text.unwrap_or_default(),
        html: bodies.html,
        attachments: bodies.attachments,
    })
}

fn map_smtp(e: &lettre::transport::smtp::Error, connecting: bool) -> String {
    if e.is_timeout_like() {
        return E_TIMEOUT.into();
    }
    if e.is_tls() {
        return E_TLS.into();
    }
    if e.is_permanent() || e.is_transient() {
        return if connecting {
            E_AUTH.into()
        } else {
            E_SMTP.into()
        };
    }
    E_NET.into()
}

trait TimeoutLike {
    fn is_timeout_like(&self) -> bool;
}
impl TimeoutLike for lettre::transport::smtp::Error {
    fn is_timeout_like(&self) -> bool {
        std::error::Error::source(self)
            .and_then(|s| s.downcast_ref::<std::io::Error>())
            .is_some_and(is_timeout)
    }
}

fn smtp_transport(s: &Settings, password: &str) -> Result<lettre::SmtpTransport, String> {
    use lettre::{transport::smtp::authentication::Credentials, SmtpTransport};
    resolve_public(&s.smtp_host, s.smtp_port)?; // refuse hosts that resolve to private/loopback addresses
    let builder = if s.smtp_port == 465 {
        SmtpTransport::relay(&s.smtp_host)
    } else {
        SmtpTransport::starttls_relay(&s.smtp_host)
    }
    .map_err(|_| E_TLS.to_owned())?;
    let builder = builder
        .port(s.smtp_port)
        .timeout(Some(TIMEOUT))
        .credentials(Credentials::new(s.email.clone(), password.to_owned()));
    let builder = if s.is_google() {
        builder.authentication(vec![
            lettre::transport::smtp::authentication::Mechanism::Xoauth2,
        ])
    } else {
        builder
    };
    Ok(builder.build())
}

/// Recipients beyond the main `to` address (new mail: several To, Cc, Bcc).
#[derive(Clone, Copy)]
pub struct Extra<'a> {
    pub to: &'a [String],
    pub cc: &'a [String],
    pub bcc: &'a [String],
}
pub const NO_EXTRA: Extra<'static> = Extra {
    to: &[],
    cc: &[],
    bcc: &[],
};
const MAX_RECIPIENTS: usize = 50;

pub struct Outgoing<'a> {
    pub from: &'a str,
    pub to: &'a str,
    pub subject: &'a str,
    pub text: &'a str,
    pub html: Option<&'a str>,
    pub in_reply_to: Option<&'a str>,
    pub extra: Extra<'a>,
}

/// Keeps a small set of formatting tags (bold, italic, underline, lists, quotes, links with http/https/mailto) from the composer's HTML.
/// Everything else is dropped; script and style are dropped with their content.
fn append_safe_tag(tag: &str, skip_until: &mut Option<&'static str>, out: &mut String) {
    const KEEP: [&str; 14] = [
        "b",
        "strong",
        "i",
        "em",
        "u",
        "s",
        "p",
        "br",
        "ul",
        "ol",
        "li",
        "blockquote",
        "a",
        "div",
    ];
    let closing = tag.starts_with('/');
    let name: String = tag
        .trim_start_matches('/')
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_ascii_lowercase();
    if let Some(until) = *skip_until {
        if closing && name == until {
            *skip_until = None;
        }
        return;
    }
    if (name == "script" || name == "style") && !closing {
        *skip_until = Some(if name == "script" { "script" } else { "style" });
        return;
    }
    if !KEEP.contains(&name.as_str()) {
        return;
    }
    write_safe_tag(tag, &name, closing, out);
}

fn write_safe_tag(tag: &str, name: &str, closing: bool, out: &mut String) {
    let tag_name = if name == "div" { "p" } else { name };
    if closing {
        out.push_str(&format!("</{tag_name}>"));
    } else if name == "a" {
        match attribute(tag, "href").filter(|h| safe_link(h)) {
            Some(href) => out.push_str(&format!("<a href=\"{}\">", href.replace('"', "&quot;"))),
            None => out.push_str("<a>"),
        }
    } else {
        out.push_str(&format!("<{tag_name}>"));
    }
}

pub fn sanitize_outgoing_html(html: &str) -> String {
    let (mut out, mut rest) = (String::new(), html);
    let mut skip_until: Option<&str> = None;
    while let Some(open) = rest.find('<') {
        if skip_until.is_none() {
            out.push_str(&rest[..open]);
        }
        let tail = &rest[open + 1..];
        let Some(close) = tag_end(tail) else {
            rest = "";
            break;
        };
        let tag = &tail[..close];
        rest = &tail[close + 1..];
        append_safe_tag(tag, &mut skip_until, &mut out);
    }
    if skip_until.is_none() {
        out.push_str(rest);
    }
    out
}

/// End of the tag that starts right after '<', honouring quoted attribute values.
fn tag_end(tail: &str) -> Option<usize> {
    let mut quote: Option<char> = None;
    for (i, c) in tail.char_indices() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (None, '"' | '\'') => quote = Some(c),
            (None, '>') => return Some(i),
            _ => {}
        }
    }
    None
}

fn attribute(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let start = lower.find(&format!("{name}="))? + name.len() + 1;
    let value = &tag[start..];
    let (quote, body) = match value.chars().next()? {
        q @ ('"' | '\'') => (Some(q), &value[1..]),
        _ => (None, value),
    };
    let end = match quote {
        Some(q) => body.find(q)?,
        None => body.find(char::is_whitespace).unwrap_or(body.len()),
    };
    Some(body[..end].trim().to_owned())
}

fn safe_link(href: &str) -> bool {
    let lower = href.to_ascii_lowercase();
    !href.chars().any(|c| c.is_control() || c == '<' || c == '>')
        && ["http://", "https://", "mailto:"]
            .iter()
            .any(|p| lower.starts_with(p))
}

/// Validates and builds the message; nothing user supplied is ever concatenated into a raw header.
#[cfg(test)]
pub fn build_message(o: &Outgoing) -> Result<lettre::Message, String> {
    build_message_with(o, &[])
}

/// A file the user attached in the composer; `data` is standard base64.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutgoingAttachment {
    pub name: String,
    pub mime: String,
    pub data: String,
}

const MAX_ATTACHMENTS: usize = 10;
const MAX_ATTACHMENT_TOTAL: usize = 20 * 1024 * 1024;

/// Drops any path, control characters (CR/LF included) and quotes, and caps the length while keeping the extension.
fn safe_filename(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '"' | '<' | '>' | ':' | '*' | '?' | '|'))
        .collect();
    let cleaned = cleaned.trim().trim_start_matches('.').to_owned();
    if cleaned.is_empty() {
        return "tep-dinh-kem".into();
    }
    if cleaned.chars().count() <= 120 {
        return cleaned;
    }
    match cleaned
        .rfind('.')
        .filter(|i| cleaned[*i..].chars().count() <= 12)
    {
        Some(i) => {
            let ext = &cleaned[i..];
            let stem: String = cleaned[..i]
                .chars()
                .take(120 - ext.chars().count())
                .collect();
            format!("{stem}{ext}")
        }
        None => cleaned.chars().take(120).collect(),
    }
}

fn build_attachment_part(
    a: &OutgoingAttachment,
    budget: &mut usize,
) -> Result<lettre::message::SinglePart, String> {
    use base64::Engine;
    let name = safe_filename(&a.name);
    // Reject before decoding so an oversized payload never allocates.
    let estimate = a.data.len() / 4 * 3;
    if estimate > *budget + 3 {
        return Err("Tổng dung lượng tệp đính kèm vượt quá 20 MB.".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(a.data.trim())
        .map_err(|_| format!("Tệp đính kèm \"{}\" không hợp lệ.", name))?;
    if bytes.len() > *budget {
        return Err("Tổng dung lượng tệp đính kèm vượt quá 20 MB.".into());
    }
    *budget -= bytes.len();
    let mime = a.mime.trim();
    let content_type = if mime.is_empty() || has_control(mime) {
        None
    } else {
        lettre::message::header::ContentType::parse(mime).ok()
    }
    .unwrap_or_else(|| {
        lettre::message::header::ContentType::parse("application/octet-stream").expect("valid mime")
    });
    Ok(lettre::message::Attachment::new(name).body(bytes, content_type))
}

fn validate_outgoing(o: &Outgoing, attachments: &[OutgoingAttachment]) -> Result<(), String> {
    if attachments.len() > MAX_ATTACHMENTS {
        return Err("Chỉ đính kèm tối đa 10 tệp.".into());
    }
    if !valid_address(o.from) || !valid_address(o.to) {
        return Err("Địa chỉ email không hợp lệ.".into());
    }
    if has_control(o.subject) {
        return Err("Tiêu đề không được chứa ký tự xuống dòng.".into());
    }
    if o.text.trim().is_empty() {
        return Err("Nội dung thư trống.".into());
    }
    if o.text.len() > MAX_SEND_BYTES {
        return Err("Nội dung thư vượt quá 100 KB.".into());
    }
    Ok(())
}

fn validate_recipients(o: &Outgoing) -> Result<(), String> {
    if 1 + o.extra.to.len() + o.extra.cc.len() + o.extra.bcc.len() > MAX_RECIPIENTS {
        return Err("Quá nhiều người nhận (tối đa 50).".into());
    }
    for address in o.extra.to.iter().chain(o.extra.cc).chain(o.extra.bcc) {
        if !valid_address(address) {
            return Err(format!(
                "Địa chỉ email không hợp lệ: {}",
                clean(address, 80)
            ));
        }
    }
    Ok(())
}

fn add_recipients(
    mut builder: lettre::message::MessageBuilder,
    o: &Outgoing,
) -> Result<lettre::message::MessageBuilder, String> {
    validate_recipients(o)?;
    for address in o.extra.to {
        builder = builder.to(address
            .parse()
            .map_err(|_| "Địa chỉ email không hợp lệ.".to_owned())?);
    }
    for address in o.extra.cc {
        builder = builder.cc(address
            .parse()
            .map_err(|_| "Địa chỉ email không hợp lệ.".to_owned())?);
    }
    for address in o.extra.bcc {
        builder = builder.bcc(
            address
                .parse()
                .map_err(|_| "Địa chỉ email không hợp lệ.".to_owned())?,
        );
    }
    Ok(builder)
}

pub fn build_message_with(
    o: &Outgoing,
    attachments: &[OutgoingAttachment],
) -> Result<lettre::Message, String> {
    validate_outgoing(o, attachments)?;
    let subject = if o.in_reply_to.is_some() {
        reply_subject(o.subject)
    } else {
        clean(o.subject, 300)
    };
    let mut builder = lettre::Message::builder()
        .from(
            o.from
                .parse()
                .map_err(|_| "Địa chỉ email không hợp lệ.".to_owned())?,
        )
        .to(o
            .to
            .parse()
            .map_err(|_| "Địa chỉ email không hợp lệ.".to_owned())?)
        .subject(subject);
    builder = add_recipients(builder, o)?;
    if let Some(id) = o.in_reply_to {
        if !valid_message_id(id) {
            return Err("Mã thư gốc không hợp lệ.".into());
        }
        builder = builder.in_reply_to(id.to_owned()).references(id.to_owned());
    }
    let html = o
        .html
        .map(sanitize_outgoing_html)
        .filter(|h| !h.trim().is_empty());
    if let Some(h) = &html {
        if h.len() > MAX_SEND_BYTES {
            return Err("Nội dung thư vượt quá 100 KB.".into());
        }
    }
    finish_message(builder, html, o.text, attachments)
}

fn finish_message(
    builder: lettre::message::MessageBuilder,
    html: Option<String>,
    text: &str,
    attachments: &[OutgoingAttachment],
) -> Result<lettre::Message, String> {
    let fail = |_| "Không tạo được thư.".to_owned();
    if attachments.is_empty() {
        return match html {
            Some(html) => builder
                .multipart(lettre::message::MultiPart::alternative_plain_html(
                    text.to_owned(),
                    html,
                ))
                .map_err(fail),
            None => builder.body(text.to_owned()).map_err(fail),
        };
    }
    let mut budget = MAX_ATTACHMENT_TOTAL;
    let mut mixed = match html {
        Some(html) => lettre::message::MultiPart::mixed().multipart(
            lettre::message::MultiPart::alternative_plain_html(text.to_owned(), html),
        ),
        None => lettre::message::MultiPart::mixed()
            .singlepart(lettre::message::SinglePart::plain(text.to_owned())),
    };
    for a in attachments {
        mixed = mixed.singlepart(build_attachment_part(a, &mut budget)?);
    }
    builder.multipart(mixed).map_err(fail)
}

// ---------- commands ----------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConnectArgs {
    email: String,
    password: String,
    imap_host: String,
    imap_port: u16,
    smtp_host: String,
    smtp_port: u16,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleArgs {
    client_id: String,
    client_secret: String,
}
#[derive(Deserialize)]
struct LinkArgs {
    url: String,
}
#[derive(Deserialize)]
struct AddressArgs {
    address: String,
}
#[derive(Deserialize)]
struct AccountArgs {
    account: String,
}
#[derive(Deserialize)]
struct ListArgs {
    account: String,
    limit: Option<u32>,
    folder: Option<String>,
}
#[derive(Deserialize)]
struct FetchArgs {
    account: String,
    uid: u32,
    folder: Option<String>,
}
#[derive(Deserialize)]
struct FetchManyArgs {
    account: String,
    uids: Vec<u32>,
    folder: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendArgs {
    account: String,
    to: String,
    subject: String,
    text: String,
    html: Option<String>,
    in_reply_to: Option<String>,
    attachments: Option<Vec<OutgoingAttachment>>,
}
#[derive(Deserialize)]
struct ComposeArgs {
    account: String,
    to: Vec<String>,
    cc: Vec<String>,
    bcc: Vec<String>,
    subject: String,
    text: String,
    html: Option<String>,
    attachments: Option<Vec<OutgoingAttachment>>,
}

fn args<T: DeserializeOwned>(input: Value) -> Result<T, String> {
    serde_json::from_value(input).map_err(|_| "Yêu cầu mail không hợp lệ.".to_owned())
}
fn reply<T: Serialize>(value: T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|_| "Không mã hóa được phản hồi CLI.".to_owned())
}

/// Same command names and argument names the desktop app's native commands had.
pub async fn dispatch(command: &str, input: Value) -> Result<Value, String> {
    let handle = lumina_protocol::service_handler(ROUTES, command)
        .ok_or_else(|| "Command chưa được CLI runtime hỗ trợ.".to_owned())?;
    handle(input).await
}

const ROUTES: lumina_protocol::ServiceRoutes<Value> = &[
    ("mail_connect", |args| Box::pin(handle_mail_connect(args))),
    ("mail_connect_google", |args| {
        Box::pin(handle_mail_connect_google(args))
    }),
    ("mail_google_env_configured", |args| {
        Box::pin(handle_mail_google_env_configured(args))
    }),
    ("mail_google_cancel", |args| {
        Box::pin(handle_mail_google_cancel(args))
    }),
    ("mail_open_link", |args| {
        Box::pin(handle_mail_open_link(args))
    }),
    ("mail_sender_avatar", |args| {
        Box::pin(handle_mail_sender_avatar(args))
    }),
    ("mail_accounts", |args| Box::pin(handle_mail_accounts(args))),
    ("mail_google_signature", |args| {
        Box::pin(handle_mail_google_signature(args))
    }),
    ("mail_list", |args| Box::pin(handle_mail_list(args))),
    ("mail_fetch", |args| Box::pin(handle_mail_fetch(args))),
    ("mail_fetch_many", |args| {
        Box::pin(handle_mail_fetch_many(args))
    }),
    ("mail_send", |args| Box::pin(handle_mail_send(args))),
    ("mail_compose", |args| Box::pin(handle_mail_compose(args))),
    ("mail_remove", |args| Box::pin(handle_mail_remove(args))),
];

async fn handle_mail_connect(input: Value) -> Result<Value, String> {
    let a: ConnectArgs = args(input)?;
    reply(
        mail_connect(
            a.email,
            a.password,
            a.imap_host,
            a.imap_port,
            a.smtp_host,
            a.smtp_port,
        )
        .await?,
    )
}

async fn handle_mail_connect_google(input: Value) -> Result<Value, String> {
    let a: GoogleArgs = args(input)?;
    reply(mail_connect_google(a.client_id, a.client_secret).await?)
}

async fn handle_mail_google_env_configured(_input: Value) -> Result<Value, String> {
    reply(mail_google_env_configured())
}

async fn handle_mail_google_cancel(_input: Value) -> Result<Value, String> {
    mail_google_cancel();
    reply(())
}

async fn handle_mail_open_link(input: Value) -> Result<Value, String> {
    let a: LinkArgs = args(input)?;
    reply(mail_open_link(a.url)?)
}

async fn handle_mail_sender_avatar(input: Value) -> Result<Value, String> {
    let a: AddressArgs = args(input)?;
    reply(avatar::mail_sender_avatar(a.address).await?)
}

async fn handle_mail_accounts(_input: Value) -> Result<Value, String> {
    reply(mail_accounts()?)
}

async fn handle_mail_google_signature(input: Value) -> Result<Value, String> {
    let a: AccountArgs = args(input)?;
    reply(mail_google_signature(a.account).await?)
}

async fn handle_mail_list(input: Value) -> Result<Value, String> {
    let a: ListArgs = args(input)?;
    reply(mail_list(a.account, a.limit, a.folder).await?)
}

async fn handle_mail_fetch(input: Value) -> Result<Value, String> {
    let a: FetchArgs = args(input)?;
    reply(mail_fetch(a.account, a.uid, a.folder).await?)
}

async fn handle_mail_fetch_many(input: Value) -> Result<Value, String> {
    let a: FetchManyArgs = args(input)?;
    reply(mail_fetch_many(a.account, a.uids, a.folder).await?)
}

async fn handle_mail_send(input: Value) -> Result<Value, String> {
    let a: SendArgs = args(input)?;
    reply(
        mail_send(
            a.account,
            a.to,
            a.subject,
            a.text,
            a.html,
            a.in_reply_to,
            a.attachments,
        )
        .await?,
    )
}

async fn handle_mail_compose(input: Value) -> Result<Value, String> {
    let a: ComposeArgs = args(input)?;
    reply(
        mail_compose(
            a.account,
            a.to,
            a.cc,
            a.bcc,
            a.subject,
            a.text,
            a.html,
            a.attachments,
        )
        .await?,
    )
}

async fn handle_mail_remove(input: Value) -> Result<Value, String> {
    let a: AccountArgs = args(input)?;
    reply(mail_remove(a.account)?)
}

#[derive(Serialize)]
pub struct AccountDto {
    id: String,
    name: String,
    connected: bool,
}

fn dto(s: &Settings) -> AccountDto {
    AccountDto {
        id: s.email.clone(),
        name: if s.name.is_empty() {
            s.email.clone()
        } else {
            s.name.clone()
        },
        connected: true,
    }
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|_| "Tác vụ mail bị gián đoạn.".to_owned())?
}

pub async fn mail_connect(
    email: String,
    password: String,
    imap_host: String,
    imap_port: u16,
    smtp_host: String,
    smtp_port: u16,
) -> Result<AccountDto, String> {
    let settings = Settings {
        email: email.trim().to_lowercase(),
        imap_host: imap_host.trim().to_lowercase(),
        imap_port,
        smtp_host: smtp_host.trim().to_lowercase(),
        smtp_port,
        provider: String::new(),
        name: String::new(),
        picture: String::new(),
    };
    validate_settings(&settings)?;
    validate_password(&password)?;
    let path = registry_path()?;
    let (s, p) = (settings.clone(), password.clone());
    blocking(move || {
        let mut session = open_imap(&s, &p)?;
        session
            .examine("INBOX")
            .map_err(|e| map_imap(e, Phase::Mailbox))?;
        // Best effort: the server closes the connection anyway when the session is dropped.
        let _ = session.logout();
        smtp_transport(&s, &p)?
            .test_connection()
            .map_err(|e| map_smtp(&e, true))
            .and_then(|ok| if ok { Ok(()) } else { Err(E_NET.to_owned()) })
    })
    .await?;
    let _guard = REGISTRY_LOCK
        .lock()
        .map_err(|_| "Không lưu được tài khoản mail.".to_owned())?;
    let mut accounts = read_registry(&path)?;
    let known = accounts.iter().any(|a| a.email == settings.email);
    if !known && accounts.len() >= MAX_ACCOUNTS {
        return Err("Đã đạt số tài khoản mail tối đa.".into());
    }
    accounts.retain(|a| a.email != settings.email);
    accounts.push(settings.clone());
    keychain_entry(&settings.email)?
        .set_password(&password)
        .map_err(|_| "Không lưu được mật khẩu vào kho khóa hệ điều hành.".to_owned())?;
    if let Err(e) = write_registry(&path, &accounts) {
        if !known {
            let _ = keychain_entry(&settings.email)
                .and_then(|k| k.delete_credential().map_err(|_| E_KEYCHAIN.to_owned()));
        }
        return Err(e);
    }
    Ok(dto(&settings))
}

/// Signs in with Google in the browser; the account then reads and sends through Gmail's IMAP/SMTP with OAuth.
pub async fn mail_connect_google(
    client_id: String,
    client_secret: String,
) -> Result<AccountDto, String> {
    let path = registry_path()?;
    // Empty fields mean "use the Client ID and secret from the environment" (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET, e.g. from .env).
    let (id, secret) = if client_id.trim().is_empty() && client_secret.trim().is_empty() {
        crate::mail::google::env_client()
            .ok_or_else(|| "Chưa cấu hình GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET.".to_owned())?
    } else {
        (client_id.trim().to_owned(), client_secret.trim().to_owned())
    };
    // As soon as the browser hands back the code, the desktop app is asked to bring itself to the front again.
    let profile = crate::mail::google::authorize(
        &id,
        &secret,
        |url| open_in_browser(url),
        || lumina_common::events::publish("mail-google-redirect", json!({})),
    )
    .await?;
    let email = profile.email.clone();
    let servers = lumina_config::gmail_servers();
    let settings = Settings {
        email: email.clone(),
        imap_host: servers.imap_host.clone(),
        imap_port: servers.imap_port,
        smtp_host: servers.smtp_host.clone(),
        smtp_port: servers.smtp_port,
        provider: "google".into(),
        name: profile.name.clone(),
        picture: profile.picture.clone(),
    };
    validate_settings(&settings)?;
    let s = settings.clone();
    let checked = blocking(move || {
        let token = crate::mail::google::access_token(&s.email)?;
        let mut session = open_imap(&s, &token)?;
        session
            .examine("INBOX")
            .map_err(|e| map_imap(e, Phase::Mailbox))?;
        let _ = session.logout();
        Ok(())
    })
    .await;
    if let Err(e) = checked {
        let _ = crate::mail::google::forget(&email);
        return Err(e);
    }
    let _guard = REGISTRY_LOCK
        .lock()
        .map_err(|_| "Không lưu được tài khoản mail.".to_owned())?;
    let mut accounts = read_registry(&path)?;
    if !accounts.iter().any(|a| a.email == email) && accounts.len() >= MAX_ACCOUNTS {
        let _ = crate::mail::google::forget(&email);
        return Err("Đã đạt số tài khoản mail tối đa.".into());
    }
    accounts.retain(|a| a.email != email);
    accounts.push(settings.clone());
    write_registry(&path, &accounts)?;
    Ok(dto(&settings))
}

pub fn open_in_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(url).spawn();
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", url])
        .spawn();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let result = std::process::Command::new("xdg-open").arg(url).spawn();
    result
        .map(|_| ())
        .map_err(|_| "Không mở được trình duyệt để đăng nhập Google.".to_owned())
}

/// Only plain web and mail links from a message may leave the app; nothing else (file:, javascript:, data:, custom schemes).
pub fn external_link_ok(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    url.len() <= 2048
        && !has_control(url)
        && !url.contains(' ')
        && ((lower.starts_with("https://") && lower.len() > 8)
            || (lower.starts_with("http://") && lower.len() > 7)
            || (lower.starts_with("mailto:") && lower.len() > 7))
}

/// Opens a link clicked inside a mail body in the default browser / mail app.
pub fn mail_open_link(url: String) -> Result<(), String> {
    if !external_link_ok(&url) {
        return Err("Liên kết không hợp lệ hoặc không được hỗ trợ.".into());
    }
    open_in_browser(&url).map_err(|_| "Không mở được liên kết.".to_owned())
}

/// Stops a Google sign-in that is waiting for the browser.
pub fn mail_google_cancel() {
    crate::mail::google::cancel();
}

/// True when the Google Client ID and secret come from the environment, so the form does not need to ask for them.
pub fn mail_google_env_configured() -> bool {
    crate::mail::google::env_client().is_some()
}

pub fn mail_accounts() -> Result<Vec<Settings>, String> {
    let path = registry_path()?;
    let _guard = REGISTRY_LOCK
        .lock()
        .map_err(|_| "Không đọc được danh sách tài khoản mail.".to_owned())?;
    read_registry(&path)
}

/// Read only the connected address's Gmail signature. OAuth stays in the native process.
pub async fn mail_google_signature(account: String) -> Result<String, String> {
    let settings = load_account(&account)?;
    if !settings.is_google() {
        return Err("Cần tài khoản kết nối qua Google.".into());
    }
    let mut url = reqwest::Url::parse(lumina_config::urls().gmail_send_as.as_str())
        .map_err(|_| "Địa chỉ Gmail không hợp lệ.")?;
    url.path_segments_mut()
        .map_err(|_| "Địa chỉ Gmail không hợp lệ.")?
        .pop_if_empty()
        .push(&settings.email);
    url.set_query(Some("fields=signature"));
    let token = blocking(move || crate::mail::google::access_token(&settings.email)).await?;
    let client = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Không thể kết nối Gmail.")?;
    let response = client
        .get(url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| "Không thể kết nối Gmail.")?;
    if response.status() == reqwest::StatusCode::FORBIDDEN {
        return Err("Gmail từ chối truy cập. Kiểm tra quyền và trạng thái Gmail API.".into());
    }
    if !response.status().is_success() {
        return Err("Không đọc được chữ ký Gmail.".into());
    }
    #[derive(serde::Deserialize)]
    struct SendAs {
        signature: Option<String>,
    }
    let data = response
        .json::<SendAs>()
        .await
        .map_err(|_| "Dữ liệu Gmail không hợp lệ.")?;
    Ok(data.signature.unwrap_or_default())
}

pub async fn mail_list(
    account: String,
    limit: Option<u32>,
    folder: Option<String>,
) -> Result<Vec<Thread>, String> {
    let settings = load_account(&account)?;
    let folder = folder.unwrap_or_else(|| "inbox".to_owned());
    let limit = limit.unwrap_or(30).clamp(1, MAX_LIST);
    blocking(move || {
        let password = credential(&settings)?;
        let mut session = open_imap(&settings, &password)?;
        let headers = fetch_headers(&mut session, limit, &settings.email, &folder);
        let _ = session.logout();
        Ok(group_threads(headers?))
    })
    .await
}

pub async fn mail_fetch(
    account: String,
    uid: u32,
    folder: Option<String>,
) -> Result<FetchedMail, String> {
    if uid == 0 {
        return Err("Mã thư không hợp lệ.".into());
    }
    let settings = load_account(&account)?;
    let folder = folder.unwrap_or_else(|| "inbox".to_owned());
    blocking(move || {
        let password = credential(&settings)?;
        let mut session = open_imap(&settings, &password)?;
        let mail = fetch_message(&mut session, uid, &settings.email, &folder);
        let _ = session.logout();
        mail
    })
    .await
}

/// Up to 20 messages in one go (see `fetch_messages`).
pub async fn mail_fetch_many(
    account: String,
    uids: Vec<u32>,
    folder: Option<String>,
) -> Result<Vec<FetchedMail>, String> {
    if uids.is_empty() || uids.len() > 20 || uids.contains(&0) {
        return Err("Danh sách thư không hợp lệ.".into());
    }
    let settings = load_account(&account)?;
    let folder = folder.unwrap_or_else(|| "inbox".to_owned());
    blocking(move || {
        let password = credential(&settings)?;
        let mut session = open_imap(&settings, &password)?;
        let mails = fetch_messages(&mut session, &uids, &settings.email, &folder);
        let _ = session.logout();
        mails
    })
    .await
}

pub async fn mail_send(
    account: String,
    to: String,
    subject: String,
    text: String,
    html: Option<String>,
    in_reply_to: Option<String>,
    attachments: Option<Vec<OutgoingAttachment>>,
) -> Result<(), String> {
    let settings = load_account(&account)?;
    let to = to.trim().to_owned();
    blocking(move || {
        let message = build_message_with(
            &Outgoing {
                from: &settings.email,
                to: &to,
                subject: &subject,
                text: &text,
                html: html.as_deref(),
                in_reply_to: in_reply_to.as_deref(),
                extra: NO_EXTRA,
            },
            &attachments.unwrap_or_default(),
        )?;
        let password = credential(&settings)?;
        use lettre::Transport;
        smtp_transport(&settings, &password)?
            .send(&message)
            .map(|_| ())
            .map_err(|e| map_smtp(&e, false))
    })
    .await
}

/// A new mail: several recipients plus Cc and Bcc. Replies keep using `mail_send`.
pub async fn mail_compose(
    account: String,
    to: Vec<String>,
    cc: Vec<String>,
    bcc: Vec<String>,
    subject: String,
    text: String,
    html: Option<String>,
    attachments: Option<Vec<OutgoingAttachment>>,
) -> Result<(), String> {
    let settings = load_account(&account)?;
    let clean_list = |list: Vec<String>| {
        list.into_iter()
            .map(|a| a.trim().to_lowercase())
            .filter(|a| !a.is_empty())
            .collect::<Vec<_>>()
    };
    let (mut to, cc, bcc) = (clean_list(to), clean_list(cc), clean_list(bcc));
    if to.is_empty() {
        return Err("Nhập ít nhất một người nhận.".into());
    }
    let first = to.remove(0);
    let subject = if subject.trim().is_empty() {
        "(Không có tiêu đề)".to_owned()
    } else {
        subject
    };
    blocking(move || {
        let message = build_message_with(
            &Outgoing {
                from: &settings.email,
                to: &first,
                subject: &subject,
                text: &text,
                html: html.as_deref(),
                in_reply_to: None,
                extra: Extra {
                    to: &to,
                    cc: &cc,
                    bcc: &bcc,
                },
            },
            &attachments.unwrap_or_default(),
        )?;
        let password = credential(&settings)?;
        use lettre::Transport;
        smtp_transport(&settings, &password)?
            .send(&message)
            .map(|_| ())
            .map_err(|e| map_smtp(&e, false))
    })
    .await
}

pub fn mail_remove(account: String) -> Result<(), String> {
    let account = account.trim().to_lowercase();
    let path = registry_path()?;
    let _guard = REGISTRY_LOCK
        .lock()
        .map_err(|_| "Không xóa được tài khoản mail.".to_owned())?;
    match keychain_entry(&account)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => {}
        Err(_) => return Err("Không xóa được mật khẩu khỏi kho khóa hệ điều hành.".into()),
    }
    crate::mail::google::forget(&account)?;
    let remaining: Vec<Settings> = read_registry(&path)?
        .into_iter()
        .filter(|a| a.email != account)
        .collect();
    write_registry(&path, &remaining)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    struct Mock {
        input: Cursor<Vec<u8>>,
        output: std::rc::Rc<std::cell::RefCell<Vec<u8>>>,
    }
    impl Read for Mock {
        fn read(&mut self, b: &mut [u8]) -> std::io::Result<usize> {
            self.input.read(b)
        }
    }
    impl Write for Mock {
        fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
            self.output.borrow_mut().extend_from_slice(b);
            Ok(b.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn addresses_reject_header_injection_and_garbage() {
        assert!(valid_address("a.b+tag@example.com"));
        for bad in [
            "",
            "a@b",
            "a@@b.com",
            "a b@x.com",
            "a@x.com\r\nBcc: z@x.com",
            "a@x.com\nBcc:z@x.com",
            "Name <a@x.com>",
            "a@x.com,b@x.com",
            "a@127.0.0.1",
            "a@[::1]",
            ".a@x.com",
            "a..b@x.com",
            "a@-x.com",
            "a@x.com\0",
        ] {
            assert!(!valid_address(bad), "{bad:?}");
        }
    }

    #[test]
    fn hosts_reject_ip_literals_and_junk() {
        assert!(valid_host("imap.gmail.com"));
        for bad in [
            "127.0.0.1",
            "localhost",
            "10.0.0.1",
            "::1",
            "0x7f.1",
            "127.1",
            "a_b.com",
            "imap.gmail.com/x",
            "imap.gmail.com:993",
            "",
            "a..com",
        ] {
            assert!(!valid_host(bad), "{bad}");
        }
    }

    #[test]
    fn private_ranges_are_blocked() {
        for ip in [
            "127.0.0.1",
            "10.1.2.3",
            "192.168.0.5",
            "172.16.0.1",
            "169.254.1.1",
            "0.0.0.0",
            "100.64.0.1",
            "::1",
            "fc00::1",
            "fe80::1",
            "::ffff:127.0.0.1",
            "::",
        ] {
            assert!(!ip_allowed(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["8.8.8.8", "142.250.1.1", "2607:f8b0:4005::1"] {
            assert!(ip_allowed(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn subject_normalization() {
        assert_eq!(
            normalize_subject("RE: Re:  FWD: Hello   World"),
            "hello world"
        );
        assert_eq!(normalize_subject("Re[2]: Báo giá"), "báo giá");
        assert_eq!(base_subject("fw: Invoice #5"), "Invoice #5");
        assert_eq!(normalize_subject("Result: ok"), "result: ok");
        assert_eq!(normalize_subject("Reply"), "reply");
        assert_eq!(reply_subject("Re: Re: Hi"), "Re: Hi");
        assert_eq!(reply_subject(""), "Re: (không có tiêu đề)");
    }

    #[test]
    fn extracts_message_ids() {
        assert_eq!(
            extract_ids("<A@x> junk <b@Y>\r\n <c@z>"),
            vec!["<a@x>", "<b@y>", "<c@z>"]
        );
        assert!(extract_ids("no ids <unterminated").is_empty());
        assert!(valid_message_id("<abc@x.com>"));
        assert!(
            !valid_message_id("<abc@x.com>\r\nBcc: z@x.com")
                && !valid_message_id("abc@x.com")
                && !valid_message_id("<a b@x>")
        );
    }

    fn h(uid: u32, id: &str, refs: &[&str], subject: &str, ts: i64, mine: bool) -> Header {
        Header {
            uid,
            message_id: Some(id.into()),
            refs: refs.iter().map(|s| s.to_string()).collect(),
            subject: subject.into(),
            from_name: if mine { "Me".into() } else { "Bob".into() },
            from_address: if mine {
                "me@x.com".into()
            } else {
                "bob@y.com".into()
            },
            reply_to: "bob@y.com".into(),
            timestamp: ts,
            snippet: String::new(),
            unseen: uid == 3,
            is_self: mine,
        }
    }

    #[test]
    fn threads_group_by_references_and_subject() {
        let threads = group_threads(vec![
            h(1, "<1@y>", &[], "Hello", 100, false),
            h(
                2,
                "<2@x>",
                &["<1@y>"],
                "Totally different subject",
                200,
                true,
            ),
            h(3, "<3@y>", &["<2@x>", "<1@y>"], "Re: Hello", 300, false),
            h(4, "<4@y>", &[], "Other", 250, false),
            h(5, "<5@y>", &[], "RE: other", 260, false),
        ]);
        assert_eq!(threads.len(), 2);
        assert_eq!(
            threads[0]
                .messages
                .iter()
                .map(|m| m.uid)
                .collect::<Vec<_>>(),
            vec![1, 2, 3]
        );
        assert_eq!(threads[0].id, "t1");
        assert!(threads[0].unread);
        assert_eq!(threads[0].name, "Bob");
        assert_eq!(threads[1].messages.len(), 2);
        assert_eq!(threads[1].subject, "other");
    }

    #[test]
    fn builds_safe_reply_and_rejects_injection() {
        let ok = Outgoing {
            from: "me@x.com",
            to: "bob@y.com",
            subject: "Re: Hello",
            text: "hi",
            html: None,
            in_reply_to: Some("<1@y>"),
            extra: NO_EXTRA,
        };
        let raw = String::from_utf8(build_message(&ok).unwrap().formatted()).unwrap();
        assert!(
            raw.contains("Subject: Re: Hello")
                && raw.contains("In-Reply-To: <1@y>")
                && raw.contains("References: <1@y>")
        );
        let bad_to = Outgoing {
            to: "bob@y.com\r\nBcc: evil@z.com",
            ..Outgoing {
                from: "me@x.com",
                to: "",
                subject: "s",
                text: "t",
                html: None,
                in_reply_to: None,
                extra: NO_EXTRA,
            }
        };
        assert!(build_message(&bad_to).is_err());
        assert!(build_message(&Outgoing {
            from: "me@x.com",
            to: "bob@y.com",
            subject: "s\r\nBcc: e@z.com",
            text: "t",
            html: None,
            in_reply_to: None,
            extra: NO_EXTRA
        })
        .is_err());
        assert!(build_message(&Outgoing {
            from: "me@x.com",
            to: "bob@y.com",
            subject: "s",
            text: "t",
            html: None,
            in_reply_to: Some("<a>\r\nBcc: e@z.com"),
            extra: NO_EXTRA
        })
        .is_err());
        assert!(build_message(&Outgoing {
            from: "me@x.com",
            to: "bob@y.com",
            subject: "s",
            text: &"x".repeat(MAX_SEND_BYTES + 1),
            html: None,
            in_reply_to: None,
            extra: NO_EXTRA
        })
        .is_err());
        assert!(build_message(&Outgoing {
            from: "me@x.com",
            to: "bob@y.com",
            subject: "s",
            text: "  ",
            html: None,
            in_reply_to: None,
            extra: NO_EXTRA
        })
        .is_err());
    }

    const MULTIPART: &str = "From: =?UTF-8?B?Tmd1eeG7hW4gVsSDbg==?= <Van@Example.com>\r\nTo: me@x.com\r\nSubject: =?UTF-8?Q?B=C3=A1o_gi=C3=A1?=\r\nDate: Tue, 1 Jul 2025 10:00:00 +0000\r\nMessage-ID: <M1@Example.com>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=\"B\"\r\n\r\n--B\r\nContent-Type: multipart/alternative; boundary=\"A\"\r\n\r\n--A\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nXin chao\r\n--A\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Xin <b>chao</b></p><img src=\"http://evil/x.png\">\r\n--A--\r\n--B\r\nContent-Type: application/pdf; name=\"a.pdf\"\r\nContent-Disposition: attachment; filename=\"a.pdf\"\r\nContent-Transfer-Encoding: base64\r\n\r\nSGVsbG8=\r\n--B--\r\n";

    #[test]
    fn parses_multipart_with_attachment_names_only() {
        let m = parse_message(9, MULTIPART.as_bytes(), "ME@x.com").unwrap();
        assert_eq!(m.subject, "Báo giá");
        assert_eq!(m.from_name, "Nguyễn Văn");
        assert_eq!(m.from_address, "van@example.com");
        assert_eq!(m.text.trim(), "Xin chao");
        assert!(m.html.as_deref().unwrap().contains("<b>chao</b>"));
        assert_eq!(
            m.attachments,
            vec![Attachment {
                name: "a.pdf".into(),
                size: 5
            }]
        );
        assert_eq!(m.message_id.as_deref(), Some("<m1@example.com>"));
        assert!(!m.is_self && m.timestamp == 1_751_364_000_000);
        assert!(
            parse_message(1, b"From: ME@X.com\r\n\r\nx", "me@x.com")
                .unwrap()
                .is_self
        );
    }

    #[test]
    fn html_only_mail_gets_a_text_fallback() {
        let raw = "Subject: s\r\nContent-Type: text/html\r\n\r\n<style>p{}</style><p>Hello&nbsp;&amp; bye</p><script>x()</script>";
        let b = parse_bodies(raw.as_bytes()).unwrap();
        assert_eq!(b.text.as_deref(), Some("Hello & bye"));
    }

    #[test]
    fn embedded_cid_images_become_data_urls_and_are_not_attachments() {
        let raw = "Subject: s\r\nMIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=\"R\"\r\n\r\n--R\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<img src=\"cid:Logo@x\"><div style=\"background:url('cid:logo@x')\"></div><img src=\"cid:missing\">\r\n--R\r\nContent-Type: image/png; name=\"l.png\"\r\nContent-ID: <logo@x>\r\nContent-Disposition: inline; filename=\"l.png\"\r\nContent-Transfer-Encoding: base64\r\n\r\nSGVsbG8=\r\n--R\r\nContent-Type: image/svg+xml; name=\"s.svg\"\r\nContent-ID: <svg1>\r\nContent-Transfer-Encoding: base64\r\n\r\nSGVsbG8=\r\n--R--\r\n";
        let b = parse_bodies(raw.as_bytes()).unwrap();
        let html = b.html.unwrap();
        assert_eq!(html.matches("data:image/png;base64,SGVsbG8=").count(), 2);
        assert!(html.contains("cid:missing"));
        // The raster image is inline; the SVG is never inlined and stays a listed attachment.
        assert_eq!(
            b.attachments,
            vec![Attachment {
                name: "s.svg".into(),
                size: 5
            }]
        );
    }

    #[test]
    fn cid_references_are_replaced_case_insensitively() {
        let mut cids = HashMap::new();
        cids.insert("a".to_owned(), "data:image/png;base64,AA==".to_owned());
        assert_eq!(
            inline_cid_images("<img src=cid:a><img src='CID:A'>", &cids),
            "<img src=data:image/png;base64,AA==><img src='data:image/png;base64,AA=='>"
        );
        assert_eq!(inline_cid_images("x", &HashMap::new()), "x");
    }

    #[test]
    fn only_web_and_mail_links_may_be_opened() {
        for ok in [
            "https://a.example/x?y=1",
            "http://a.example",
            "mailto:a@b.co",
            "HTTPS://A.example",
        ] {
            assert!(external_link_ok(ok), "{ok}");
        }
        for bad in [
            "javascript:alert(1)",
            "file:///etc/passwd",
            "data:text/html,x",
            "https://",
            "ftp://a",
            "https://a b",
            "https://a\n.example",
            "cid:x",
            "",
        ] {
            assert!(!external_link_ok(bad), "{bad}");
        }
    }

    fn fetch_literal(seq: u32, uid: u32, flags: &str, header: &str, text: &str) -> String {
        format!("* {seq} FETCH (UID {uid} FLAGS ({flags}) INTERNALDATE \"01-Jul-2025 10:00:00 +0000\" BODY[HEADER] {{{}}}\r\n{header} BODY[TEXT]<0> {{{}}}\r\n{text})\r\n", header.len(), text.len())
    }

    #[test]
    fn imap_list_against_scripted_server() {
        let hdr = |n: u32, s: &str| {
            format!("From: Bob <bob@y.com>\r\nSubject: {s}\r\nMessage-ID: <{n}@y>\r\nDate: Tue, 1 Jul 2025 10:00:0{n} +0000\r\n\r\n")
        };
        let script = format!("* OK ready\r\na1 OK logged in\r\n* 2 EXISTS\r\n* OK [UIDVALIDITY 1] ok\r\na2 OK [READ-ONLY] done\r\n{}{}a3 OK done\r\n",
            fetch_literal(1, 11, "\\Seen", &hdr(1, "Hi"), "first body"), fetch_literal(2, 12, "", &hdr(2, "Re: Hi"), "second body"));
        let out = std::rc::Rc::new(std::cell::RefCell::new(Vec::new()));
        let mut session = login(
            Mock {
                input: Cursor::new(script.into_bytes()),
                output: out.clone(),
            },
            "me@x.com",
            "p\"w",
        )
        .unwrap();
        let headers = fetch_headers(&mut session, 30, "me@x.com", "inbox").unwrap();
        assert_eq!(headers.len(), 2);
        assert_eq!(
            (
                headers[0].uid,
                headers[0].unseen,
                headers[0].snippet.as_str()
            ),
            (11, false, "first body")
        );
        assert!(headers[1].unseen);
        let threads = group_threads(headers);
        assert_eq!(threads.len(), 1);
        let sent = String::from_utf8(out.borrow().clone()).unwrap();
        assert!(
            sent.contains("EXAMINE")
                && sent.contains("BODY.PEEK[HEADER]")
                && !sent.contains("p\"w\r\n")
        );
    }

    #[test]
    fn imap_auth_failure_is_mapped_without_echoing_server_text() {
        let script = "* OK ready\r\na1 NO [AUTHENTICATIONFAILED] secret-detail\r\n";
        let err = login(
            Mock {
                input: Cursor::new(script.as_bytes().to_vec()),
                output: Default::default(),
            },
            "me@x.com",
            "pw",
        )
        .err()
        .unwrap();
        assert_eq!(err, E_AUTH);
        assert!(!err.contains("secret-detail"));
    }

    #[test]
    fn tls_stacks_initialise_without_a_provider_panic() {
        assert!(rustls_connector::RustlsConnector::new_with_native_certs().is_ok());
        let settings = Settings {
            email: "me@x.com".into(),
            imap_host: "imap.x.com".into(),
            imap_port: 993,
            smtp_host: "smtp.x.com".into(),
            smtp_port: 465,
            provider: String::new(),
            name: String::new(),
            picture: String::new(),
        };
        // Only builds the transport config (no DNS): resolve_public is exercised separately by the IP tests.
        assert!(
            lettre::SmtpTransport::relay(&settings.smtp_host).is_ok()
                && lettre::SmtpTransport::starttls_relay(&settings.smtp_host).is_ok()
        );
    }

    #[test]
    fn registry_written_by_older_versions_still_loads() {
        let old = r#"[{"email":"a@gmail.com","imapHost":"imap.gmail.com","imapPort":993,"smtpHost":"smtp.gmail.com","smtpPort":465,"provider":"google"},{"email":"b@x.com","imapHost":"imap.x.com","imapPort":993,"smtpHost":"smtp.x.com","smtpPort":465}]"#;
        let accounts: Vec<Settings> = serde_json::from_str(old).unwrap();
        assert_eq!(accounts.len(), 2);
        assert!(accounts[0].is_google() && accounts[0].name.is_empty() && !accounts[1].is_google());
        assert!(accounts.iter().all(|a| validate_settings(a).is_ok()));
    }

    #[test]
    fn outgoing_html_keeps_formatting_and_drops_everything_else() {
        let clean = sanitize_outgoing_html("<div onclick=\"x()\"><b>Xin</b> <i>chào</i><script>alert(1)</script><img src=x onerror=alert(1)> <a href=\"javascript:alert(1)\">bad</a> <a href=\"https://ok.example/a?b=1&amp;c=2\" onclick=\"y()\">ok</a></div><ul><li>một</li></ul>");
        assert_eq!(clean, "<p><b>Xin</b> <i>chào</i> <a>bad</a> <a href=\"https://ok.example/a?b=1&amp;c=2\">ok</a></p><ul><li>một</li></ul>");
        let both = build_message(&Outgoing {
            from: "me@x.com",
            to: "bob@y.com",
            subject: "s",
            text: "Xin chào",
            html: Some("<b>Xin chào</b>"),
            in_reply_to: None,
            extra: NO_EXTRA,
        })
        .unwrap();
        let raw = String::from_utf8_lossy(&both.formatted()).to_string();
        assert!(raw.contains("multipart/alternative") && raw.contains("text/html"));
    }

    #[test]
    fn cc_and_bcc_reach_the_envelope_but_bcc_is_not_in_the_headers() {
        let (to, cc, bcc) = (
            vec!["b@y.com".to_owned()],
            vec!["c@y.com".to_owned()],
            vec!["secret@z.com".to_owned()],
        );
        let m = build_message(&Outgoing {
            from: "me@x.com",
            to: "a@y.com",
            subject: "s",
            text: "t",
            html: None,
            in_reply_to: None,
            extra: Extra {
                to: &to,
                cc: &cc,
                bcc: &bcc,
            },
        })
        .unwrap();
        let recipients: Vec<String> = m.envelope().to().iter().map(|a| a.to_string()).collect();
        assert_eq!(recipients.len(), 4);
        assert!(recipients.contains(&"secret@z.com".to_owned()));
        let raw = String::from_utf8_lossy(&m.formatted()).to_string();
        assert!(raw.contains("Cc:") && !raw.contains("secret@z.com"));
        let bad = vec!["x@y.com\r\nBcc: e@z.com".to_owned()];
        assert!(build_message(&Outgoing {
            from: "me@x.com",
            to: "a@y.com",
            subject: "s",
            text: "t",
            html: None,
            in_reply_to: None,
            extra: Extra {
                to: &[],
                cc: &bad,
                bcc: &[]
            }
        })
        .is_err());
    }
}

#[cfg(test)]
mod attachment_tests {
    use super::*;
    fn out() -> Outgoing<'static> {
        Outgoing {
            from: "me@x.com",
            to: "bob@y.com",
            subject: "s",
            text: "hi",
            html: None,
            in_reply_to: None,
            extra: NO_EXTRA,
        }
    }
    fn att(name: &str, mime: &str, data: &str) -> OutgoingAttachment {
        OutgoingAttachment {
            name: name.into(),
            mime: mime.into(),
            data: data.into(),
        }
    }

    #[test]
    fn builds_mixed_and_sanitizes() {
        let a = [att(
            "../..\\evil\r\nBcc: e@z.com.pdf",
            "bad mime",
            "SGVsbG8=",
        )];
        let raw = String::from_utf8(build_message_with(&out(), &a).unwrap().formatted()).unwrap();
        assert!(
            raw.contains("multipart/mixed")
                && raw.contains("application/octet-stream")
                && !raw.contains("\r\nBcc:")
        );
        assert_eq!(safe_filename("a/b\\c.txt"), "c.txt");
    }
    #[test]
    fn rejects_limits_and_bad_data() {
        let many: Vec<_> = (0..11)
            .map(|_| att("a", "text/plain", "SGVsbG8="))
            .collect();
        assert!(build_message_with(&out(), &many).is_err());
        assert!(build_message_with(&out(), &[att("a", "text/plain", "***")]).is_err());
        let big = "QUJD".repeat(21 * 1024 * 1024 / 3);
        assert!(build_message_with(&out(), &[att("a", "text/plain", &big)]).is_err());
    }
}
