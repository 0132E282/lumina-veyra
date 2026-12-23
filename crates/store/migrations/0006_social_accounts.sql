-- Local integration configuration and account metadata only. Credentials remain in the vault.
CREATE UNIQUE INDEX idx_integrations_id_account ON integrations(id, account_id);
CREATE TABLE social_accounts (
  id TEXT PRIMARY KEY,
  integration_id TEXT NOT NULL,
  account_id TEXT NOT NULL UNIQUE,
  provider_user_id TEXT NOT NULL,
  display_name TEXT,
  UNIQUE(id, account_id),
  FOREIGN KEY(integration_id, account_id) REFERENCES integrations(id, account_id)
);
INSERT INTO social_accounts(id,integration_id,account_id,provider_user_id,display_name)
SELECT 'social:' || a.id,i.id,a.id,a.remote_user_id,NULLIF(a.display_name,'')
FROM accounts a JOIN integrations i ON i.account_id=a.id
WHERE a.provider='zalo' AND a.account_kind='personal';
CREATE TABLE profiles_v6 (
  id TEXT PRIMARY KEY,
  social_account_id TEXT NOT NULL REFERENCES social_accounts(id),
  provider_contact_id TEXT NOT NULL,
  display_name TEXT,
  observed_at INTEGER NOT NULL,
  UNIQUE(social_account_id, provider_contact_id)
);
INSERT INTO profiles_v6(id,social_account_id,provider_contact_id,display_name,observed_at)
SELECT p.id,sa.id,s.provider_contact_id,p.display_name,p.observed_at
FROM profiles p JOIN socials s ON s.profile_id=p.id AND s.source_account_id=p.source_account_id
JOIN social_accounts sa ON sa.account_id=s.source_account_id;
-- Abort rather than discard a profile or social identity that cannot be mapped.
CREATE TABLE migration_v6_guard (ok INTEGER NOT NULL CHECK(ok=1));
INSERT INTO migration_v6_guard(ok)
SELECT CASE WHEN (SELECT COUNT(*) FROM profiles_v6)=(SELECT COUNT(*) FROM profiles)
 AND (SELECT COUNT(*) FROM profiles_v6)=(SELECT COUNT(*) FROM socials) THEN 1 ELSE 0 END;
DROP TABLE migration_v6_guard;
DROP TABLE socials;
DROP TABLE profiles;
ALTER TABLE profiles_v6 RENAME TO profiles;
