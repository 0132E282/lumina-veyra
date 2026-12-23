-- Metadata for the local Zalo text cache. No credentials or file contents.
ALTER TABLE messages ADD COLUMN sender_display TEXT;
ALTER TABLE messages ADD COLUMN content_kind TEXT CHECK (content_kind IS NULL OR content_kind IN ('file', 'image'));
ALTER TABLE conversations ADD COLUMN zalo_membership TEXT NOT NULL DEFAULT 'unknown' CHECK (zalo_membership IN ('unknown', 'active', 'removed'));
CREATE INDEX idx_messages_account_recent ON messages(account_id, remote_at DESC, id DESC);
