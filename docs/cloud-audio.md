# Cloud audio helper

Books switched to "cloud helper" in the app get their audio made by free GitHub runners, so nothing has to stay open.

How it works
- In a book's Create audio section, the uploader ticks "Let the free cloud helper make the rest of this book's audio". The book gets a voice.
- `.github/workflows/audio.yml` runs every 20 minutes. It asks the app how many chapters are waiting, then starts up to 8 workers.
- Each worker (`runner/run.mjs`) claims one chapter at a time, reads it with the same Kokoro voice the browser uses, and uploads an MP3. A claim lasts 10 minutes and is renewed while the worker is busy, so two workers never make the same chapter.
- The workers sign in with a random token. Only its SHA-256 fingerprint is stored in the `runner_tokens` table. The token can only claim, read and upload chapters that are waiting. It cannot read anything else.

One-time setup
1. Repository Settings, Secrets and variables, Actions, New repository secret.
2. Name: `RUNNER_TOKEN`. Value: the token (kept out of this repository).

To stop it, delete the secret or delete the row in `runner_tokens`. To make a new token, add a new fingerprint row and replace the secret.

Chapter videos
- Once a story chapter has audio and all of its pictures, the same workflow makes a video: `runner/video.mjs` asks for a chapter (`claim-video`), downloads its audio and pictures, and uses ffmpeg to show each picture for its share of the audio (720 x 720, about the size of the audio). It uploads the MP4 to the app.
- A video is thrown away when the chapter's audio is replaced or removed, or its pictures are removed, so the helper makes a new one.
- The queue endpoint reports `videos` as well as `waiting`. No extra setup is needed.
