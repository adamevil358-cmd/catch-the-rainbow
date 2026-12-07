'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseCookies, createLimiter, createQueue, sameOrigin, randomToken, isToken } = require('../src/security');
const { detectType } = require('../src/filetype');
const names = require('../src/names');

test('cookies and tokens', () => {
  assert.deepStrictEqual(parseCookies('a=1; b=%20x; bad=%'), { a: '1', b: ' x' });
  assert.ok(isToken(randomToken()));
  assert.ok(!isToken('short'));
});
test('rate limiter', () => {
  const allow = createLimiter(2, 1000);
  assert.deepStrictEqual([allow('a'), allow('a'), allow('a'), allow('b')], [true, true, false, true]);
});
test('queue keeps order and survives errors', async () => {
  const queue = createQueue();
  const seen = [];
  const first = queue('r', async () => { await new Promise((r) => setTimeout(r, 20)); seen.push(1); throw new Error('x'); });
  const second = queue('r', async () => seen.push(2));
  await assert.rejects(first);
  await second;
  assert.deepStrictEqual(seen, [1, 2]);
});
test('origin check', () => {
  assert.ok(sameOrigin('https://a.com', 'x', 'https://a.com'));
  assert.ok(!sameOrigin('https://evil.com', 'a.com', 'https://a.com'));
  assert.ok(!sameOrigin('null', 'a.com', ''));
});
test('file type comes from content', () => {
  const pad = (b) => Buffer.concat([b, Buffer.alloc(16)]);
  assert.strictEqual(detectType(pad(Buffer.from([0xff, 0xd8, 0xff]))).mime, 'image/jpeg');
  assert.strictEqual(detectType(pad(Buffer.from('\0\0\0\x18ftypisom', 'latin1'))).mime, 'video/mp4');
  assert.strictEqual(detectType(pad(Buffer.from('<html><script>'))), null);
});
test('enough unique names', () => assert.strictEqual(new Set(names).size, 144));
