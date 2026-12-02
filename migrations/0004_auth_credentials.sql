ALTER TABLE sessions ADD COLUMN credential_generation INTEGER NOT NULL DEFAULT 1;

CREATE TABLE auth_credentials (
  generation INTEGER PRIMARY KEY,
  fingerprint TEXT NOT NULL UNIQUE
);
