//! FTS fixtures (TASK-010): Vietnamese/English, diacritics, duplicate names across channels, scoping, injection.
use lumina_storage::*;

fn store() -> Store {
    let s = Store::open_in_memory().unwrap();
    s.insert_account("a1", "gmail", "email", "u1", "One")
        .unwrap();
    s.insert_account("a2", "zalo", "personal", "u2", "Two")
        .unwrap();
    s
}
fn ids(h: Vec<SearchHit>) -> Vec<String> {
    let mut v: Vec<String> = h.into_iter().map(|h| h.resource_id).collect();
    v.sort();
    v
}
fn acc(a: &[&str]) -> Vec<String> {
    a.iter().map(|s| s.to_string()).collect()
}

#[test]
fn vietnamese_with_and_without_diacritics_and_prefix() {
    let s = store();
    s.index_text(
        "conversation",
        "a1",
        "c1",
        "Họp kế hoạch quý tư Nguyễn Văn Ánh",
    )
    .unwrap();
    s.index_text("conversation", "a1", "c2", "Meeting agenda for Q4")
        .unwrap();
    for q in ["ke hoach", "kế hoạch", "nguyen van anh", "NGUYỄN", "agen"] {
        assert!(
            !s.search(q, &acc(&["a1"]), &[], 50).unwrap().is_empty(),
            "{q}"
        );
    }
    assert_eq!(
        ids(s.search("hoach", &acc(&["a1"]), &[], 50).unwrap()),
        vec!["c1"]
    );
    assert!(s
        .search("không-tồn-tại", &acc(&["a1"]), &[], 50)
        .unwrap()
        .is_empty());
}

#[test]
fn same_name_other_channel_and_account_scoping() {
    let s = store();
    s.index_text("conversation", "a1", "e1", "Anh Minh báo giá")
        .unwrap();
    s.index_text("conversation", "a2", "z1", "Anh Minh báo giá")
        .unwrap();
    s.index_text("contact", "", "k1", "Anh Minh").unwrap();
    assert_eq!(
        ids(s.search("minh", &acc(&["a1"]), &[], 50).unwrap()),
        vec!["e1"],
        "other account and contacts excluded"
    );
    assert_eq!(
        ids(s.search("minh", &acc(&["a1", "a2"]), &[], 50).unwrap()),
        vec!["e1", "z1"],
        "same name stays separate rows"
    );
    assert_eq!(
        ids(s.search("minh", &acc(&["a1"]), &["contact"], 50).unwrap()),
        vec!["e1", "k1"]
    );
    assert!(
        s.search("minh", &[], &[], 50).unwrap().is_empty(),
        "no accounts selected -> nothing"
    );
}

#[test]
fn html_is_not_indexed_and_query_syntax_cannot_inject() {
    let s = store();
    s.index_text(
        "message",
        "a1",
        "m1",
        "<p>Xin chào</p><script>token=SECRET123</script><style>.x{}</style> báo cáo",
    )
    .unwrap();
    assert!(
        s.search("SECRET123", &acc(&["a1"]), &[], 50)
            .unwrap()
            .is_empty(),
        "script body never indexed"
    );
    assert!(
        s.search("script", &acc(&["a1"]), &[], 50)
            .unwrap()
            .is_empty(),
        "tags never indexed"
    );
    assert_eq!(
        s.search("bao cao", &acc(&["a1"]), &[], 50).unwrap().len(),
        1
    );
    for evil in [
        "\" OR 1=1 --",
        "* NOT chao",
        "a1:chao",
        "NEAR(",
        "\"\"",
        "'; DROP TABLE accounts;--",
    ] {
        assert!(s.search(evil, &acc(&["a1"]), &[], 50).is_ok(), "{evil}");
    }
    s.remove_from_index("message", "m1").unwrap();
    assert!(s.search("chao", &acc(&["a1"]), &[], 50).unwrap().is_empty());
}
