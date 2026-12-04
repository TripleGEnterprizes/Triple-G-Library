import { userFrom, issuerFor } from './auth.js';
import { handle, json } from './api.js';
import { voiceFile } from './voice-files.js';
import { allowed, runner } from './runner.js';

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/hf/')) return voiceFile(req, url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (url.pathname === '/api/config') return json({ clerkKey: env.CLERK_PUBLISHABLE_KEY });
    if (url.pathname.startsWith('/api/runner/')) {
      if (!(await allowed(req, env))) return json({ error: 'Not allowed' }, 401);
      try { return await runner(req, env, url.pathname.slice('/api/runner/'.length)); } catch (e) { console.error(e); return json({ error: 'Something went wrong' }, 500); }
    }
    const token = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
    let userId;
    try {
      userId = await userFrom(token, { issuer: issuerFor(env.CLERK_PUBLISHABLE_KEY), origin: env.APP_ORIGIN || url.origin });
    } catch { return json({ error: 'Sign in required' }, 401); }
    try { return await handle(req, env, userId); }
    catch (e) { console.error(e); return json({ error: 'Something went wrong' }, 500); }
  },
};
