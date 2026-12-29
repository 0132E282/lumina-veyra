//! Store, dispatch and schedule rules on a temporary folder. No account, keychain or network is touched.
use super::*;

struct Dir(PathBuf);
impl Dir {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("lumina-publishing-test-{}", random_id().unwrap())))
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

const NOW: i64 = 1_800_000_000;

fn page(account: &str) -> TargetRequest {
    TargetRequest {
        kind: Kind::Page,
        account: account.into(),
        owner: String::new(),
        page_name: None,
        label: format!("Page {account}"),
    }
}
fn profile(owner: &str, page_name: Option<&str>) -> TargetRequest {
    TargetRequest {
        kind: Kind::Profile,
        account: "default".into(),
        owner: owner.into(),
        page_name: page_name.map(Into::into),
        label: format!("FB {owner}"),
    }
}
fn request(targets: Vec<TargetRequest>, scheduled_at: Option<i64>) -> SubmitRequest {
    SubmitRequest {
        draft_id: "draft-1".into(),
        message: "xin chào".into(),
        scheduled_at,
        media: vec![],
        targets,
    }
}
fn states(dir: &Path) -> Vec<State> {
    store::read(dir)
        .unwrap()
        .iter()
        .flat_map(|job| job.targets.iter().map(|target| target.state))
        .collect()
}

#[tokio::test]
async fn one_failure_does_not_block_the_other_destinations() {
    let dir = Dir::new();
    let manual = TargetRequest {
        kind: Kind::Manual,
        account: String::new(),
        owner: String::new(),
        page_name: None,
        label: "LinkedIn".into(),
    };
    let job = create_job(
        &dir.0,
        request(vec![page("1"), page("2"), page("3"), manual], None),
        NOW,
    )
    .unwrap();
    assert_eq!(
        states(&dir.0),
        [
            State::Sending,
            State::Sending,
            State::Sending,
            State::Manual
        ]
    );
    for target in &job.targets[..3] {
        send_target(&dir.0, &job.id, &target.id, |_, target| async move {
            match target.account.as_str() {
                "1" => Outcome::new(State::Failed, "từ chối"),
                "2" => Outcome::new(State::Unknown, "chưa rõ"),
                _ => Outcome {
                    state: State::Published,
                    detail: "ok".into(),
                    post_id: Some("3_9".into()),
                },
            }
        })
        .await
        .unwrap();
    }
    assert_eq!(
        states(&dir.0),
        [
            State::Failed,
            State::Unknown,
            State::Published,
            State::Manual
        ]
    );
    assert_eq!(
        store::read(&dir.0).unwrap()[0].targets[2]
            .post_id
            .as_deref(),
        Some("3_9")
    );
    // A finished destination cannot be sent a second time.
    assert!(send_target(&dir.0, &job.id, "0", |_, _| async {
        Outcome::new(State::Published, "")
    })
    .await
    .is_err());
}

#[test]
fn repeats_are_refused_per_account_until_the_outcome_is_settled() {
    let dir = Dir::new();
    create_job(
        &dir.0,
        request(vec![page("1"), profile("100", None)], None),
        NOW,
    )
    .unwrap();
    assert!(create_job(&dir.0, request(vec![page("1")], None), NOW).is_err());
    assert!(create_job(&dir.0, request(vec![profile("100", None)], None), NOW).is_err());
    // Another account and another identity of the same account are separate destinations.
    create_job(
        &dir.0,
        request(
            vec![
                page("2"),
                profile("200", None),
                profile("100", Some("Web WL")),
            ],
            None,
        ),
        NOW,
    )
    .unwrap();
    store::update(&dir.0, |jobs| {
        for target in &mut jobs[0].targets {
            target.state = State::Unknown;
        }
        Ok(())
    })
    .unwrap();
    assert!(create_job(&dir.0, request(vec![page("1")], None), NOW + 10 * 86400).is_err());
    store::update(&dir.0, |jobs| {
        for target in &mut jobs[0].targets {
            target.state = State::Failed;
        }
        Ok(())
    })
    .unwrap();
    create_job(&dir.0, request(vec![page("1")], None), NOW).unwrap();
}

#[test]
fn rejected_requests_save_nothing() {
    let dir = Dir::new();
    let media = vec![MediaRef {
        blob: "a".repeat(64),
        name: "a.png".into(),
        mime: "image/png".into(),
        size: 3,
    }];
    let mut with_media = request(vec![profile("100", None)], None);
    with_media.media = media;
    assert!(create_job(&dir.0, with_media, NOW).is_err());
    assert!(create_job(&dir.0, request(vec![], None), NOW).is_err());
    assert!(create_job(&dir.0, request(vec![page("x")], None), NOW).is_err());
    assert!(create_job(&dir.0, request(vec![page("1"), page("1")], None), NOW).is_err());
    assert!(create_job(&dir.0, request(vec![page("1")], Some(NOW + 599)), NOW).is_err());
    assert!(create_job(&dir.0, request(vec![profile("", None)], None), NOW).is_err());
    assert!(create_job(
        &dir.0,
        request(vec![profile("100", None)], Some(NOW + 30)),
        NOW
    )
    .is_err());
    assert!(states(&dir.0).is_empty());
}

