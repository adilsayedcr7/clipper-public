import test from 'node:test';
import assert from 'node:assert/strict';
import { encrypt, decrypt } from '../../src/crypto.mjs';

test('encrypt and decrypt string data', () => {
  const secret = 'my-oauth-refresh-token-12345';
  const cipher = encrypt(secret);
  assert.notEqual(cipher, secret);
  assert.match(cipher, /^[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);

  const plain = decrypt(cipher);
  assert.equal(plain, secret);
});

test('encrypt and decrypt structured json object', () => {
  const obj = { accessToken: 'abc', refreshToken: 'xyz', expiresAt: 1795000000 };
  const cipher = encrypt(obj);
  const plain = decrypt(cipher);
  assert.deepEqual(plain, obj);
});

test('decrypt throws on malformed cipher or invalid tag', () => {
  assert.throws(() => decrypt('bad:format'), /Invalid encrypted payload format/);
  assert.throws(() => decrypt('aW52YWxpZA==:dGFn:Y2lwaGVy'));
});
