// Voice files come from Hugging Face. Its replies are sometimes refused for this app's web address,
// so each file has a second way in: voices from the same package on jsDelivr, the rest through this app.
export const HOST = 'https://huggingface.co/';
const VOICE = /\/voices\/([a-z]{2}_[a-z]+\.bin)$/;
const PACKAGE = 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/voices/';
export function withBackup(direct) {
  return async (input, init) => {
    const url = String(input?.url || input);
    if (!url.startsWith(HOST)) return direct(input, init);
    try {
      const r = await direct(input, init);
      if (r.ok) return r;
    } catch (e) { if (e?.name === 'AbortError') throw e; }
    const voice = url.match(VOICE)?.[1];
    const r = await direct(voice ? PACKAGE + voice : '/hf/' + url.slice(HOST.length), init);
    // The voice library saves whatever it receives, so an error page must never reach it.
    if (voice && !r.ok) throw new TypeError('Failed to fetch the voice file');
    return r;
  };
}
