//! Derivative (thumbnail/proxy/waveform) queue. Only durable jobs are enqueued here; no
//! executor exists yet because probing/transcoding needs ffmpeg/ffprobe, which is not bundled
//! or verified. Assets stay `probe_state = 'pending'` until a worker is implemented.

use lumina_veyra_store::{Result, Store};

pub const DERIVATIVE_KINDS: [&str; 3] = ["thumbnail", "proxy", "waveform"];

/// Idempotent: re-importing/re-enqueueing the same asset never duplicates a derivative job.
pub fn enqueue_derivatives(store: &Store, asset_id: &str) -> Result<usize> {
    let mut created = 0;
    for kind in DERIVATIVE_KINDS {
        let r = store.enqueue_job(
            &format!("media.{kind}:{asset_id}"),
            &format!("media.{kind}"),
            Some(asset_id),
            &format!("media.{kind}:{asset_id}"),
            0,
        )?;
        created += usize::from(r.created);
    }
    Ok(created)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derivative_jobs_are_idempotent() {
        let s = Store::open_in_memory().unwrap();
        assert_eq!(enqueue_derivatives(&s, "asset1").unwrap(), 3);
        assert_eq!(enqueue_derivatives(&s, "asset1").unwrap(), 0);
        assert_eq!(s.media_pin_count("asset1").unwrap(), 3, "queued derivative jobs pin the asset");
    }
}
