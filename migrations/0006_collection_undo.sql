CREATE TABLE IF NOT EXISTS collection_undo (
  token TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL REFERENCES sessions(token) ON DELETE CASCADE,
  expires INTEGER NOT NULL,
  removed_id TEXT NOT NULL,
  removed_revision TEXT NOT NULL,
  removed TEXT NOT NULL,
  survivor TEXT,
  expected_revision TEXT,
  restored_revision TEXT NOT NULL,
  survivor_restored_revision TEXT,
  applied INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS collection_undo_expires ON collection_undo(expires);
CREATE INDEX IF NOT EXISTS collection_undo_owner_removed ON collection_undo(owner, removed_id, removed_revision);
