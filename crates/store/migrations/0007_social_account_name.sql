-- Preserve historical values which differed from the owning account before removing the unused copy.
CREATE TABLE legacy_social_account_names (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  display_name TEXT
);
INSERT INTO legacy_social_account_names(account_id, display_name)
SELECT s.account_id, s.display_name
FROM social_accounts s JOIN accounts a ON a.id = s.account_id
WHERE s.display_name IS NOT a.display_name;
ALTER TABLE social_accounts DROP COLUMN display_name;
