-- Public profile fields only. Credentials belong exclusively in the OS vault.
CREATE TABLE account_profiles (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  provider_user_id TEXT NOT NULL,
  display_name TEXT,
  zalo_name TEXT,
  status_text TEXT,
  observed_at INTEGER
);
INSERT INTO account_profiles(account_id,provider_user_id,display_name,observed_at)
  SELECT id,remote_user_id,NULLIF(display_name,''),NULL FROM accounts
  WHERE provider='zalo' AND account_kind='personal';
