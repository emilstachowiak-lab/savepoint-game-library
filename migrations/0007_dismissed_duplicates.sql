CREATE TABLE dismissed_duplicates (
  left_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  left_revision TEXT NOT NULL,
  right_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  right_revision TEXT NOT NULL,
  PRIMARY KEY (left_id, right_id),
  CHECK (left_id < right_id)
);

CREATE INDEX dismissed_duplicates_right ON dismissed_duplicates(right_id);

CREATE TRIGGER dismissed_duplicates_after_revision AFTER UPDATE OF revision ON games
WHEN NEW.revision <> OLD.revision
BEGIN
  DELETE FROM dismissed_duplicates WHERE left_id = OLD.id OR right_id = OLD.id;
END;
