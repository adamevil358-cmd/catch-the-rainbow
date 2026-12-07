'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const slug = location.pathname.split('/').filter(Boolean)[1];
  const socket = io({ autoConnect: false });
  const shown = new Set();
  let joined = false, ended = false, busy = false, pending = null;
  let limits = { maxImageBytes: 8 * 1048576, maxVideoBytes: 25 * 1048576 };
  fetch('/api/config').then((r) => r.json()).then((c) => { limits = c; }).catch(() => {});

  const say = (text) => { $('status').textContent = text; };
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  const updateSend = () => { $('send').disabled = !joined || busy; $('file').disabled = !joined || busy; };

  function setIdentity(you, roster) {
    $('me').textContent = you;
    $('count').textContent = `(${roster.length})`;
    $('roster').replaceChildren(...roster.map((name) => {
      const li = document.createElement('li');
      li.textContent = name === you ? `${name} (you)` : name;
      return li;
    }));
    $('hint').textContent = roster.length < 2
      ? 'Names start swapping when someone else joins.'
      : 'Names swap after every message.';
  }

  // textContent only, so messages can never inject HTML.
  function addMessage(m) {
    if (!m || shown.has(m.id)) return;
    shown.add(m.id);
    const list = $('messages');
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    const li = document.createElement('li');
    li.className = m.mine ? 'msg mine' : 'msg';
    const head = document.createElement('header');
    const who = document.createElement('b');
    who.textContent = m.pseudonym;
    const time = new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    head.append(who, `${m.mine ? ' (you)' : ''} · ${time}`);
    li.append(head);
    const scroll = () => { if (nearBottom || m.mine) list.scrollTop = list.scrollHeight; };
    if (m.kind === 'text') {
      const p = document.createElement('p');
      p.textContent = m.body;
      li.append(p);
    } else {
      const el = document.createElement(m.kind === 'image' ? 'img' : 'video');
      if (m.kind === 'image') { el.alt = `Image from ${m.pseudonym}`; el.onload = scroll; }
      else { el.controls = true; el.preload = 'metadata'; el.playsInline = true; el.onloadedmetadata = scroll; }
      el.src = m.mediaUrl;
      li.append(el);
    }
    list.append(li);
    scroll();
  }

  function stop(text) {
    ended = true; joined = false; updateSend();
    say(text);
    socket.disconnect();
  }

  function join() {
    socket.timeout(10000).emit('room:join', { slug }, (err, res) => {
      if (err) return say('The server is slow to answer. Reload the page to retry.');
      if (res.error) return stop(res.error);
      joined = true; updateSend();
      $('room-name').textContent = res.room.name;
      document.title = `${res.room.name} · Catch the Rainbow`;
      setIdentity(res.you, res.roster);
      res.messages.forEach(addMessage);
      say('');
    });
  }

  socket.on('connect', join);
  socket.on('disconnect', (reason) => {
    joined = false; updateSend();
    if (ended) return;
    say('Connection lost. Reconnecting…');
    if (reason === 'io server disconnect') setTimeout(() => socket.connect(), 2000);
  });
  socket.on('connect_error', () => say('Cannot connect. Retrying…'));
  socket.on('room:update', ({ you, roster, message }) => { setIdentity(you, roster); addMessage(message); });
  socket.on('room:ended', ({ reason }) => stop(reason));

  $('composer').addEventListener('submit', (e) => {
    e.preventDefault();
    const body = $('text').value.trim();
    if (!body || !joined || busy) return;
    // Reuse the ID when retrying the same text, so it cannot be posted twice.
    if (!pending || pending.body !== body) pending = { body, clientId: newId() };
    busy = true; updateSend();
    $('text').value = ''; // clear at once; the text comes back if sending fails
    const restore = () => {
      const typed = $('text').value;
      $('text').value = typed.trim() ? `${body}\n${typed}` : body;
    };
    socket.timeout(10000).emit('message:text', pending, (err, res) => {
      busy = false; updateSend();
      if (err) { restore(); return say('Not confirmed. Press Send to retry.'); }
      if (res.error) { restore(); say(res.error); if (res.code === 'not_joined') join(); return; }
      pending = null; say('');
    });
  });
  $('text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); }
  });

  $('file').addEventListener('change', async () => {
    const file = $('file').files[0];
    $('file').value = '';
    if (!file || !joined || busy) return;
    const limit = file.type.startsWith('video/') ? limits.maxVideoBytes : limits.maxImageBytes;
    if (file.size > limit) return say(`File is too large. Limit: ${Math.round(limit / 1048576)} MB.`);
    const form = new FormData();
    form.append('clientId', newId());
    form.append('file', file, 'upload'); // the original file name is never sent
    busy = true; updateSend(); say('Uploading…');
    try {
      const res = await fetch(`/api/rooms/${slug}/media`, { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      say(res.ok ? '' : data.error || 'Upload failed.');
    } catch { say('Upload failed. Check your connection.'); }
    busy = false; updateSend();
  });

  $('copy').addEventListener('click', async () => {
    const url = `${location.origin}/r/${slug}`;
    try {
      await navigator.clipboard.writeText(url);
      $('copy').textContent = 'Copied!';
      setTimeout(() => { $('copy').textContent = 'Copy Room Link'; }, 2000);
    } catch {
      $('link').hidden = false; $('link').value = url; $('link').select();
      say('Copy the selected link manually.');
    }
  });

  $('leave').addEventListener('click', () => {
    if (!socket.connected) return location.assign('/');
    ended = true;
    socket.timeout(3000).emit('room:leave', {}, () => location.assign('/'));
  });

  if (matchMedia('(max-width: 700px)').matches) $('people').open = false;
  socket.connect();
})();
