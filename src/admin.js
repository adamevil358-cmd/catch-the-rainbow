'use strict';
const express = require('express');
const argon2 = require('argon2');
const config = require('./config');
const { query } = require('./db');
const storage = require('./storage');
const { randomToken, sha256, parseCookies, isToken, createLimiter } = require('./security');

const SESSION_MS = 8 * 60 * 60 * 1000;
const cookieOptions = () => ({ httpOnly: true, secure: config.isProd, sameSite: 'strict', path: '/api/admin' });
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

module.exports = function createAdmin(chat) {
  const router = express.Router();
  const perIp = createLimiter(5, 15 * 60_000);
  const overall = createLimiter(50, 15 * 60_000);

  router.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

  router.post('/login', wrap(async (req, res) => {
    if (!perIp(req.ip) || !overall('all')) return res.status(429).json({ error: 'Too many attempts. Wait 15 minutes.' });
    const { username, password } = req.body || {};
    if (!config.adminPasswordHash) return res.status(503).json({ error: 'Admin login is not configured.' });
    if (typeof password !== 'string' || password.length > 200) return res.status(401).json({ error: 'Wrong username or password.' });
    const passwordOk = await argon2.verify(config.adminPasswordHash, password).catch(() => false);
    if (!passwordOk || username !== config.adminUsername) return res.status(401).json({ error: 'Wrong username or password.' });
    const token = randomToken();
    await query('DELETE FROM admin_sessions WHERE expires_at < now()');
    await query('INSERT INTO admin_sessions VALUES ($1,$2)', [sha256(token), new Date(Date.now() + SESSION_MS)]);
    res.cookie('ctr_admin', token, { ...cookieOptions(), maxAge: SESSION_MS });
    res.json({ ok: true });
  }));

  router.use(wrap(async (req, res, next) => {
    const token = parseCookies(req.headers.cookie).ctr_admin;
    const rows = isToken(token)
      ? await query('SELECT 1 FROM admin_sessions WHERE token_hash=$1 AND expires_at > now()', [sha256(token)]) : [];
    if (!rows.length) return res.status(401).json({ error: 'Please log in.' });
    req.adminToken = token;
    next();
  }));

  router.post('/logout', wrap(async (req, res) => {
    await query('DELETE FROM admin_sessions WHERE token_hash=$1', [sha256(req.adminToken)]);
    res.clearCookie('ctr_admin', cookieOptions());
    res.json({ ok: true });
  }));

  // Totals only. The dashboard never shows who is behind a pseudonym.
  router.get('/stats', wrap(async (req, res) => {
    const [totals] = await query(`SELECT
      (SELECT count(*) FROM rooms)::int AS rooms,
      (SELECT count(*) FROM participants WHERE is_active)::int AS online,
      (SELECT count(*) FROM participants)::int AS participants,
      (SELECT count(*) FROM messages)::int AS messages`);
    const daily = await query(`SELECT to_char(d, 'YYYY-MM-DD') AS day, count(m.id)::int AS count
      FROM generate_series((now() AT TIME ZONE 'UTC')::date - 13, (now() AT TIME ZONE 'UTC')::date, '1 day') d
      LEFT JOIN messages m ON (m.created_at AT TIME ZONE 'UTC')::date = d::date
      GROUP BY d ORDER BY d`);
    const kinds = await query('SELECT kind, count(*)::int AS count FROM messages GROUP BY kind');
    const rooms = await query(`SELECT r.id, r.slug, r.name, r.capacity, r.is_closed,
      (SELECT count(*) FROM participants p WHERE p.room_id=r.id AND p.is_active)::int AS online,
      (SELECT count(*) FROM messages m WHERE m.room_id=r.id)::int AS messages
      FROM rooms r ORDER BY r.created_at DESC LIMIT 200`);
    res.json({ totals, daily, kinds, rooms, maxCapacity: config.maxCapacity });
  }));

  router.param('id', (req, res, next, id) => (/^\d{1,15}$/.test(id) ? next() : res.sendStatus(404)));

  router.patch('/rooms/:id', wrap(async (req, res) => {
    const { capacity, closed } = req.body || {};
    if (capacity !== undefined && (!Number.isInteger(capacity) || capacity < 2 || capacity > config.maxCapacity)) {
      return res.status(400).json({ error: `Capacity must be between 2 and ${config.maxCapacity}.` });
    }
    if (closed !== undefined && typeof closed !== 'boolean') return res.sendStatus(400);
    const id = req.params.id;
    await chat.queue(id, async () => {
      await query('UPDATE rooms SET capacity=COALESCE($2,capacity), is_closed=COALESCE($3,is_closed) WHERE id=$1',
        [id, capacity ?? null, closed ?? null]);
      if (closed) await chat.endRoom(id, 'This room has been closed.');
    });
    res.json({ ok: true });
  }));

  router.delete('/rooms/:id', wrap(async (req, res) => {
    const id = req.params.id;
    await chat.queue(id, async () => {
      // Close first so no new messages or files can arrive while deleting.
      await query('UPDATE rooms SET is_closed=TRUE WHERE id=$1', [id]);
      await chat.endRoom(id, 'This room has been deleted.');
    });
    const media = await query('SELECT media_key FROM messages WHERE room_id=$1 AND media_key IS NOT NULL', [id]);
    for (const m of media) await storage.remove(m.media_key);
    await query('DELETE FROM rooms WHERE id=$1', [id]);
    res.json({ ok: true });
  }));

  return router;
};
