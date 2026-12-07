'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const config = require('./config');
const { query } = require('./db');
const storage = require('./storage');
const { detectType } = require('./filetype');
const { isClientId, ERRORS } = require('./chat');
const { sha256, createLimiter } = require('./security');

sharp.cache(false);
sharp.concurrency(1);

const slugChars = 'abcdefghijkmnpqrstuvwxyz23456789';
const newSlug = () => Array.from({ length: 10 }, () => slugChars[crypto.randomInt(slugChars.length)]).join('');
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

// Re-encode images so location and camera details cannot identify the sender.
async function cleanImage(buffer, type) {
  const options = { limitInputPixels: 40_000_000 };
  const animated = ((await sharp(buffer, options).metadata()).pages || 1) > 1;
  let img = sharp(buffer, { ...options, animated });
  if (!animated) img = img.rotate().resize({ width: 2560, height: 2560, fit: 'inside', withoutEnlargement: true });
  return img.toFormat({ jpg: 'jpeg', png: 'png', gif: 'gif', webp: 'webp' }[type.ext]).toBuffer();
}

module.exports = function createRoutes(chat) {
  const router = express.Router();
  const createLimit = createLimiter(10, 60 * 60_000);
  const uploadLimit = createLimiter(5, 60_000);
  const upload = multer({
    dest: os.tmpdir(),
    limits: { fileSize: Math.max(config.maxImageBytes, config.maxVideoBytes), files: 1, fields: 2, fieldSize: 200 },
  });
  let activeUploads = 0;

  router.get('/api/config', (req, res) => res.json({
    defaultCapacity: config.defaultCapacity, maxCapacity: config.maxCapacity,
    maxImageBytes: config.maxImageBytes, maxVideoBytes: config.maxVideoBytes,
  }));

  router.post('/api/rooms', wrap(async (req, res) => {
    const name = String(req.body?.name || '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Rainbow Room';
    const capacity = Number(req.body?.capacity ?? config.defaultCapacity);
    if (!Number.isInteger(capacity) || capacity < 2 || capacity > config.maxCapacity) {
      return res.status(400).json({ error: `Capacity must be between 2 and ${config.maxCapacity}.` });
    }
    if (!createLimit(req.ip)) return res.status(429).json({ error: 'Too many rooms created. Try again later.' });
    const slug = newSlug();
    await query('INSERT INTO rooms (slug, name, capacity) VALUES ($1,$2,$3)', [slug, name, capacity]);
    res.status(201).json({ slug });
  }));

  router.get('/api/rooms/:slug', wrap(async (req, res) => {
    const room = await chat.findRoom(req.params.slug);
    if (!room) return res.status(404).json({ error: ERRORS.not_found });
    res.json({ name: room.name, closed: room.is_closed });
  }));

  // Check who is uploading before reading any file data.
  const requireMember = wrap(async (req, res, next) => {
    const room = await chat.findRoom(req.params.slug);
    if (!room || !req.participantToken) return res.status(404).json({ error: ERRORS.not_found });
    const [me] = await query('SELECT id FROM participants WHERE room_id=$1 AND token_hash=$2 AND is_active',
      [room.id, sha256(req.participantToken)]);
    if (!me || room.is_closed) return res.status(403).json({ error: ERRORS.not_joined });
    if (!uploadLimit(me.id)) return res.status(429).json({ error: ERRORS.too_fast });
    if (activeUploads >= 3) return res.status(503).json({ error: 'The server is busy. Try again in a moment.' });
    activeUploads++;
    res.once('close', () => { activeUploads--; });
    req.member = { roomId: room.id, participantId: me.id };
    next();
  });

  router.post('/api/rooms/:slug/media', requireMember, upload.single('file'), wrap(async (req, res) => {
    const file = req.file;
    let key = null;
    let keep = false;
    try {
      if (!file || !isClientId(req.body.clientId)) return res.status(400).json({ error: ERRORS.invalid });
      let buffer = await fs.readFile(file.path);
      const type = detectType(buffer);
      if (!type) return res.status(415).json({ error: 'Only JPG, PNG, GIF, WebP, MP4 and WebM files are allowed.' });
      const limit = type.kind === 'image' ? config.maxImageBytes : config.maxVideoBytes;
      if (buffer.length > limit) return res.status(413).json({ error: `That ${type.kind} is too large.` });
      if (type.kind === 'image') {
        try { buffer = await cleanImage(buffer, type); }
        catch { return res.status(415).json({ error: 'That image could not be read.' }); }
      }
      key = `${crypto.randomUUID()}.${type.ext}`;
      await storage.save(key, buffer, type.mime);
      const result = await chat.accept(req.member.roomId, req.member.participantId,
        { kind: type.kind, mediaKey: key, mediaMime: type.mime, clientId: req.body.clientId });
      if (result.error) return res.status(409).json({ error: result.error });
      keep = !result.duplicate;
      res.status(201).json({ ok: true });
    } finally {
      if (file) await fs.rm(file.path, { force: true });
      // Remove files that did not become a message. Keep them if the database state is unknown.
      if (key && !keep) {
        const used = await query('SELECT 1 FROM messages WHERE media_key=$1', [key]).catch(() => [1]);
        if (!used.length) await storage.remove(key).catch((e) => console.error('Cleanup failed:', e.message));
      }
    }
  }));

  // Media is visible only to people who joined before it was sent.
  router.get('/media/:id', wrap(async (req, res) => {
    if (!/^\d{1,15}$/.test(req.params.id) || !req.participantToken) return res.sendStatus(404);
    const [m] = await query(
      `SELECT m.media_key, m.media_mime FROM messages m
         JOIN participants p ON p.room_id = m.room_id AND p.token_hash = $2
         JOIN rooms r ON r.id = m.room_id AND NOT r.is_closed
        WHERE m.id = $1 AND m.media_key IS NOT NULL AND m.seq > p.visible_after_seq`,
      [req.params.id, sha256(req.participantToken)]);
    if (!m) return res.sendStatus(404);
    await storage.serve(res, m.media_key, m.media_mime);
  }));

  return router;
};
