//! Gmail sync logic against a scripted fake GmailApi. Mock evidence only: no OAuth client, no network,
//! no real Gmail account was used, and nothing here shows the real Gmail API behaves this way.
use lumina_veyra_connectors::gmail::sync::*;
use lumina_veyra_store::Store;
use std::cell::RefCell;
use std::collections::VecDeque;

fn m(id: &str, thread: &str) -> GmailMessage {
    GmailMessage { id: id.into(), thread_id: thread.into(), subject: "s".into(), snippet: "x".into(), internal_date_ms: 1 }
}

#[derive(Default)]
struct Fake {
    pages: Vec<(Option<String>, BackfillPage)>,
    history: RefCell<VecDeque<Result<HistoryPage, GmailError>>>,
    list_errors: RefCell<VecDeque<GmailError>>,
}

impl GmailApi for Fake {
    fn list_messages(&self, token: Option<&str>) -> Result<BackfillPage, GmailError> {
        if let Some(e) = self.list_errors.borrow_mut().pop_front() {
            return Err(e);
        }
        let (_, p) = self.pages.iter().find(|(t, _)| t.as_deref() == token).expect("scripted page");
        Ok(BackfillPage { messages: p.messages.clone(), next_page_token: p.next_page_token.clone(), history_id: p.history_id.clone() })
    }
    fn history_list(&self, _start: &str, _token: Option<&str>) -> Result<HistoryPage, GmailError> {
        self.history.borrow_mut().pop_front().expect("scripted history")
    }
}

fn bp(msgs: Vec<GmailMessage>, next: Option<&str>, hist: &str) -> BackfillPage {
    BackfillPage { messages: msgs, next_page_token: next.map(str::to_owned), history_id: hist.into() }
}

fn store() -> Store {
    let s = Store::open_in_memory().unwrap();
    s.insert_account("a1", "gmail", "email", "u1", "One").unwrap();
    s.insert_account("a2", "gmail", "email", "u2", "Two").unwrap();
    s
}

fn two_page_fake() -> Fake {
    Fake { pages: vec![(None, bp(vec![m("m1", "t1")], Some("p2"), "100")), (Some("p2".into()), bp(vec![m("m2", "t1")], None, "105"))], ..Default::default() }
}

#[test]
fn full_backfill_then_incremental_with_delete() {
    let s = store();
    let api = two_page_fake();
    assert_eq!(sync(&s, &api, "a1", 1).unwrap(), GmailSyncOutcome::BackfillComplete { pages: 2 });
    assert_eq!(s.message_count("a1").unwrap(), 2);
    // Cursor is the historyId captured at the START of backfill, so nothing between pages is missed.
    assert_eq!(s.sync_cursor("a1", "gmail").unwrap().as_deref(), Some("h:100"));
    api.history.borrow_mut().push_back(Ok(HistoryPage { added: vec![m("m3", "t2")], deleted_ids: vec!["m1".into()], history_id: "120".into(), next_page_token: None }));
    assert_eq!(sync(&s, &api, "a1", 2).unwrap(), GmailSyncOutcome::Incremental { added: 1, deleted: 1 });
    assert_eq!(s.message_count("a1").unwrap(), 3);
    assert_eq!(s.deleted_message_count("a1").unwrap(), 1);
    assert_eq!(s.sync_cursor("a1", "gmail").unwrap().as_deref(), Some("h:120"));
}

#[test]
fn history_expired_resets_cursor_keeps_cache_and_rebackfills() {
    let s = store();
    let api = two_page_fake();
    sync(&s, &api, "a1", 1).unwrap();
    api.history.borrow_mut().push_back(Err(GmailError::HistoryExpired));
    assert_eq!(sync(&s, &api, "a1", 2).unwrap(), GmailSyncOutcome::ResetToBackfill);
    assert_eq!(s.sync_cursor("a1", "gmail").unwrap(), None);
    assert_eq!(s.message_count("a1").unwrap(), 2, "cache not wiped by reset");
    assert_eq!(sync(&s, &api, "a1", 3).unwrap(), GmailSyncOutcome::BackfillComplete { pages: 2 });
    assert_eq!(s.message_count("a1").unwrap(), 2, "re-backfill upserts, no duplicates");
}

