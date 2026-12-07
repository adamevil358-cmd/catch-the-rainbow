'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  let data, charts = [];
  const say = (t) => { $('status').textContent = t; };

  function showLogin() { $('login').hidden = false; $('dashboard').hidden = true; }

  async function api(path, method = 'GET', body) {
    const res = await fetch(`/api/admin${path}`, {
      method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== '/login') showLogin();
    if (!res.ok) throw new Error(json.error || 'Request failed.');
    return json;
  }

  function drawCharts() {
    charts.forEach((c) => c.destroy());
    const css = getComputedStyle(document.documentElement);
    const get = (n) => css.getPropertyValue(n).trim();
    Chart.defaults.color = get('--text');
    Chart.defaults.borderColor = get('--soft');
    const base = { responsive: true, maintainAspectRatio: false, animation: false };
    const count = (k) => data.kinds.find((x) => x.kind === k)?.count || 0;
    charts = [
      new Chart($('daily'), {
        type: 'bar',
        data: { labels: data.daily.map((d) => d.day.slice(5)), datasets: [{ label: 'Messages', data: data.daily.map((d) => d.count), backgroundColor: get('--accent') }] },
        options: { ...base, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } },
      }),
      new Chart($('kinds'), {
        type: 'doughnut',
        data: { labels: ['Text', 'Image', 'Video'], datasets: [{ data: ['text', 'image', 'video'].map(count), backgroundColor: [get('--accent'), get('--muted'), get('--c-tint')], borderColor: get('--panel') }] },
        options: base,
      }),
    ];
  }

  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const action = (label, run) => el('button', {
    type: 'button', className: 'btn small', textContent: label,
    onclick: async () => { try { if (await run() !== false) await load(); } catch (e) { say(e.message); } },
  });

  async function load() {
    try { data = await api('/stats'); }
    catch (e) { if (!$('login').hidden) return; throw e; }
    $('login').hidden = true; $('dashboard').hidden = false; say('');
    const labels = { rooms: 'Rooms', online: 'In rooms now', participants: 'Participants', messages: 'Messages' };
    $('totals').replaceChildren(...Object.entries(labels).map(([k, label]) =>
      el('div', { className: 'panel' }, label, el('strong', { textContent: data.totals[k] }))));
    $('rooms').replaceChildren(...data.rooms.map((r) => {
      const cap = el('input', { type: 'number', min: 2, max: data.maxCapacity, value: r.capacity, ariaLabel: `Capacity of ${r.name}` });
      return el('tr', {},
        el('td', {}, el('a', { href: `/r/${r.slug}`, textContent: r.name }), r.is_closed ? ' (closed)' : ''),
        el('td', { textContent: r.online }), el('td', { textContent: r.messages }), el('td', {}, cap),
        el('td', {},
          action('Save', () => api(`/rooms/${r.id}`, 'PATCH', { capacity: Number(cap.value) })),
          action(r.is_closed ? 'Reopen' : 'Close', () => api(`/rooms/${r.id}`, 'PATCH', { closed: !r.is_closed })),
          action('Delete', () => (confirm(`Delete "${r.name}" and all its messages?`) ? api(`/rooms/${r.id}`, 'DELETE') : false))));
    }));
    drawCharts();
  }

  $('login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    try {
      await api('/login', 'POST', { username: f.username.value, password: f.password.value });
      e.target.reset();
      await load();
    } catch (err) { say(err.message); }
  });
  $('refresh').addEventListener('click', () => load().catch((e) => say(e.message)));
  $('logout').addEventListener('click', async () => { await api('/logout', 'POST').catch(() => {}); showLogin(); });
  document.addEventListener('themechange', () => { if (data && !$('dashboard').hidden) drawCharts(); });

  showLogin();
  $('login').hidden = true;
  api('/stats').then(load).catch(() => { showLogin(); say(''); });
})();
