ALTER TABLE conversations ADD COLUMN zalo_membership TEXT NOT NULL DEFAULT 'unknown' CHECK (zalo_membership IN ('unknown', 'active', 'removed'));
CREATE INDEX idx_messages_account_recent ON messages(account_id, remote_at DESC, id DESC);
CREATE TABLE profiles (
  id TEXT PRIMARY KEY,
  source_account_id TEXT NOT NULL REFERENCES accounts(id),
  display_name TEXT,
  observed_at INTEGER NOT NULL,
  UNIQUE(id, source_account_id)
);
CREATE TABLE socials (
  source_account_id TEXT NOT NULL REFERENCES accounts(id),
  provider_contact_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  PRIMARY KEY(source_account_id, provider_contact_id),
  FOREIGN KEY(profile_id, source_account_id) REFERENCES profiles(id, source_account_id)
);
