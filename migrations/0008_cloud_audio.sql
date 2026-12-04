-- A book switched to the cloud helper has a voice. A chapter being made is claimed for a few minutes, so two helpers never make the same one.
ALTER TABLE books ADD COLUMN cloud_voice TEXT;
ALTER TABLE chapters ADD COLUMN claimed_at INTEGER;
CREATE TABLE IF NOT EXISTS runner_tokens (hash TEXT PRIMARY KEY, label TEXT NOT NULL, created_at INTEGER NOT NULL);
