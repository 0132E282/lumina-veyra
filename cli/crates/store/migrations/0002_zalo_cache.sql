-- Metadata for the local Zalo text cache. No credentials or file contents.
ALTER TABLE messages ADD COLUMN sender_display TEXT;
ALTER TABLE messages ADD COLUMN content_kind TEXT CHECK (content_kind IS NULL OR content_kind IN ('file', 'image'));
