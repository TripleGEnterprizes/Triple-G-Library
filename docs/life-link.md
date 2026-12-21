# Owner-only link: Library reading -> Triple G Life

What it does: when you pause, finish a chapter or leave after at least a minute of listening, the Library sends
Life one small note: a reference number, the book title, "reading" or "bible", the day, the minutes and one chapter. Life ticks your
Reading habit (and your Bible habit for a book with "Bible" in its title). The title is kept on that day's Reading check-in, so each book you listen to is logged on its own (switch books and both show). No book text or notes are sent.

It does nothing until all three settings exist on the Worker, and it only ever sends for your own user id:

| Name | What | Where |
| --- | --- | --- |
| `LIFE_LINK_URL` | Address of Life's check-ins function, e.g. `https://<project>.supabase.co/functions/v1/checkins` | Worker variable |
| `LIFE_LINK_USER` | Your Library user id (the `user_...` id) | Worker variable |
| `LIFE_LINK_KEY` | The long random key, the same value as `LIBRARY_LINK_KEY` in Supabase | Worker secret: `npx wrangler secret put LIFE_LINK_KEY` |

Make the key yourself (never paste it in chat): `openssl rand -base64 48`.
In Life's Supabase project set `LIBRARY_LINK_KEY` (the same value) and `LIBRARY_LINK_HABIT_USER` (your Life user id),
then redeploy the `checkins` function. In Life, name your habits "Reading" and "Bible reading" (see the Life repo notes).

## A whole Bible as one book

A book whose chapters are named like "Genesis 1", "Exodus 4" (at least three different names) shows a Book picker above the Chapter picker, so a Bible is one book of books. Nothing extra is saved: the groups come from the chapter titles. Next chapter at the end of a book moves on to the next book. Life keeps one Reading entry per book per day: chapters read the same day add their minutes and become a range, for example "Bible (KJV) - Romans 8-11". Limit: 1,600 chapters per book.