#[test]
fn interrupted_backfill_resumes_from_committed_page() {
    let s = store();
    let api = two_page_fake();
    api.list_errors.borrow_mut().extend([GmailError::Timeout]);
    assert_eq!(sync(&s, &api, "a1", 1).unwrap(), GmailSyncOutcome::RetryLater);
    assert_eq!(s.sync_cursor("a1", "gmail").unwrap(), None);
    // Fail on the second page: first page stays committed with a resumable cursor.
    let api2 = two_page_fake();
    api2.list_errors.borrow_mut().extend([GmailError::RateLimited]);
    // Consume the first call successfully by pre-popping nothing; emulate failure after page 1 via a wrapper.
    struct FailSecond<'a>(&'a Fake, RefCell<u32>);
    impl GmailApi for FailSecond<'_> {
        fn list_messages(&self, t: Option<&str>) -> Result<BackfillPage, GmailError> {
            *self.1.borrow_mut() += 1;
            if *self.1.borrow() == 2 { Err(GmailError::Timeout) } else { self.0.list_messages(t) }
        }
        fn history_list(&self, s: &str, t: Option<&str>) -> Result<HistoryPage, GmailError> { self.0.history_list(s, t) }
    }
    let plain = two_page_fake();
    let flaky = FailSecond(&plain, RefCell::new(0));
    assert_eq!(sync(&s, &flaky, "a1", 2).unwrap(), GmailSyncOutcome::RetryLater);
    assert_eq!(s.message_count("a1").unwrap(), 1);
    assert_eq!(s.sync_cursor("a1", "gmail").unwrap().as_deref(), Some("b:p2|100"));
    assert_eq!(sync(&s, &plain, "a1", 3).unwrap(), GmailSyncOutcome::BackfillComplete { pages: 1 });
    assert_eq!(s.message_count("a1").unwrap(), 2);
    assert_eq!(s.sync_cursor("a1", "gmail").unwrap().as_deref(), Some("h:100"));
}

#[test]
fn two_accounts_never_mix_even_with_identical_remote_ids() {
    let s = store();
    let api = two_page_fake();
    sync(&s, &api, "a1", 1).unwrap();
    sync(&s, &api, "a2", 1).unwrap();
    assert_eq!(s.message_count("a1").unwrap(), 2);
    assert_eq!(s.message_count("a2").unwrap(), 2);
    api.history.borrow_mut().push_back(Ok(HistoryPage { added: vec![], deleted_ids: vec!["m1".into()], history_id: "9".into(), next_page_token: None }));
    sync(&s, &api, "a1", 2).unwrap();
    assert_eq!(s.deleted_message_count("a1").unwrap(), 1);
    assert_eq!(s.deleted_message_count("a2").unwrap(), 0);
}

#[test]
fn unauthorized_marks_reauth_and_reconnect_resumes_without_losing_cursor() {
    let s = store();
    s.set_account_state("a1", "connected", Some("ref")).unwrap();
    let api = two_page_fake();
    sync(&s, &api, "a1", 1).unwrap();
    api.history.borrow_mut().push_back(Err(GmailError::Unauthorized));
    assert_eq!(sync(&s, &api, "a1", 2).unwrap(), GmailSyncOutcome::ReauthRequired);
    assert_eq!(s.account_state("a1").unwrap(), "reauth_required");
    s.set_account_state("a1", "connected", Some("ref")).unwrap(); // reconnect (vault flow covered in core tests)
    api.history.borrow_mut().push_back(Ok(HistoryPage { added: vec![], deleted_ids: vec![], history_id: "101".into(), next_page_token: None }));
    assert_eq!(sync(&s, &api, "a1", 3).unwrap(), GmailSyncOutcome::Incremental { added: 0, deleted: 0 });
    assert_eq!(s.sync_cursor("a1", "gmail").unwrap().as_deref(), Some("h:101"));
}

#[test]
fn history_pages_are_all_applied_before_cursor_advances() {
    let s = store();
    let api = two_page_fake();
    sync(&s, &api, "a1", 1).unwrap();
    api.history.borrow_mut().push_back(Ok(HistoryPage { added: vec![m("m3", "t2")], deleted_ids: vec![], history_id: "120".into(), next_page_token: Some("next".into()) }));
    api.history.borrow_mut().push_back(Err(GmailError::Timeout));
    assert_eq!(sync(&s, &api, "a1", 2).unwrap(), GmailSyncOutcome::RetryLater);
    assert_eq!(s.sync_cursor("a1", "gmail").unwrap().as_deref(), Some("h:100"));
    assert_eq!(s.message_count("a1").unwrap(), 2);
    api.history.borrow_mut().push_back(Ok(HistoryPage { added: vec![m("m3", "t2")], deleted_ids: vec![], history_id: "120".into(), next_page_token: Some("next".into()) }));
    api.history.borrow_mut().push_back(Ok(HistoryPage { added: vec![m("m4", "t3")], deleted_ids: vec![], history_id: "121".into(), next_page_token: None }));
    assert_eq!(sync(&s, &api, "a1", 3).unwrap(), GmailSyncOutcome::Incremental { added: 2, deleted: 0 });
    assert_eq!(s.sync_cursor("a1", "gmail").unwrap().as_deref(), Some("h:121"));
    assert_eq!(s.message_count("a1").unwrap(), 4);
}
