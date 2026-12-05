CREATE INDEX games_cover_url ON games(cover_url) WHERE cover_url <> '';

CREATE TABLE cover_gc (
  cover_url TEXT PRIMARY KEY NOT NULL CHECK (cover_url <> ''),
  delete_after INTEGER NOT NULL,
  claim TEXT,
  claim_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX cover_gc_due ON cover_gc(delete_after);
CREATE INDEX cover_gc_claim ON cover_gc(claim) WHERE claim IS NOT NULL;

-- Serialize a new reference to an exact raw URL with its R2 deletion.
CREATE TRIGGER cover_gc_before_insert BEFORE INSERT ON games
WHEN EXISTS (SELECT 1 FROM cover_gc WHERE cover_url = NEW.cover_url AND claim_until > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'savepoint_cover_gc_in_progress');
END;

CREATE TRIGGER cover_gc_before_update BEFORE UPDATE OF cover_url ON games
WHEN NEW.cover_url <> OLD.cover_url AND EXISTS (
  SELECT 1 FROM cover_gc WHERE cover_url = NEW.cover_url AND claim_until > unixepoch()
)
BEGIN
  SELECT RAISE(ABORT, 'savepoint_cover_gc_in_progress');
END;

CREATE TRIGGER cover_gc_after_insert AFTER INSERT ON games
WHEN NEW.cover_url <> ''
BEGIN
  DELETE FROM cover_gc WHERE cover_url = NEW.cover_url;
END;

CREATE TRIGGER cover_gc_after_delete AFTER DELETE ON games
WHEN OLD.cover_url <> '' AND NOT EXISTS (
  SELECT 1 FROM games WHERE cover_url = OLD.cover_url AND cover_url <> ''
)
BEGIN
  INSERT INTO cover_gc (cover_url, delete_after) VALUES (OLD.cover_url, unixepoch() + 86400)
  ON CONFLICT (cover_url) DO UPDATE SET delete_after = excluded.delete_after, claim = NULL, claim_until = 0;
END;

CREATE TRIGGER cover_gc_after_update AFTER UPDATE OF cover_url ON games
WHEN NEW.cover_url <> OLD.cover_url
BEGIN
  DELETE FROM cover_gc WHERE cover_url = NEW.cover_url;
  INSERT INTO cover_gc (cover_url, delete_after)
  SELECT OLD.cover_url, unixepoch() + 86400
  WHERE OLD.cover_url <> '' AND NOT EXISTS (
    SELECT 1 FROM games WHERE cover_url = OLD.cover_url AND cover_url <> ''
  )
  ON CONFLICT (cover_url) DO UPDATE SET delete_after = excluded.delete_after, claim = NULL, claim_until = 0;
END;
