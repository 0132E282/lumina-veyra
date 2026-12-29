//! Local snapshots of Facebook groups scoped to a browser slot and platform account.
use super::{Result, Store};
use rusqlite::{params, OptionalExtension};
use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FacebookGroup {
    pub id: String,
    pub name: String,
    pub image: Option<String>,
    pub source_id: Option<String>,
    pub source_link: Option<String>,
}

type SnapshotFields = (Option<String>, Option<String>, Option<String>);
type SourceIndex = HashMap<String, Option<String>>;

fn previous_groups(
    tx: &rusqlite::Transaction<'_>,
    slot: &str,
    owner: &str,
) -> Result<(HashMap<String, SnapshotFields>, SourceIndex, SourceIndex)> {
    let mut previous = HashMap::new();
    let mut previous_links: HashMap<String, Option<String>> = HashMap::new();
    let mut previous_sources: HashMap<String, Option<String>> = HashMap::new();
    {
        let mut stmt =
            tx.prepare("SELECT local_key,source_id,source_link,image FROM \"groups\" WHERE slot=?1 AND owner_id=?2")?;
        let rows = stmt.query_map(params![slot, owner], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })?;
        for row in rows {
            let (id, source_id, source_link, image) = row?;
            for (index, key) in [
                (&mut previous_links, &source_link),
                (&mut previous_sources, &source_id),
            ] {
                if let Some(key) = key {
                    index
                        .entry(key.clone())
                        .and_modify(|existing| *existing = None)
                        .or_insert_with(|| Some(id.clone()));
                }
            }
            previous.insert(id, (source_id, source_link, image));
        }
    }
    Ok((previous, previous_links, previous_sources))
}

