//! Eligibility decision from probe results (supplied by a future real probe; never assumed).

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProbeResult {
    /// App/use-case approved for Direct Post by the provider.
    pub direct_post_approved: bool,
    pub account_eligible: bool,
    /// Privacy levels the creator may post with (as returned by the provider).
    pub allowed_privacy: Vec<String>,
    pub consent_captured: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    /// Direct post allowed ONLY with these privacy levels.
    Direct { privacy: Vec<String> },
    /// Posting limited to private/self-only content; no public auto-post.
    PrivateOnly,
    /// Show manual export/handoff instead.
    ManualHandoff { reason: &'static str },
}

pub fn decide(p: Option<&ProbeResult>) -> Decision {
    let Some(p) = p else { return Decision::ManualHandoff { reason: "chưa kiểm tra điều kiện (probe chưa chạy)" } };
    if !p.direct_post_approved { return Decision::ManualHandoff { reason: "ứng dụng chưa được duyệt Direct Post" } }
    if !p.account_eligible { return Decision::ManualHandoff { reason: "tài khoản không đủ điều kiện" } }
    if !p.consent_captured { return Decision::ManualHandoff { reason: "thiếu xác nhận đồng ý của người dùng" } }
    let public = p.allowed_privacy.iter().any(|x| x == "PUBLIC_TO_EVERYONE");
    if p.allowed_privacy.is_empty() { Decision::ManualHandoff { reason: "không có mức riêng tư nào được phép" } }
    else if public { Decision::Direct { privacy: p.allowed_privacy.clone() } }
    else { Decision::PrivateOnly }
}

/// Metadata exported for manual upload: plain data, no tokens.
pub fn handoff_metadata(caption: &str, hashtags: &[&str], aspect: &str, duration_s: u32) -> String {
    let tags = hashtags.iter().map(|t| format!("#{}", t.trim_start_matches('#'))).collect::<Vec<_>>().join(" ");
    format!("caption: {caption}\nhashtags: {tags}\naspect: {aspect}\nduration_seconds: {duration_s}\nnote: tải video thủ công trong ứng dụng TikTok; ứng dụng này không đăng thay bạn\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p() -> ProbeResult {
        ProbeResult { direct_post_approved: true, account_eligible: true, allowed_privacy: vec!["PUBLIC_TO_EVERYONE".into(), "SELF_ONLY".into()], consent_captured: true }
    }

    #[test]
    fn default_is_manual_and_each_gate_blocks_direct_post() {
        assert!(matches!(decide(None), Decision::ManualHandoff { .. }));
        let mut a = p(); a.direct_post_approved = false;
        assert!(matches!(decide(Some(&a)), Decision::ManualHandoff { .. }));
        let mut a = p(); a.account_eligible = false;
        assert!(matches!(decide(Some(&a)), Decision::ManualHandoff { .. }));
        let mut a = p(); a.consent_captured = false;
        assert!(matches!(decide(Some(&a)), Decision::ManualHandoff { .. }));
        let mut a = p(); a.allowed_privacy = vec!["SELF_ONLY".into()];
        assert_eq!(decide(Some(&a)), Decision::PrivateOnly);
        assert!(matches!(decide(Some(&p())), Decision::Direct { .. }));
    }

    #[test]
    fn handoff_has_no_secrets_and_is_plain() {
        let m = handoff_metadata("Xin chào", &["tet", "#vui"], "9:16", 30);
        assert!(m.contains("#tet #vui") && m.contains("9:16") && !m.to_lowercase().contains("token"));
    }
}
