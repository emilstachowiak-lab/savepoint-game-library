-- Support foreign-key cascade checks against games.id (COLLATE NOCASE)
-- without scanning dismissed_duplicates on every deleted game.
CREATE INDEX IF NOT EXISTS dismissed_duplicates_left_nocase
  ON dismissed_duplicates(left_id COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS dismissed_duplicates_right_nocase
  ON dismissed_duplicates(right_id COLLATE NOCASE);
