//! Window-close / quit policy. Pure decision logic so it can be tested without a window system.
//! The tray icon itself is NOT wired yet (needs Tauri tray feature + per-OS verification).

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LifecycleSettings {
    pub close_to_tray: bool,
    /// Autostart is OFF unless the user turned it on; this is the only source of truth.
    pub autostart_enabled: bool,
}

impl Default for LifecycleSettings {
    fn default() -> Self {
        Self { close_to_tray: false, autostart_enabled: false }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseDecision {
    /// Hide the window; the app keeps running (jobs continue) until the user chooses Quit.
    HideToTray,
    /// Exit now.
    Quit,
    /// Exit needs confirmation because jobs are running.
    ConfirmQuit { running_jobs: usize },
}

/// Window close button. With close-to-tray off this quits (asking if work is running).
pub fn on_window_close(s: LifecycleSettings, tray_available: bool, running_jobs: usize) -> CloseDecision {
    if s.close_to_tray && tray_available {
        CloseDecision::HideToTray
    } else if running_jobs > 0 {
        CloseDecision::ConfirmQuit { running_jobs }
    } else {
        CloseDecision::Quit
    }
}

/// Explicit Quit always ends the process; nothing keeps running afterwards, and UI must not claim otherwise.
pub fn on_quit(running_jobs: usize, confirmed: bool) -> CloseDecision {
    if running_jobs > 0 && !confirmed { CloseDecision::ConfirmQuit { running_jobs } } else { CloseDecision::Quit }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_never_autostart_or_hide() {
        let d = LifecycleSettings::default();
        assert!(!d.autostart_enabled && !d.close_to_tray);
        assert_eq!(on_window_close(d, true, 0), CloseDecision::Quit);
    }

    #[test]
    fn close_to_tray_requires_a_working_tray_and_quit_is_explicit() {
        let s = LifecycleSettings { close_to_tray: true, autostart_enabled: false };
        assert_eq!(on_window_close(s, true, 3), CloseDecision::HideToTray);
        assert_eq!(on_window_close(s, false, 0), CloseDecision::Quit, "no tray => do not hide into nowhere");
        assert_eq!(on_quit(2, false), CloseDecision::ConfirmQuit { running_jobs: 2 });
        assert_eq!(on_quit(2, true), CloseDecision::Quit);
        assert_eq!(on_quit(0, false), CloseDecision::Quit);
    }
}
