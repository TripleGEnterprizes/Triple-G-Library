// Passes the public Kokoro voice model through from Hugging Face. Only these files of this one model.
const ALLOWED = /^\/hf\/(onnx-community\/Kokoro-82M-v1\.0-ONNX\/resolve\/main\/(?:config\.json|tokenizer\.json|tokenizer_config\.json|onnx\/model(?:_[a-z0-9]+)?\.onnx|voices\/[a-z]{2}_[a-z]+\.bin))$/;
export async function voiceFile(req, url, fetcher = fetch) {
  const path = url.pathname.match(ALLOWED)?.[1];
  if (!path || !['GET', 'HEAD'].includes(req.method)) return new Response('Not found', { status: 404 });
  const upstream = await fetcher('https://huggingface.co/' + path, { method: req.method });
  if (!upstream.ok) return new Response('The voice host did not send this file', { status: upstream.status === 404 ? 404 : 502 });
  const headers = { 'cache-control': 'public, max-age=86400' };
  for (const name of ['content-type', 'content-length']) {
    const value = upstream.headers.get(name);
    if (value) headers[name] = value;
  }
  return new Response(upstream.body, { status: 200, headers });
}
