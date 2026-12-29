//! Registry shared by the personal Messenger and Discord accounts: every account is a slot with its own browser profile and in-memory snapshot.
//! The slot ids are saved in a small file so the accounts come back at the next start.
use serde_json::Value;
use std::sync::{atomic::AtomicBool, Arc, Mutex};

#[derive(Default)]
pub struct Slot {
    pub snapshot: Mutex<Option<Value>>,
    pub login_pending: AtomicBool,
}

pub struct Registry {
    /// Registered slots in creation order; this is also what the slots file stores.
    list: Mutex<Vec<(String, Arc<Slot>)>>,
    file: &'static str,
    max: usize,
    /// Channel name used in the messages shown to the user, e.g. "Discord".
    label: &'static str,
}

impl Registry {
    pub const fn new(file: &'static str, max: usize, label: &'static str) -> Self {
        Self {
            list: Mutex::new(Vec::new()),
            file,
            max,
            label,
        }
    }

    pub fn max(&self) -> usize {
        self.max
    }
    pub fn get(&self, slot: &str) -> Option<Arc<Slot>> {
        self.list
            .lock()
            .ok()?
            .iter()
            .find(|(id, _)| id == slot)
            .map(|(_, state)| state.clone())
    }
    pub fn ids(&self) -> Vec<String> {
        self.list
            .lock()
            .map(|list| list.iter().map(|(id, _)| id.clone()).collect())
            .unwrap_or_default()
    }
    pub fn snapshot(&self, slot: &str) -> Option<Value> {
        self.get(slot)
            .and_then(|state| state.snapshot.lock().ok().and_then(|guard| guard.clone()))
    }

    /// (slot, account id of its snapshot or "") in creation order.
    pub fn accounts(&self) -> Vec<(String, String)> {
        let list: Vec<(String, Arc<Slot>)> = self
            .list
            .lock()
            .map(|list| list.clone())
            .unwrap_or_default();
        list.into_iter()
            .map(|(id, state)| {
                let account = state
                    .snapshot
                    .lock()
                    .ok()
                    .and_then(|snapshot| {
                        snapshot
                            .as_ref()
                            .and_then(|value| value["accountId"].as_str().map(str::to_owned))
                    })
                    .unwrap_or_default();
                (id, account)
            })
            .collect()
    }

    pub fn register(&self, slot: &str) -> Result<Arc<Slot>, String> {
        let state = {
            let mut list = self
                .list
                .lock()
                .map_err(|_| format!("Không đọc được danh sách tài khoản {}.", self.label))?;
            if let Some((_, state)) = list.iter().find(|(id, _)| id == slot) {
                return Ok(state.clone());
            }
            if list.len() >= self.max {
                return Err(format!(
                    "Chỉ kết nối tối đa {} tài khoản {} cá nhân.",
                    self.max, self.label
                ));
            }
            let state = Arc::new(Slot::default());
            list.push((slot.to_owned(), state.clone()));
            state
        };
        if let Err(message) = self.save() {
            self.unregister(slot, false);
            return Err(message);
        }
        Ok(state)
    }

    pub fn unregister(&self, slot: &str, save: bool) {
        if let Ok(mut list) = self.list.lock() {
            list.retain(|(id, _)| id != slot);
        }
        if save {
            let _ = self.save();
        }
    }

    pub fn save(&self) -> Result<(), String> {
        let failure = || format!("Không lưu được danh sách tài khoản {}.", self.label);
        let path = self.path().ok_or("Không tìm được thư mục dữ liệu.")?;
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|_| failure())?;
        }
        let bytes = serde_json::to_vec(&self.ids()).map_err(|_| failure())?;
        std::fs::write(path, bytes).map_err(|_| failure())
    }

    /// Slots saved by the previous run that `accept` still allows, without repeats (not yet capped).
    pub fn stored(&self, accept: fn(&str) -> bool) -> Vec<String> {
        let mut slots: Vec<String> = self
            .path()
            .and_then(|path| std::fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice::<Vec<String>>(&bytes).ok())
            .unwrap_or_default();
        slots.retain(|slot| accept(slot));
        slots.dedup();
        slots
    }

    fn path(&self) -> Option<std::path::PathBuf> {
        lumina_common::host::app_data_dir()
            .ok()
            .map(|dir| dir.join(self.file))
    }
}
