-- A checked question counts toward scores. One decision per question, shared by everyone who reads the book.
CREATE TABLE IF NOT EXISTS reviews (book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, qkey TEXT NOT NULL, status TEXT NOT NULL, data TEXT, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (book_id, qkey));
