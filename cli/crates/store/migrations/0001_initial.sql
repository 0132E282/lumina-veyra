-- Lumina Veyra initial schema (system/data-and-contracts.md sections 1-3).
-- Timestamps: UTC epoch milliseconds (INTEGER). IDs: backend-generated TEXT.
-- No credentials and no media bytes are stored: accounts.secret_ref is an opaque vault
-- reference; media tables hold managed_path/blob_ref only.
-- Child rows carry account_id and use composite foreign keys so a row can never point at a
-- parent that belongs to another account.

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  account_kind TEXT NOT NULL,
  remote_user_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'disconnected' CHECK (state IN
    ('disconnected','authorizing','connected','syncing','reauth_required','degraded','unsupported','paused')),
  secret_ref TEXT,
  capability_version INTEGER NOT NULL DEFAULT 0,
  UNIQUE (provider, account_kind, remote_user_id)
);

CREATE TABLE account_capabilities (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  capability TEXT NOT NULL,
  support TEXT NOT NULL CHECK (support IN ('available','unsupported','unverified')),
  reason TEXT,
  verified_at INTEGER,
  version INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, capability)
);

CREATE TABLE sync_states (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  resource_scope TEXT NOT NULL,
  cursor TEXT,
  backfill_from INTEGER,
  backfill_to INTEGER,
  last_success_at INTEGER,
  state TEXT NOT NULL DEFAULT 'idle',
  PRIMARY KEY (account_id, resource_scope)
);

CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  remote_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  subject TEXT,
  last_activity_at INTEGER,
  unread_count INTEGER CHECK (unread_count IS NULL OR unread_count >= 0), -- NULL = unknown, not 0
  deleted_at INTEGER,
  UNIQUE (account_id, remote_id),
  UNIQUE (id, account_id)
);
CREATE INDEX idx_conversations_account_recent ON conversations(account_id, last_activity_at DESC, id DESC);
CREATE INDEX idx_conversations_recent ON conversations(last_activity_at DESC, id DESC);

CREATE TABLE participants (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  remote_id TEXT NOT NULL,
  address TEXT,
  display_name TEXT,
  UNIQUE (account_id, remote_id),
  UNIQUE (id, account_id)
);

CREATE TABLE conversation_members (
  conversation_id TEXT NOT NULL,
  participant_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  role TEXT,
  PRIMARY KEY (conversation_id, participant_id),
  FOREIGN KEY (conversation_id, account_id) REFERENCES conversations(id, account_id),
  FOREIGN KEY (participant_id, account_id) REFERENCES participants(id, account_id)
);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  remote_id TEXT,
  direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  sender_id TEXT,
  text TEXT,
  body_ref TEXT,
  remote_at INTEGER,
  local_seq INTEGER NOT NULL DEFAULT 0,
  delivery_state TEXT NOT NULL DEFAULT 'synced',
  deleted_at INTEGER,
  FOREIGN KEY (conversation_id, account_id) REFERENCES conversations(id, account_id),
  FOREIGN KEY (sender_id, account_id) REFERENCES participants(id, account_id),
  UNIQUE (id, account_id)
);
-- Unique remote identity when known; local pending sends (remote_id NULL) are not constrained.
CREATE UNIQUE INDEX uq_messages_account_remote ON messages(account_id, remote_id) WHERE remote_id IS NOT NULL;
CREATE INDEX idx_messages_conversation ON messages(conversation_id, remote_at, local_seq, id);

CREATE TABLE message_recipients (
  message_id TEXT NOT NULL,
  participant_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('to','cc','bcc')),
  PRIMARY KEY (message_id, participant_id, kind),
  FOREIGN KEY (message_id, account_id) REFERENCES messages(id, account_id),
  FOREIGN KEY (participant_id, account_id) REFERENCES participants(id, account_id)
);

CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  remote_id TEXT,
  filename TEXT,
  mime TEXT,
  size INTEGER CHECK (size IS NULL OR size >= 0),
  blob_ref TEXT, -- NULL until downloaded; reference only, never bytes
  download_state TEXT NOT NULL DEFAULT 'not_downloaded',
  FOREIGN KEY (message_id, account_id) REFERENCES messages(id, account_id)
);
CREATE INDEX idx_attachments_message ON attachments(message_id);

