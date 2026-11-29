import test from 'node:test';
import assert from 'node:assert/strict';
import { withBackup } from '../public/voice-files.js';
import { voiceFile } from '../src/voice-files.js';

const HF = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/';
const refused = (calls, ok = true) => async url => {
  calls.push(String(url));
  if (String(url).startsWith('https://huggingface.co/')) throw new TypeError('Failed to fetch');
  return new Response('file', { status: ok ? 200 : 502 });
};

test('a refused voice comes from the package and a refused model comes through the app', async () => {
  const calls = [], get = withBackup(refused(calls));
  assert.equal(await (await get(HF + 'voices/af_bella.bin')).text(), 'file');
  await get(HF + 'onnx/model.onnx');
  assert.deepEqual(calls.filter(u => !u.startsWith('https://huggingface.co/')), [
    'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/voices/af_bella.bin',
    '/hf/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/onnx/model.onnx']);
});
test('a working host is used directly and other addresses are untouched', async () => {
  const calls = [], get = withBackup(async url => { calls.push(url); return new Response('x'); });
  await get(HF + 'config.json'); await get('https://example.com/a');
  assert.equal(calls.length, 2);
});
test('an error page is never handed over as a voice', async () => {
  await assert.rejects(withBackup(refused([], false))(HF + 'voices/af_bella.bin'), /Failed to fetch/);
});
test('the app passes through only the voice model files', async () => {
  const asked = [], fetcher = async url => { asked.push(url); return new Response('data', { headers: { 'content-type': 'application/json', 'set-cookie': 'a=1' } }); };
  const go = (path, method = 'GET') => { const url = new URL('https://app.test' + path); return voiceFile(new Request(url, { method }), url, fetcher); };
  const good = await go('/hf/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/config.json');
  assert.equal(good.status, 200);
  assert.equal(good.headers.get('set-cookie'), null);
  for (const path of ['/hf/other/model/resolve/main/config.json', '/hf/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/README.md', '/hf/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/onnx/%2e%2e/x'])
    assert.equal((await go(path)).status, 404);
  assert.equal((await go('/hf/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/config.json', 'POST')).status, 404);
  assert.equal(asked.length, 1);
});
