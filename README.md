# Triple G Library
Sign-in, My Library / All Books, PDF import, chapter review, reading, audio, offline use, notes and course modules.

## Deploying
Cloudflare Workers Builds deploys the `main` branch of this repository.
Build command: none. Deploy command: `npx wrangler deploy`. Worker name: `triple-g-library`.

In Clerk, keep sign-up in Restricted mode (invite only). The app needs no secret key.
`npm test` runs the tests. Apply any new file in `migrations/` to the database before publishing code that needs it:
`npx wrangler d1 execute triple-g-library --remote --file migrations/<file>` (use `--local` for development).

## Look
`public/theme.css` is the shared Triple G theme (from Triple G Suite). Copy it unchanged into other apps; app-only rules go in `style.css`.

## Fixing chapters
On the review screen you can rename sections, change start pages, remove or add them, or choose them from the Contents lines.

## Scanned books
Recognised in the browser (English only). Finished pages are saved on the device until the book is uploaded.
Text in the page margins is kept apart as side notes. Chapters come from the Contents page when there is one.

## Audio
The reader's own device makes the audio with the Kokoro voice (about 90 MB on first use), one chapter at a time,
and saves each finished chapter as an MP3 (95 MB limit) that everyone can play. Stopped work resumes.
"Read aloud now" (`public/readaloud.js`) uses the device's own voice instead: it starts at once, saves nothing but the
place on that device, prefers English voices that stay on the device, and stops when saved audio plays or the chapter changes.

## Offline
Install from the app, then use "Download for offline" on a book. Progress, notes and finished modules sync when
the connection returns. Signing out removes downloads from the device. Raise `CACHE` in `public/sw.js` only if
old saved files must be thrown away; new files should be added to its `SHELL` list.

## Courses
For books of type Course, Cloudflare Workers AI writes a lesson and a five-question quiz per module when someone asks.
Each is stored once and shared. Scores, notes and completed modules are private. The course test draws up to 20
questions from the lessons. Quizzes are marked on the device, so they work offline.
The AI has a daily budget (`DAILY_UNITS` in `src/lessons.js`) of 20 lessons or 80 questions, to stay near the free allowance.

## Questions
The device finds the best matching passages (keyword ranking in `public/search.js`); the AI answers from only those
and the app shows them as sources.
