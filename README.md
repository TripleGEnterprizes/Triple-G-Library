# Triple G Library: step one
Sign-in, My Library / All Books, PDF import, chapter review, reading progress.

## Deploying
Cloudflare Workers Builds deploys the `main` branch of this repository.
Build command: none. Deploy command: `npx wrangler deploy`. Worker name: `triple-g-library`.

In Clerk, keep sign-up in Restricted mode (invite only). The app needs no secret key.
`npm test` runs the tests. For local development apply `migrations/0001_init.sql` with
`npx wrangler d1 execute triple-g-library --local --file migrations/0001_init.sql`.

## Not yet included
Scanned PDFs, audio, offline use and install button, courses and notes.
