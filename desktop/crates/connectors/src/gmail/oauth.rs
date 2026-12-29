//! Desktop OAuth (loopback redirect + PKCE S256 + state). Pure functions: no network, no secrets stored.

use sha2::{Digest, Sha256};

pub const AUTH_ENDPOINT: &str = lumina_desktop_config::GOOGLE_OAUTH_AUTHORIZE;
/// Minimum scope for read sync. Sending/modifying scopes are requested by later tasks only.
pub const SCOPES: [&str; 1] = ["https://www.googleapis.com/auth/gmail.readonly"];

fn b64url(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let n = (chunk[0] as u32) << 16 | (*chunk.get(1).unwrap_or(&0) as u32) << 8 | *chunk.get(2).unwrap_or(&0) as u32;
        for i in 0..=chunk.len() {
            out.push(T[((n >> (18 - 6 * i)) & 63) as usize] as char);
        }
    }
    out
}

fn pct(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

#[derive(Debug)]
pub struct LoginAttempt {
    pub state: String,
    /// Secret; must stay native-side and is never logged.
    code_verifier: String,
    pub code_challenge: String,
}

impl LoginAttempt {
    /// `entropy`: 64 random bytes (32 for state, 32 for verifier).
    pub fn from_entropy(entropy: &[u8; 64]) -> Self {
        let verifier = b64url(&entropy[32..]);
        let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
        LoginAttempt { state: b64url(&entropy[..32]), code_verifier: verifier, code_challenge: challenge }
    }

    pub fn generate() -> Result<Self, getrandom::Error> {
        let mut e = [0u8; 64];
        getrandom::fill(&mut e)?;
        Ok(Self::from_entropy(&e))
    }

    pub fn code_verifier(&self) -> &str {
        &self.code_verifier
    }

    pub fn authorization_url(&self, client_id: &str, redirect_uri: &str) -> String {
        format!(
            "{AUTH_ENDPOINT}?client_id={}&redirect_uri={}&response_type=code&scope={}&state={}&code_challenge={}&code_challenge_method=S256&access_type=offline",
            pct(client_id), pct(redirect_uri), pct(&SCOPES.join(" ")), self.state, self.code_challenge
        )
    }

    /// Validates the loopback callback query. Returns the authorization code only when the state matches.
    pub fn validate_callback(&self, query: &str) -> Result<String, CallbackError> {
        let (code, state, error) = callback_fields(query);
        if error.is_some() {
            return Err(CallbackError::Cancelled); // user denied/cancelled; detail text is not propagated
        }
        // Constant-time-ish compare is unnecessary for a one-shot local value, but length is checked first.
        match (state, code) {
            (Some(s), Some(c)) if s == self.state && !c.is_empty() => Ok(c),
            (Some(_), _) => Err(CallbackError::StateMismatch),
            _ => Err(CallbackError::Invalid),
        }
    }
}

fn callback_fields(query: &str) -> (Option<String>, Option<String>, Option<String>) {
    let (mut code, mut state, mut error) = (None, None, None);
    for pair in query.trim_start_matches('?').split('&') {
        match pair.split_once('=') {
            Some(("code", v)) => code = Some(v.to_owned()),
            Some(("state", v)) => state = Some(v.to_owned()),
            Some(("error", v)) => error = Some(v.to_owned()),
            _ => {}
        }
    }
    (code, state, error)
}

#[derive(Debug, PartialEq, Eq)]
pub enum CallbackError {
    Cancelled,
    StateMismatch,
    Invalid,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_matches_rfc7636_vector() {
        // RFC 7636 appendix B: verifier -> challenge.
        let challenge = b64url(&Sha256::digest(b"dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"));
        assert_eq!(challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn url_has_min_scope_state_and_s256() {
        let a = LoginAttempt::from_entropy(&std::array::from_fn(|i| i as u8));
        let url = a.authorization_url("client id", "http://127.0.0.1:5555/cb");
        assert!(url.contains("gmail.readonly") && !url.contains("gmail.modify") && !url.contains("gmail.send"));
        assert!(url.contains("code_challenge_method=S256") && url.contains(&format!("state={}", a.state)));
        assert!(!url.contains(a.code_verifier()), "verifier never leaves the app in the URL");
        assert!(url.contains("client%20id"));
    }

    #[test]
    fn callback_cancel_mismatch_and_success() {
        let a = LoginAttempt::from_entropy(&[1u8; 64]);
        assert_eq!(a.validate_callback("error=access_denied&state=x"), Err(CallbackError::Cancelled));
        assert_eq!(a.validate_callback("code=abc&state=wrong"), Err(CallbackError::StateMismatch));
        assert_eq!(a.validate_callback("code=abc"), Err(CallbackError::Invalid));
        assert_eq!(a.validate_callback(&format!("code=abc&state={}", a.state)), Ok("abc".into()));
        let b = LoginAttempt::generate().unwrap();
        assert_ne!(a.state, b.state);
    }
}
