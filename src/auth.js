import { createRemoteJWKSet, jwtVerify } from 'jose';

// Clerk session tokens are verified with Clerk's public keys, so no secret key is needed.
export const issuerFor = publishableKey => 'https://' + atob(publishableKey.split('_')[2]).replace(/\$$/, '');
const cache = new Map();
function remoteKeys(issuer) {
  if (!cache.has(issuer)) cache.set(issuer, createRemoteJWKSet(new URL(issuer + '/.well-known/jwks.json')));
  return cache.get(issuer);
}

export async function userFrom(token, { issuer, origin, keys = remoteKeys(issuer) }) {
  const { payload } = await jwtVerify(token, keys, { issuer, algorithms: ['RS256'], requiredClaims: ['exp', 'sub'] });
  if (payload.azp && payload.azp !== origin) throw new Error('Wrong origin');
  if (payload.sts === 'pending') throw new Error('Session not complete');
  return payload.sub;
}