#[test]
fn due_posts_fire_once_and_late_ones_are_missed() {
    assert_eq!(due_action(100, 99, 0, true), DueAction::Wait);
    assert_eq!(due_action(100, 100, 0, true), DueAction::Fire);
    assert_eq!(due_action(100, 100 + GRACE, 0, false), DueAction::Wait);
    assert_eq!(due_action(100, 101 + GRACE, 0, true), DueAction::Missed);
    // The service was not running at the scheduled time.
    assert_eq!(due_action(100, 105, 101, true), DueAction::Missed);

    let dir = Dir::new();
    let job = create_job(
        &dir.0,
        request(
            vec![profile("100", None), profile("200", None)],
            Some(NOW + 600),
        ),
        NOW,
    )
    .unwrap();
    assert!(claim_due(&dir.0, NOW, NOW, |_| true).unwrap().is_empty());
    let claimed = claim_due(&dir.0, NOW + 601, NOW, |target| target.owner == "100").unwrap();
    assert_eq!(claimed, [(job.id.clone(), "0".to_owned())]);
    assert!(
        claim_due(&dir.0, NOW + 602, NOW, |target| target.owner == "100")
            .unwrap()
            .is_empty()
    );
    assert_eq!(states(&dir.0), [State::Sending, State::Queued]);
    assert!(claim_due(&dir.0, NOW + 601 + GRACE, NOW, |_| true)
        .unwrap()
        .is_empty());
    assert_eq!(states(&dir.0), [State::Sending, State::Missed]);
    // Ready again later: still missed until the user asks.
    assert!(claim_due(&dir.0, NOW + 5000, NOW, |_| true)
        .unwrap()
        .is_empty());
    let missed = TargetRef {
        job_id: job.id.clone(),
        target_id: "1".into(),
        published: false,
    };
    claim_missed(&dir.0, &missed, NOW + 5000).unwrap();
    assert!(claim_missed(&dir.0, &missed, NOW + 5000).is_err());
}

#[test]
fn a_missed_post_reposted_by_hand_cannot_also_run_from_the_queue() {
    let dir = Dir::new();
    let job = create_job(
        &dir.0,
        request(vec![profile("100", None)], Some(NOW + 600)),
        NOW,
    )
    .unwrap();
    claim_due(&dir.0, NOW + 5000, NOW + 4000, |_| true).unwrap();
    create_job(
        &dir.0,
        request(vec![profile("100", None)], None),
        NOW + 5000,
    )
    .unwrap();
    assert!(claim_missed(
        &dir.0,
        &TargetRef {
            job_id: job.id,
            target_id: "0".into(),
            published: false
        },
        NOW + 5001
    )
    .is_err());
}

#[test]
fn cancelling_and_restarting_keep_the_queue_honest() {
    let dir = Dir::new();
    let job = create_job(
        &dir.0,
        request(
            vec![profile("100", None), profile("200", None)],
            Some(NOW + 600),
        ),
        NOW,
    )
    .unwrap();
    let first = TargetRef {
        job_id: job.id.clone(),
        target_id: "0".into(),
        published: false,
    };
    move_target(&dir.0, &first, State::Queued, State::Cancelled, "x").unwrap();
    // Restart after the time passed: the remaining one is missed, not sent.
    assert!(claim_due(&dir.0, NOW + 700, NOW + 650, |_| true)
        .unwrap()
        .is_empty());
    assert_eq!(states(&dir.0), [State::Cancelled, State::Missed]);
    store::update(&dir.0, |jobs| {
        jobs[0].targets[1].state = State::Sending;
        jobs[0].targets[1].runner = Some("another-process".into());
        interrupt(jobs, NOW + 2000, 0);
        Ok(())
    })
    .unwrap();
    assert_eq!(states(&dir.0), [State::Cancelled, State::Unknown]);
}

#[test]
fn a_damaged_history_is_never_overwritten() {
    let dir = Dir::new();
    std::fs::create_dir_all(&dir.0).unwrap();
    std::fs::write(dir.0.join("jobs.json"), b"{broken").unwrap();
    assert!(create_job(&dir.0, request(vec![page("1")], None), NOW).is_err());
    assert_eq!(std::fs::read(dir.0.join("jobs.json")).unwrap(), b"{broken");
    assert!(store::scheduler_lock(&dir.0).is_some());
}

#[cfg(unix)]
#[test]
fn history_is_owner_only_and_the_scheduler_lock_is_exclusive() {
    use std::os::unix::fs::PermissionsExt;
    let dir = Dir::new();
    create_job(&dir.0, request(vec![page("1")], None), NOW).unwrap();
    assert_eq!(
        std::fs::metadata(dir.0.join("jobs.json"))
            .unwrap()
            .permissions()
            .mode()
            & 0o777,
        0o600
    );
    let held = store::scheduler_lock(&dir.0).unwrap();
    assert!(store::scheduler_lock(&dir.0).is_none());
    drop(held);
}