impl Store {
    /// `None` distinguishes an unimported legacy snapshot from an empty snapshot.
    pub fn facebook_groups(&self, slot: &str, owner: &str) -> Result<Option<Vec<FacebookGroup>>> {
        self.with_conn(|conn| {
            let exists = conn.query_row("SELECT 1 FROM facebook_group_snapshots WHERE slot=?1 AND owner_id=?2", params![slot, owner], |_| Ok(())).optional()?.is_some();
            if !exists { return Ok(None); }
            let mut stmt = conn.prepare("SELECT local_key,name,image,source_id,source_link FROM \"groups\" WHERE slot=?1 AND owner_id=?2 ORDER BY local_key")?;
            let groups = stmt.query_map(params![slot, owner], |row| Ok(FacebookGroup { id: row.get(0)?, name: row.get(1)?, image: row.get(2)?, source_id: row.get(3)?, source_link: row.get(4)? }))?.collect::<std::result::Result<Vec<_>, _>>()?;
            Ok(Some(groups))
        })
    }
    /// A legacy import never overwrites a newer snapshot; replacement is atomic.
    pub fn save_facebook_groups(
        &self,
        slot: &str,
        owner: &str,
        groups: &[FacebookGroup],
        only_if_missing: bool,
        group_base_url: &str,
    ) -> Result<()> {
        self.with_tx(|tx| {
            let inserted = tx.execute("INSERT OR IGNORE INTO facebook_group_snapshots(slot,owner_id) VALUES (?1,?2)", params![slot, owner])?;
            if only_if_missing && inserted == 0 { return Ok(()); }
            let (previous, previous_links, previous_sources) = previous_groups(tx, slot, owner)?;
            tx.execute("DELETE FROM \"groups\" WHERE slot=?1 AND owner_id=?2", params![slot, owner])?;
            let mut insert = tx.prepare("INSERT INTO \"groups\"(slot,owner_id,local_key,name,image,source_id,source_link) VALUES (?1,?2,?3,?4,?5,?6,?7)")?;
            for group in groups {
                let link_from_id = format!("{}{}/", group_base_url, group.id);
                let prior_id = group.source_link.as_ref().and_then(|link| previous_links.get(link))
                    .or_else(|| previous_links.get(&link_from_id)).and_then(Option::as_ref)
                    .or_else(|| group.source_id.as_ref().and_then(|id| previous_sources.get(id)).and_then(Option::as_ref));
                let prior = previous.get(&group.id).or_else(|| prior_id.and_then(|id| previous.get(id)))
                    .filter(|item| !matches!((&group.source_id, &item.0), (Some(new), Some(old)) if new != old));
                let source_id = group.source_id.as_ref().or_else(|| prior.and_then(|item| item.0.as_ref()));
                let source_link = group.source_link.as_ref().or_else(|| prior.and_then(|item| item.1.as_ref()));
                let image = group.image.as_ref().or_else(|| prior.and_then(|item| item.2.as_ref()));
                let local_key = source_id.filter(|id| !id.is_empty() && id.len() <= 30 && id.bytes().all(|b| b.is_ascii_digit())).unwrap_or(&group.id);
                insert.execute(params![slot, owner, local_key, group.name, image, source_id, source_link])?;
            }
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn source_metadata_round_trips_and_survives_later_partial_snapshots() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("test.db"), &dir.path().join("backup")).unwrap();
        let group = FacebookGroup {
            id: "slug".into(),
            name: "Group".into(),
            image: Some("data:image/jpeg;base64,YWJj".into()),
            source_id: Some("123".into()),
            source_link: Some("https://www.facebook.com/groups/slug/".into()),
        };
        store
            .save_facebook_groups(
                "slot",
                "owner",
                &[group.clone()],
                false,
                "https://www.facebook.com/groups/",
            )
            .unwrap();
        let partial = FacebookGroup {
            image: None,
            source_id: None,
            source_link: None,
            ..group.clone()
        };
        store
            .save_facebook_groups(
                "slot",
                "owner",
                &[partial.clone()],
                false,
                "https://www.facebook.com/groups/",
            )
            .unwrap();
        store
            .save_facebook_groups(
                "slot",
                "other",
                &[partial],
                false,
                "https://www.facebook.com/groups/",
            )
            .unwrap();
        let saved = store.facebook_groups("slot", "owner").unwrap().unwrap();
        assert_eq!(saved[0].id, "123");
        assert_eq!(saved[0].source_id, group.source_id);
        assert_eq!(saved[0].source_link, group.source_link);
        assert_eq!(saved[0].image, group.image);
        assert_eq!(
            store.facebook_groups("slot", "other").unwrap().unwrap()[0].source_id,
            None
        );
        assert_eq!(
            store.facebook_groups("slot", "other").unwrap().unwrap()[0].image,
            None
        );
    }
    #[test]
    fn source_identity_is_stable_across_partial_snapshots_and_conflicts_rollback() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("test.db"), &dir.path().join("backup")).unwrap();
        let base = FacebookGroup {
            id: "slug".into(),
            name: "Group".into(),
            image: Some("picture".into()),
            source_id: None,
            source_link: Some("https://www.facebook.com/groups/slug/".into()),
        };
        store
            .save_facebook_groups(
                "s",
                "1",
                &[base.clone()],
                false,
                "https://www.facebook.com/groups/",
            )
            .unwrap();
        let enriched = FacebookGroup {
            source_id: Some("123".into()),
            image: None,
            ..base.clone()
        };
        store
            .save_facebook_groups(
                "s",
                "1",
                &[enriched],
                false,
                "https://www.facebook.com/groups/",
            )
            .unwrap();
        let saved = store.facebook_groups("s", "1").unwrap().unwrap();
        assert_eq!(saved[0].id, "123");
        assert_eq!(saved[0].image.as_deref(), Some("picture"));
        store
            .save_facebook_groups(
                "s",
                "1",
                &[base.clone()],
                false,
                "https://www.facebook.com/groups/",
            )
            .unwrap();
        let saved = store.facebook_groups("s", "1").unwrap().unwrap();
        assert_eq!(saved[0].id, "123");
        assert_eq!(saved[0].source_id.as_deref(), Some("123"));
        let collision = FacebookGroup {
            id: "other".into(),
            source_id: Some("123".into()),
            ..base.clone()
        };
        assert!(store
            .save_facebook_groups(
                "s",
                "1",
                &[base.clone(), collision],
                false,
                "https://www.facebook.com/groups/"
            )
            .is_err());
        assert_eq!(store.facebook_groups("s", "1").unwrap().unwrap(), saved);
        let changed = FacebookGroup {
            image: None,
            source_id: Some("456".into()),
            ..base
        };
        store
            .save_facebook_groups(
                "s",
                "1",
                &[changed],
                false,
                "https://www.facebook.com/groups/",
            )
            .unwrap();
        let changed = store.facebook_groups("s", "1").unwrap().unwrap();
        assert_eq!(changed[0].id, "456");
        assert_eq!(changed[0].image, None);
    }
    #[test]
    fn snapshots_are_isolated_and_import_never_overwrites() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("test.db"), &dir.path().join("backup")).unwrap();
        let group = |id: &str| FacebookGroup {
            id: id.into(),
            name: format!("Nhóm {id}"),
            image: None,
            source_id: None,
            source_link: None,
        };
        assert_eq!(store.facebook_groups("slot-a", "1").unwrap(), None);
        store
            .save_facebook_groups(
                "slot-a",
                "1",
                &[group("1")],
                true,
                "https://www.facebook.com/groups/",
            )
            .unwrap();
        store
            .save_facebook_groups(
                "slot-a",
                "1",
                &[group("2")],
                true,
                "https://www.facebook.com/groups/",
            )
            .unwrap();
        store
            .save_facebook_groups(
                "slot-a",
                "2",
                &[group("3")],
                false,
                "https://www.facebook.com/groups/",
            )
            .unwrap();
        store
            .save_facebook_groups(
                "slot-b",
                "1",
                &[group("4")],
                false,
                "https://www.facebook.com/groups/",
            )
            .unwrap();
        assert_eq!(
            store.facebook_groups("slot-a", "1").unwrap().unwrap(),
            vec![group("1")]
        );
        assert_eq!(
            store.facebook_groups("slot-a", "2").unwrap().unwrap(),
            vec![group("3")]
        );
        assert_eq!(
            store.facebook_groups("slot-b", "1").unwrap().unwrap(),
            vec![group("4")]
        );
        assert!(store
            .save_facebook_groups(
                "slot-a",
                "1",
                &[group("9"), group("9")],
                false,
                "https://www.facebook.com/groups/"
            )
            .is_err());
        assert_eq!(
            store.facebook_groups("slot-a", "1").unwrap().unwrap(),
            vec![group("1")]
        );
        store
            .save_facebook_groups(
                "slot-a",
                "1",
                &[],
                false,
                "https://www.facebook.com/groups/",
            )
            .unwrap();
        assert_eq!(store.facebook_groups("slot-a", "1").unwrap(), Some(vec![]));
    }
}
