'use strict';
const config = require('./config');
const { query } = require('./db');
const names = require('./names');
const { parseCookies, isToken, sha256, createLimiter, createQueue, sameOrigin } = require('./security');

const ERRORS = {
  not_found: 'This room does not exist.',
  closed: 'This room has been closed.',
  full: 'This room is full. Try again later.',
  not_joined: 'You are no longer in this room. Reconnecting…',
  too_fast: 'You are sending messages too fast.',
  invalid: 'That message could not be sent.',
  server: 'Something went wrong. Please try again.',
};

function createChat(io) {
  const queue = createQueue();           // one queue per room
  const timers = new Map();              // participantId -> grace timer
  const messageLimit = createLimiter(8, 10_000);
  const joinLimit = createLimiter(30, 60_000);
  const channel = (roomId) => `room:${roomId}`;

  const findRoom = async (slug) => {
    if (typeof slug !== 'string' || !/^[a-z0-9]{10}$/.test(slug)) return null;
    return (await query('SELECT * FROM rooms WHERE slug = $1', [slug]))[0] || null;
  };

  // The only data about other people that ever leaves the server: a sorted list of names.
  async function snapshot(roomId, members) {
    const rows = members || await query('SELECT id, pseudonym FROM participants WHERE room_id = $1 AND is_active', [roomId]);
    return { roster: rows.map((r) => r.pseudonym).sort(), byId: new Map(rows.map((r) => [r.id, r.pseudonym])) };
  }

  const toClient = (m, viewerId) => ({
    id: m.id, seq: Number(m.seq), pseudonym: m.pseudonym, kind: m.kind, body: m.body,
    mediaUrl: m.media_key ? `/media/${m.id}` : null, createdAt: m.created_at,
    mine: m.participant_id === viewerId,
  });

  async function broadcast(roomId, message, members) {
    const { roster, byId } = await snapshot(roomId, members);
    for (const s of await io.in(channel(roomId)).fetchSockets()) {
      const id = s.data.participantId;
      if (!byId.has(id)) continue;
      s.emit('room:update', { you: byId.get(id), roster, message: message ? toClient(message, id) : null });
    }
  }

  const socketsFor = async (roomId, participantId) =>
    (await io.in(channel(roomId)).fetchSockets()).filter((s) => s.data.participantId === participantId);

  async function release(roomId, participantId) {
    await query('UPDATE participants SET is_active = FALSE, pseudonym = NULL, disconnected_at = NULL WHERE id = $1', [participantId]);
    await broadcast(roomId);
  }

  function startGrace(roomId, participantId) {
    clearTimeout(timers.get(participantId));
    timers.set(participantId, setTimeout(() => {
      queue(roomId, async () => {
        timers.delete(participantId);
        if ((await socketsFor(roomId, participantId)).length === 0) await release(roomId, participantId);
      }).catch((e) => console.error('Grace period error:', e.message));
    }, config.graceSeconds * 1000));
  }

  // After a restart nobody is connected, so everyone gets a fresh grace period.
  async function recover() {
    const rows = await query('UPDATE participants SET disconnected_at = now() WHERE is_active RETURNING id, room_id');
    for (const r of rows) startGrace(r.room_id, r.id);
  }

  // Used by both text (socket) and media (HTTP upload) messages.
  function accept(roomId, participantId, { kind, body = null, mediaKey = null, mediaMime = null, clientId }) {
    return queue(roomId, async () => {
      const [result] = await query('SELECT * FROM send_message($1,$2,$3,$4,$5,$6,$7)',
        [roomId, participantId, kind, body, mediaKey, mediaMime, clientId]);
      if (result.error) return { error: ERRORS[result.error], code: result.error };
      if (!result.duplicate) {
        const message = { ...result.message, created_at: new Date(result.message.created_at) };
        await broadcast(roomId, message, result.members);
      }
      return { ok: true, duplicate: result.duplicate };
    });
  }

  io.on('connection', (socket) => {
    const token = parseCookies(socket.handshake.headers.cookie).ctr_pid;
    if (!isToken(token)) return socket.disconnect(true);
    const tokenHash = sha256(token);
    const ip = String(socket.handshake.headers['x-forwarded-for'] || socket.handshake.address).split(',').pop().trim();

    const on = (event, handler) => socket.on(event, async (payload, ack) => {
      if (typeof ack !== 'function') return;
      try { ack(await handler(payload || {})); }
      catch (e) { console.error(`${event} failed:`, e.message); ack({ error: ERRORS.server }); }
    });

    on('room:join', async ({ slug }) => {
      if (!joinLimit(ip + tokenHash)) return { error: ERRORS.server };
      const room = await findRoom(slug);
      if (!room) return { error: ERRORS.not_found, code: 'not_found' };
      if (socket.data.roomId && socket.data.roomId !== room.id) return { error: ERRORS.invalid };
      return queue(room.id, async () => {
        const [joined] = await query('SELECT * FROM join_room($1,$2,$3,$4)', [room.id, tokenHash, names, config.graceSeconds]);
        if (joined.error) return { error: ERRORS[joined.error], code: joined.error };
        const id = joined.participant_id;
        if (!socket.connected) { startGrace(room.id, id); return { error: ERRORS.server }; }
        clearTimeout(timers.get(id));
        timers.delete(id);
        Object.assign(socket.data, { roomId: room.id, participantId: id });
        socket.join(channel(room.id));
        const history = await query(
          `SELECT * FROM (
             SELECT m.* FROM messages m JOIN participants p ON p.id = $2
              WHERE m.room_id = $1 AND m.seq > p.visible_after_seq
              ORDER BY m.seq DESC LIMIT 200) recent
           ORDER BY seq`, [room.id, id]);
        await broadcast(room.id);
        const { roster, byId } = await snapshot(room.id);
        return { ok: true, room: { name: room.name, capacity: room.capacity }, you: byId.get(id), roster,
          messages: history.map((m) => toClient(m, id)) };
      });
    });

    on('message:text', async ({ body, clientId }) => {
      const { roomId, participantId } = socket.data;
      if (!participantId) return { error: ERRORS.not_joined, code: 'not_joined' };
      const text = typeof body === 'string' ? body.replace(/\0/g, '').trim() : '';
      if (!text || text.length > config.maxTextLength || !isClientId(clientId)) return { error: ERRORS.invalid };
      if (!messageLimit(participantId)) return { error: ERRORS.too_fast };
      return accept(roomId, participantId, { kind: 'text', body: text, clientId });
    });

    on('room:leave', async () => {
      const { roomId, participantId } = socket.data;
      if (!participantId) return { ok: true };
      return queue(roomId, async () => {
        for (const s of await socketsFor(roomId, participantId)) {
          if (s.id !== socket.id) s.emit('room:ended', { reason: 'You left this room in another tab.' });
          s.data.participantId = null;
          s.leave(channel(roomId));
        }
        await release(roomId, participantId);
        return { ok: true };
      });
    });

    socket.on('disconnect', () => {
      const { roomId, participantId } = socket.data;
      if (!participantId) return;
      queue(roomId, async () => {
        if ((await socketsFor(roomId, participantId)).length) return;
        await query('UPDATE participants SET disconnected_at = now() WHERE id = $1 AND is_active', [participantId]);
        startGrace(roomId, participantId);
      }).catch((e) => console.error('Disconnect error:', e.message));
    });
  });

  // Admin closed or deleted a room.
  async function endRoom(roomId, reason) {
    io.to(channel(roomId)).emit('room:ended', { reason });
    io.in(channel(roomId)).disconnectSockets(true);
    await query('UPDATE participants SET is_active = FALSE, pseudonym = NULL, disconnected_at = NULL WHERE room_id = $1', [roomId]);
  }

  // Browsers always send Origin on cross-site connections, but omit it on some same-site ones.
  const allowRequest = (req, done) =>
    done(null, !req.headers.origin || sameOrigin(req.headers.origin, req.headers.host, config.appUrl));

  return { accept, recover, endRoom, findRoom, messageLimit, allowRequest, queue };
}

const isClientId = (v) => typeof v === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(v);
module.exports = { createChat, isClientId, ERRORS };