CREATE TABLE labels (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  remote_id TEXT,
  name TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('remote','local')),
  UNIQUE (id, account_id)
);
CREATE UNIQUE INDEX uq_labels_remote ON labels(account_id, remote_id) WHERE remote_id IS NOT NULL;

CREATE TABLE message_labels (
  message_id TEXT NOT NULL,
  label_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  PRIMARY KEY (message_id, label_id),
  FOREIGN KEY (message_id, account_id) REFERENCES messages(id, account_id),
  FOREIGN KEY (label_id, account_id) REFERENCES labels(id, account_id)
);

CREATE TABLE contacts (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  notes TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE contact_identities (
  contact_id TEXT NOT NULL REFERENCES contacts(id),
  account_id TEXT NOT NULL,
  participant_id TEXT NOT NULL,
  PRIMARY KEY (contact_id, participant_id),
  FOREIGN KEY (participant_id, account_id) REFERENCES participants(id, account_id)
);

CREATE TABLE drafts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  conversation_id TEXT,
  body TEXT NOT NULL DEFAULT '',
  recipients TEXT NOT NULL DEFAULT '[]',
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (conversation_id, account_id) REFERENCES conversations(id, account_id),
  UNIQUE (id, account_id)
);

CREATE TABLE outbox_operations (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  draft_id TEXT NOT NULL,
  draft_revision INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  snapshot_json TEXT NOT NULL, -- immutable snapshot of the dispatched content
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN
    ('queued','dispatching','sent','retry_wait','failed','unknown','reconciling','needs_review')),
  remote_id TEXT,
  dispatched_at INTEGER,
  FOREIGN KEY (draft_id, account_id) REFERENCES drafts(id, account_id)
);

CREATE TABLE media_assets (
  id TEXT PRIMARY KEY,
  content_hash TEXT NOT NULL,
  managed_path TEXT NOT NULL, -- path inside the app-managed media dir; never file bytes
  original_name TEXT,
  mime TEXT,
  size INTEGER CHECK (size IS NULL OR size >= 0),
  duration_ticks INTEGER,
  timebase INTEGER,
  probe_state TEXT NOT NULL DEFAULT 'pending',
  deleted_at INTEGER
);
CREATE INDEX idx_media_assets_hash ON media_assets(content_hash);

CREATE TABLE media_derivatives (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES media_assets(id),
  kind TEXT NOT NULL,
  settings_hash TEXT NOT NULL,
  managed_path TEXT,
  state TEXT NOT NULL DEFAULT 'pending',
  UNIQUE (asset_id, kind, settings_hash)
);

CREATE TABLE video_projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  current_revision INTEGER NOT NULL DEFAULT 0 CHECK (current_revision >= 0),
  engine_id TEXT NOT NULL,
  engine_version TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE project_revisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES video_projects(id),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  schema_version INTEGER NOT NULL,
  document_json TEXT NOT NULL,
  document_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (project_id, revision)
);

CREATE TABLE project_asset_refs (
  project_revision_id TEXT NOT NULL REFERENCES project_revisions(id),
  asset_id TEXT NOT NULL REFERENCES media_assets(id),
  role TEXT NOT NULL DEFAULT 'source',
  PRIMARY KEY (project_revision_id, asset_id, role)
);
CREATE INDEX idx_project_asset_refs_asset ON project_asset_refs(asset_id);

CREATE TABLE render_artifacts (
  id TEXT PRIMARY KEY,
  project_revision_id TEXT NOT NULL REFERENCES project_revisions(id),
  settings_hash TEXT NOT NULL,
  output_asset_id TEXT REFERENCES media_assets(id),
  state TEXT NOT NULL DEFAULT 'pending',
  verified_at INTEGER,
  UNIQUE (project_revision_id, settings_hash)
);

CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  current_revision INTEGER NOT NULL DEFAULT 0 CHECK (current_revision >= 0),
  aggregate_state TEXT NOT NULL DEFAULT 'draft'
);

CREATE TABLE post_revisions (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  content_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (post_id, revision)
);

CREATE TABLE post_targets (
  id TEXT PRIMARY KEY,
  post_revision_id TEXT NOT NULL REFERENCES post_revisions(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  destination_id TEXT NOT NULL,
  variant_json TEXT NOT NULL DEFAULT '{}',
  artifact_id TEXT REFERENCES render_artifacts(id),
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN
    ('draft','ready','scheduled','uploading','publishing','processing','published','retry_wait',
     'unknown','reconciling','needs_review','cancel_pending','cancelled','unsupported','blocked','failed')),
  remote_id TEXT,
  remote_url TEXT,
  UNIQUE (post_revision_id, account_id, destination_id)
);

