-- Provider snapshots are separate from Lumina's local group preferences.
CREATE TABLE facebook_group_snapshots (
  slot TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  PRIMARY KEY (slot, owner_id)
);
CREATE TABLE facebook_groups (
  slot TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  name TEXT NOT NULL,
  avatar TEXT,
  PRIMARY KEY (slot, owner_id, group_id),
  FOREIGN KEY (slot, owner_id) REFERENCES facebook_group_snapshots(slot, owner_id)
);
