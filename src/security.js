'use strict';
const crypto = require('node:crypto');

const randomToken = () => crypto.randomBytes(32).toString('base64url');
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore bad cookie */ }
  }
  return out;
}
const isToken = (t) => typeof t === 'string' && /^[A-Za-z0-9_-]{43}$/.test(t);

// Small in-memory rate limiter. Enough for a single server.
function createLimiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, windowMs).unref();
  return (key) => {
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.reset <= now) hits.set(key, (entry = { count: 0, reset: now + windowMs }));
    return ++entry.count <= max;
  };
}

// Runs tasks with the same key one at a time, so events reach browsers in order.
function createQueue() {
  const tails = new Map();
  return (key, task) => {
    const run = (tails.get(key) || Promise.resolve()).then(task);
    const tail = run.catch(() => {}).then(() => { if (tails.get(key) === tail) tails.delete(key); });
    tails.set(key, tail);
    return run;
  };
}

function sameOrigin(origin, host, appUrl) {
  if (!origin) return false;
  try {
    const url = new URL(origin);
    return appUrl ? url.origin === new URL(appUrl).origin : url.host === host;
  } catch { return false; }
}

module.exports = { randomToken, sha256, parseCookies, isToken, createLimiter, createQueue, sameOrigin };
