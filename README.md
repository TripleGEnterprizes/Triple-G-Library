# Triple G Library: step one
Sign-in, My Library / All Books, PDF import, chapter review, reading progress.

## Deploying
Cloudflare Workers Builds deploys the `main` branch of this repository.
Build command: none. Deploy command: `npx wrangler deploy`. Worker name: `triple-g-library`.

In Clerk, keep sign-up in Restricted mode (invite only). The app needs no secret key.
`npm test` runs the tests. For local development apply `migrations/0001_init.sql` with
`npx wrangler d1 execute triple-g-library --local --file migrations/0001_init.sql`.

## Look
`public/theme.css` is the shared Triple G theme (from Triple G Suite). Copy it unchanged into other apps; app-only rules go in `style.css`.

## Fixing chapters
On the review screen you can rename sections, change start pages, remove or add them, or choose them from the Contents lines.

## Scanned books
Recognised in the browser (English only). Finished pages are saved on the device until the book is uploaded.
Text in the page margins is kept apart as side notes. Chapters come from the Contents page when there is one.

## Not yet included
Audio, offline use and install button, courses and notes.
