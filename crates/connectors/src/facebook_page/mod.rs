//! Facebook Page publishing rules (pure). A personal profile is never a Page. Required Page role and
//! permission scopes are UNVERIFIED placeholders until tested on a permitted Page; they are data, not claims.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccountKind {
    Page,
    PersonalProfile,
}

#[derive(Debug, PartialEq, Eq)]
pub enum PageIssue {
    NotAPage,
    MissingRole,
    MissingScope(&'static str),
}

pub const REQUIRED_SCOPES: [&str; 2] = ["pages_manage_posts", "pages_read_engagement"];
const POSTING_ROLES: [&str; 3] = ["ADMIN", "EDITOR", "MODERATOR"];

pub fn check_page_account(kind: AccountKind, roles: &[&str], granted_scopes: &[&str]) -> Vec<PageIssue> {
    if kind != AccountKind::Page {
        return vec![PageIssue::NotAPage];
    }
    let mut v = vec![];
    if !roles.iter().any(|r| POSTING_ROLES.contains(r)) {
        v.push(PageIssue::MissingRole);
    }
    for s in REQUIRED_SCOPES {
        if !granted_scopes.contains(&s) {
            v.push(PageIssue::MissingScope(s));
        }
    }
    v
}

#[derive(Debug, PartialEq, Eq)]
pub enum TargetResult {
    Published,
    Failed,
    Unknown,
}

/// Aggregate over targets: only some succeeded => partially_published; retry list excludes successes.
pub fn aggregate(results: &[(&str, TargetResult)]) -> (&'static str, Vec<String>) {
    let ok = results.iter().filter(|(_, r)| *r == TargetResult::Published).count();
    let retry: Vec<String> = results.iter().filter(|(_, r)| *r == TargetResult::Failed).map(|(t, _)| (*t).to_owned()).collect();
    let state = if ok == results.len() && !results.is_empty() { "published" } else if ok > 0 { "partially_published" } else { "not_published" };
    (state, retry)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn personal_profile_is_never_a_page_and_roles_scopes_are_checked() {
        assert_eq!(check_page_account(AccountKind::PersonalProfile, &["ADMIN"], &REQUIRED_SCOPES), vec![PageIssue::NotAPage]);
        assert_eq!(check_page_account(AccountKind::Page, &["ANALYST"], &["pages_read_engagement"]), vec![PageIssue::MissingRole, PageIssue::MissingScope("pages_manage_posts")]);
        assert!(check_page_account(AccountKind::Page, &["EDITOR"], &REQUIRED_SCOPES).is_empty());
    }

    #[test]
    fn partial_multi_target_retries_only_failed() {
        let (s, retry) = aggregate(&[("t1", TargetResult::Published), ("t2", TargetResult::Failed), ("t3", TargetResult::Unknown)]);
        assert_eq!(s, "partially_published");
        assert_eq!(retry, vec!["t2"], "published never retried; unknown needs reconcile, not retry");
        assert_eq!(aggregate(&[("t1", TargetResult::Failed)]).0, "not_published");
    }
}
