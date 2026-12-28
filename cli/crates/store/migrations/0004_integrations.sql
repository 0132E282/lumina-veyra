-- Connection metadata only. Authentication material remains in the OS vault.
CREATE TABLE integrations (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id),
  provider TEXT NOT NULL,
  integration_kind TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT INTO integrations(id,account_id,provider,integration_kind,created_at,updated_at)
SELECT 'zalo-personal:' || id,id,'zalo','personal',0,0 FROM accounts
WHERE provider='zalo' AND account_kind='personal';
