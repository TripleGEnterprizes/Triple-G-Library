CREATE TABLE IF NOT EXISTS done (user_id TEXT NOT NULL, book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, chapter_idx INTEGER NOT NULL, PRIMARY KEY (user_id, book_id, chapter_idx));
