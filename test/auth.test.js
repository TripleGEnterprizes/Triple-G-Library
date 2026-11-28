import test from 'node:test'; import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { userFrom, issuerFor } from '../src/auth.js';
test('accepts only valid tokens for this app', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const other = await generateKeyPair('RS256');
  const issuer = 'https://example.clerk.accounts.dev', origin = 'https://app.test';
  const sign = (claims = {}, key = privateKey, exp = '1m') => new SignJWT({ azp: origin, ...claims })
    .setProtectedHeader({ alg: 'RS256' }).setIssuer(claims.iss || issuer).setSubject('user_1').setExpirationTime(exp).sign(key);
  const check = async t => userFrom(await t, { issuer, origin, keys: publicKey });
  assert.equal(await check(sign()), 'user_1');
  await assert.rejects(check(sign({}, other.privateKey)));
  await assert.rejects(check(sign({ azp: 'https://evil.test' })));
  await assert.rejects(check(sign({ iss: 'https://evil.test' })));
  await assert.rejects(check(sign({}, privateKey, Math.floor(Date.now() / 1000) - 60)));
  await assert.rejects(check(sign({ sts: 'pending' })));
});
test('reads the issuer from the publishable key', () =>
  assert.equal(issuerFor('pk_test_' + btoa('abc.clerk.accounts.dev$')), 'https://abc.clerk.accounts.dev'));
