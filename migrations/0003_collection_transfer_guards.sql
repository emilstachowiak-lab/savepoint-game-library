ALTER TABLE uploads ADD COLUMN expected_collection_version INTEGER;
ALTER TABLE uploads ADD COLUMN staged_bytes INTEGER;

CREATE INDEX uploads_expiry ON uploads(expires);
CREATE INDEX uploads_owner ON uploads(owner);
CREATE INDEX sessions_authenticated ON sessions(authenticated_at);
