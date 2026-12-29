//! RFC 5322 message builder for Gmail send (pure; no network, no send performed here).
//! Threading uses In-Reply-To/References; header values reject CR/LF (header injection);
//! non-ASCII subject uses RFC 2047 base64; body is UTF-8 base64. Attachments are NOT built yet.

#[derive(Debug, PartialEq, Eq)]
pub enum MimeError {
    HeaderInjection(&'static str),
    BadAddress,
    NoRecipients,
}

pub struct Outgoing<'a> {
    pub from: &'a str,
    pub to: &'a [&'a str],
    pub cc: &'a [&'a str],
    pub subject: &'a str,
    pub body: &'a str,
    /// Message-ID of the message being replied to (with angle brackets).
    pub in_reply_to: Option<&'a str>,
    pub references: &'a [&'a str],
    pub message_id: &'a str,
}

fn b64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= c.len() { out.push(T[((n >> (18 - 6 * i)) & 63) as usize] as char) } else { out.push('=') }
        }
    }
    out
}

fn clean(field: &'static str, v: &str) -> Result<(), MimeError> {
    if v.contains(['\r', '\n', '\0']) { Err(MimeError::HeaderInjection(field)) } else { Ok(()) }
}

fn addr(a: &str) -> Result<&str, MimeError> {
    clean("address", a)?;
    if a.is_empty() || !a.contains('@') || a.contains([',', ';', '<', '>', ' ']) { Err(MimeError::BadAddress) } else { Ok(a) }
}

fn addresses(values: &[&str]) -> Result<String, MimeError> {
    Ok(values.iter().map(|value| addr(value)).collect::<Result<Vec<_>, _>>()?.join(", "))
}

pub fn build(m: &Outgoing<'_>) -> Result<String, MimeError> {
    if m.to.is_empty() {
        return Err(MimeError::NoRecipients);
    }
    let to = addresses(m.to)?;
    let cc = addresses(m.cc)?;
    clean("from", m.from)?;
    clean("subject", m.subject)?;
    clean("message-id", m.message_id)?;
    let mut h = vec![format!("From: {}", addr(m.from)?), format!("To: {to}")];
    if !cc.is_empty() {
        h.push(format!("Cc: {cc}"));
    }
    let subject = if m.subject.is_ascii() { m.subject.to_owned() } else { format!("=?UTF-8?B?{}?=", b64(m.subject.as_bytes())) };
    h.push(format!("Subject: {subject}"));
    h.push(format!("Message-ID: {}", m.message_id));
    if let Some(r) = m.in_reply_to {
        clean("in-reply-to", r)?;
        h.push(format!("In-Reply-To: {r}"));
        let mut refs: Vec<&str> = m.references.to_vec();
        if !refs.contains(&r) {
            refs.push(r);
        }
        for r in &refs {
            clean("references", r)?;
        }
        h.push(format!("References: {}", refs.join(" ")));
    }
    h.push("MIME-Version: 1.0".into());
    h.push("Content-Type: text/plain; charset=UTF-8".into());
    h.push("Content-Transfer-Encoding: base64".into());
    let body = b64(m.body.as_bytes()).as_bytes().chunks(76).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>().join("\r\n");
    Ok(format!("{}\r\n\r\n{body}\r\n", h.join("\r\n")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base<'a>() -> Outgoing<'a> {
        Outgoing { from: "me@x.com", to: &["you@y.com"], cc: &[], subject: "Hi", body: "hello", in_reply_to: None, references: &[], message_id: "<id1@x.com>" }
    }

    #[test]
    fn threading_headers_and_utf8() {
        let mut m = base();
        m.in_reply_to = Some("<orig@y.com>");
        m.references = &["<root@y.com>"];
        m.subject = "Báo giá tháng 12";
        let out = build(&m).unwrap();
        assert!(out.contains("In-Reply-To: <orig@y.com>\r\n"));
        assert!(out.contains("References: <root@y.com> <orig@y.com>\r\n"));
        assert!(out.contains("Subject: =?UTF-8?B?"));
        assert!(out.ends_with("aGVsbG8=\r\n"));
    }

    #[test]
    fn rejects_header_injection_and_bad_addresses() {
        let mut m = base();
        m.subject = "x\r\nBcc: evil@z.com";
        assert_eq!(build(&m), Err(MimeError::HeaderInjection("subject")));
        let mut m = base();
        m.to = &["a@b.com\r\nBcc: e@z.com"];
        assert!(build(&m).is_err());
        let mut m = base();
        m.to = &["a@b.com, c@d.com"];
        assert_eq!(build(&m), Err(MimeError::BadAddress));
        m.to = &[];
        assert_eq!(build(&m), Err(MimeError::NoRecipients));
        assert_eq!(b64(b"hello"), "aGVsbG8=");
    }
}