CREATE TABLE action_grants (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  target_id TEXT NOT NULL REFERENCES post_targets(id),
  revision_hash TEXT NOT NULL,
  artifact_hash TEXT,
  schedule_hash TEXT,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE TABLE schedules (
  id TEXT PRIMARY KEY,
  target_id TEXT NOT NULL REFERENCES post_targets(id),
  due_at_utc INTEGER NOT NULL,
  timezone TEXT NOT NULL,
  wall_time TEXT NOT NULL,
  execution_mode TEXT NOT NULL,
  misfire_policy TEXT NOT NULL,
  grant_id TEXT REFERENCES action_grants(id),
  remote_schedule_id TEXT,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','cancelled','completed'))
);
-- One active schedule per target revision.
CREATE UNIQUE INDEX uq_schedules_active_target ON schedules(target_id) WHERE state = 'active';
CREATE INDEX idx_schedules_due ON schedules(due_at_utc, target_id);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  resource_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN
    ('queued','running','retry_wait','waiting_auth','unknown','succeeded','failed','cancelled','needs_review')),
  run_after INTEGER NOT NULL DEFAULT 0,
  lease_owner TEXT,
  lease_until INTEGER,
  attempt INTEGER NOT NULL DEFAULT 0,
  cancel_requested_at INTEGER,
  CHECK ((state = 'running') = (lease_owner IS NOT NULL))
);
CREATE INDEX idx_jobs_claim ON jobs(state, run_after, id);

CREATE TABLE job_attempts (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  attempt INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  dispatched_at INTEGER,
  finished_at INTEGER,
  outcome TEXT,
  safe_error_code TEXT,
  remote_request_id TEXT,
  UNIQUE (job_id, attempt)
);

CREATE TABLE automation_rules (
  id TEXT NOT NULL,
  version INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  trigger_json TEXT NOT NULL,
  actions_json TEXT NOT NULL,
  scope_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (id, version)
);

CREATE TABLE automation_runs (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL,
  rule_version INTEGER NOT NULL,
  event_id TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  FOREIGN KEY (rule_id, rule_version) REFERENCES automation_rules(id, version),
  UNIQUE (rule_id, rule_version, event_id)
);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  source_key TEXT NOT NULL UNIQUE,
  account_id TEXT REFERENCES accounts(id),
  resource_id TEXT,
  read_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  occurred_at INTEGER NOT NULL,
  actor_kind TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_kind TEXT,
  resource_id TEXT,
  outcome TEXT NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  schema_version INTEGER NOT NULL,
  value_json TEXT NOT NULL
);

CREATE TABLE backup_records (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  schema_version INTEGER NOT NULL,
  manifest_hash TEXT NOT NULL,
  state TEXT NOT NULL,
  location TEXT NOT NULL
);

-- Immutability / append-only guards.
CREATE TRIGGER trg_project_revisions_no_update BEFORE UPDATE ON project_revisions
BEGIN SELECT RAISE(ABORT, 'project_revisions are immutable'); END;
CREATE TRIGGER trg_project_revisions_no_delete BEFORE DELETE ON project_revisions
BEGIN SELECT RAISE(ABORT, 'project_revisions are immutable'); END;
CREATE TRIGGER trg_post_revisions_no_update BEFORE UPDATE ON post_revisions
BEGIN SELECT RAISE(ABORT, 'post_revisions are immutable'); END;
CREATE TRIGGER trg_post_revisions_no_delete BEFORE DELETE ON post_revisions
BEGIN SELECT RAISE(ABORT, 'post_revisions are immutable'); END;
CREATE TRIGGER trg_audit_no_update BEFORE UPDATE ON audit_events
BEGIN SELECT RAISE(ABORT, 'audit_events are append-only'); END;
CREATE TRIGGER trg_audit_no_delete BEFORE DELETE ON audit_events
BEGIN SELECT RAISE(ABORT, 'audit_events are append-only'); END;
CREATE TRIGGER trg_outbox_snapshot_immutable BEFORE UPDATE OF snapshot_json, draft_revision, idempotency_key ON outbox_operations
BEGIN SELECT RAISE(ABORT, 'outbox snapshot is immutable'); END;
