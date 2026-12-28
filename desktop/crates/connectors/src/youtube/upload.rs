//! Resumable upload planning and result classification. Pure logic over scripted inputs.

pub const CHUNK_ALIGN: u64 = 256 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Privacy {
    Private,
    Unlisted,
    Public,
}

#[derive(Debug, Clone)]
pub struct UploadMeta {
    pub title: String,
    pub description: String,
    /// Must be chosen explicitly; there is no default (never silently public).
    pub privacy: Option<Privacy>,
    pub publish_at_ms: Option<i64>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum MetaIssue {
    TitleEmpty,
    TitleTooLong,
    DescriptionTooLong,
    PrivacyMissing,
    /// publishAt needs private privacy AND a verified provider-schedule capability.
    ScheduleNotAllowed,
}

pub fn validate_meta(m: &UploadMeta, provider_schedule_verified: bool) -> Vec<MetaIssue> {
    let mut v = vec![];
    let t = m.title.trim().chars().count();
    if t == 0 { v.push(MetaIssue::TitleEmpty) }
    if t > 100 { v.push(MetaIssue::TitleTooLong) }
    if m.description.chars().count() > 5000 { v.push(MetaIssue::DescriptionTooLong) }
    if m.privacy.is_none() { v.push(MetaIssue::PrivacyMissing) }
    if m.publish_at_ms.is_some() && !(provider_schedule_verified && m.privacy == Some(Privacy::Private)) {
        v.push(MetaIssue::ScheduleNotAllowed);
    }
    v
}

#[derive(Debug)]
pub struct Session {
    pub total: u64,
    pub chunk: u64,
    pub offset: u64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum SessionError {
    BadChunkSize,
    EmptyFile,
    /// Server claims progress beyond the file or behind what we must keep (inconsistent).
    InconsistentOffset,
}

impl Session {
    pub fn new(total: u64, chunk: u64) -> Result<Self, SessionError> {
        if total == 0 { return Err(SessionError::EmptyFile) }
        if chunk == 0 || chunk % CHUNK_ALIGN != 0 { return Err(SessionError::BadChunkSize) }
        Ok(Session { total, chunk, offset: 0 })
    }
    /// Inclusive byte range of the next chunk, or None when complete.
    pub fn next_chunk(&self) -> Option<(u64, u64)> {
        if self.offset >= self.total { None } else { Some((self.offset, (self.offset + self.chunk).min(self.total) - 1)) }
    }
    /// Apply the server-reported committed offset (from a resume query or a 308 Range header).
    pub fn set_server_offset(&mut self, committed: u64) -> Result<(), SessionError> {
        if committed > self.total { return Err(SessionError::InconsistentOffset) }
        self.offset = committed; // the server is authoritative, also when it is behind our guess (resume)
        Ok(())
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum FinalOutcome {
    Accepted { video_id: String },
    /// Timeout/connection loss after the last chunk: the video may exist. Reconcile by read-back, never re-upload blindly.
    Unknown,
    RetryableBeforeCommit,
    Rejected,
}

pub fn classify_final(status: Option<u16>, video_id: Option<&str>) -> FinalOutcome {
    match (status, video_id) {
        (Some(200 | 201), Some(id)) if !id.is_empty() => FinalOutcome::Accepted { video_id: id.to_owned() },
        (Some(200 | 201), _) => FinalOutcome::Unknown, // success without an id: cannot prove what exists
        (None, _) => FinalOutcome::Unknown,
        (Some(408 | 429 | 500 | 502 | 503 | 504), _) => FinalOutcome::Unknown,
        (Some(401 | 403 | 400 | 404), _) => FinalOutcome::Rejected,
        _ => FinalOutcome::Rejected,
    }
}

/// An uploaded/processed video is only reported public if the read-back says so.
pub fn is_public(readback: Option<Privacy>) -> bool {
    readback == Some(Privacy::Public)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn metadata_requires_explicit_privacy_and_verified_schedule() {
        let mut m = UploadMeta { title: "Tiêu đề".into(), description: "".into(), privacy: None, publish_at_ms: None };
        assert_eq!(validate_meta(&m, false), vec![MetaIssue::PrivacyMissing]);
        m.privacy = Some(Privacy::Private);
        assert!(validate_meta(&m, false).is_empty());
        m.publish_at_ms = Some(1);
        assert_eq!(validate_meta(&m, false), vec![MetaIssue::ScheduleNotAllowed]);
        assert!(validate_meta(&m, true).is_empty());
        m.privacy = Some(Privacy::Public);
        assert_eq!(validate_meta(&m, true), vec![MetaIssue::ScheduleNotAllowed]);
        m.title = "x".repeat(101);
        assert!(validate_meta(&m, true).contains(&MetaIssue::TitleTooLong));
    }

    #[test]
    fn resume_uses_server_offset_and_chunks_cover_file_once() {
        let mut s = Session::new(CHUNK_ALIGN * 2 + 10, CHUNK_ALIGN).unwrap();
        assert_eq!(s.next_chunk(), Some((0, CHUNK_ALIGN - 1)));
        s.set_server_offset(CHUNK_ALIGN).unwrap();
        // connection dropped; resume query says server only has the first chunk.
        s.set_server_offset(CHUNK_ALIGN).unwrap();
        assert_eq!(s.next_chunk(), Some((CHUNK_ALIGN, CHUNK_ALIGN * 2 - 1)));
        s.set_server_offset(CHUNK_ALIGN * 2).unwrap();
        assert_eq!(s.next_chunk(), Some((CHUNK_ALIGN * 2, CHUNK_ALIGN * 2 + 9)));
        s.set_server_offset(s.total).unwrap();
        assert_eq!(s.next_chunk(), None);
        assert_eq!(s.set_server_offset(s.total + 1), Err(SessionError::InconsistentOffset));
        assert!(Session::new(10, 1000).is_err() && Session::new(0, CHUNK_ALIGN).is_err());
    }

    #[test]
    fn accepted_then_timeout_is_unknown_and_uploaded_is_not_public() {
        assert_eq!(classify_final(Some(200), Some("abc")), FinalOutcome::Accepted { video_id: "abc".into() });
        assert_eq!(classify_final(None, None), FinalOutcome::Unknown);
        assert_eq!(classify_final(Some(503), None), FinalOutcome::Unknown);
        assert_eq!(classify_final(Some(200), None), FinalOutcome::Unknown);
        assert_eq!(classify_final(Some(403), None), FinalOutcome::Rejected);
        assert!(!is_public(Some(Privacy::Private)) && !is_public(None) && is_public(Some(Privacy::Public)));
    }
}
