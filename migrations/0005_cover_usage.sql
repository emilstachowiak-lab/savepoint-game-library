CREATE TABLE cover_usage (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  checked_at INTEGER NOT NULL
);
