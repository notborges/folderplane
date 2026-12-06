ALTER TABLE sessions ADD COLUMN rolling INTEGER NOT NULL DEFAULT 0 CHECK (rolling IN (0, 1));

DELETE FROM sessions
WHERE expires_at <= unixepoch()
   OR (kind = 'full' AND active_at <= unixepoch() - 1800);

UPDATE sessions
SET rolling = 1, expires_at = active_at + 604800
WHERE kind = 'full';
