'use strict';
(() => {
  const status = document.getElementById('status');
  const create = document.getElementById('create');

  fetch('/api/config').then((r) => r.json()).then((c) => {
    create.capacity.max = c.maxCapacity;
    create.capacity.value = c.defaultCapacity;
  }).catch(() => {});

  create.addEventListener('submit', async (e) => {
    e.preventDefault();
    status.textContent = '';
    const button = create.querySelector('button');
    button.disabled = true;
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: create.elements.namedItem('name').value, capacity: Number(create.capacity.value) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      location.assign(`/r/${data.slug}`);
    } catch (err) {
      status.textContent = err.message || 'Could not create the room.';
      button.disabled = false;
    }
  });

  document.getElementById('join').addEventListener('submit', async (e) => {
    e.preventDefault();
    status.textContent = '';
    const value = e.target.link.value.trim();
    const match = value.match(/(?:\/r\/|^)([a-z0-9]{10})\/?(?:[?#].*)?$/i);
    if (!match) { status.textContent = 'That is not a valid room link or code.'; return; }
    const slug = match[1].toLowerCase();
    try {
      const res = await fetch(`/api/rooms/${slug}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      if (data.closed) throw new Error('This room has been closed.');
      location.assign(`/r/${slug}`);
    } catch (err) {
      status.textContent = err.message || 'Could not reach the server.';
    }
  });
})();
