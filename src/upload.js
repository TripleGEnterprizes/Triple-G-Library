// Large files arrive in pieces, so each request finishes well within the life of a sign-in token.
export const PIECE = 5 * 1024 * 1024; // the smallest piece R2 accepts, apart from the last one

/** Handles one upload request. Gives back { reply } to send, or { key } once the whole file is stored. */
export async function receive(req, files, keyFor, type, max, tooBig) {
  const q = new URL(req.url).searchParams, id = q.get('upload'), m = req.method;
  const options = { httpMetadata: { contentType: type } };
  const size = Number(req.headers.get('content-length'));
  const reply = (body, status = 200) => ({ reply: Response.json(body, { status, headers: { 'cache-control': 'no-store' } }) });
  if (!id) {
    const file = crypto.randomUUID();
    if (m === 'POST') return reply({ upload: (await files.createMultipartUpload(keyFor(file), options)).uploadId, file });
    if (!size || size > max) return reply({ error: tooBig }, 413);
    await files.put(keyFor(file), req.body, options);
    return { key: keyFor(file) };
  }
  const file = q.get('file') || '', most = Math.floor(max / PIECE);
  if (!/^[0-9a-f-]{36}$/.test(file)) return reply({ error: 'Bad upload' }, 400);
  try {
    const upload = files.resumeMultipartUpload(keyFor(file), id);
    if (m === 'PUT') {
      const n = Number(q.get('part'));
      if (!Number.isInteger(n) || n < 1 || n > most || !size || size > PIECE) return reply({ error: tooBig }, 413);
      const { partNumber, etag } = await upload.uploadPart(n, await req.arrayBuffer());
      return reply({ partNumber, etag });
    }
    const { parts } = await req.json();
    if (!Array.isArray(parts) || !parts.length || parts.length > most) return reply({ error: 'Bad upload' }, 400);
    await upload.complete(parts);
    return { key: keyFor(file) };
  } catch (e) {
    console.error(e);
    return reply({ error: 'The upload was interrupted' }, 400);
  }
}
