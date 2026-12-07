'use strict';
// Homepage only: pixel title and the rainbow that grows from one cloud to the other.
(() => {
  const scene = document.getElementById('scene');
  const title = document.getElementById('title');
  const ctx = scene.getContext('2d');
  let colors;
  const readColors = () => {
    const css = getComputedStyle(document.documentElement);
    const get = (n) => css.getPropertyValue(n).trim();
    colors = {
      bands: [1, 2, 3, 4, 5, 6, 7].map((i) => get(`--r${i}`)),
      dark: get('--c-dark'), mid: get('--c-mid'), light: get('--c-light'), tint: get('--c-tint'),
      text: get('--text'), accent: get('--accent'),
    };
  };

  // 5x7 letters for the title.
  const font = {
    C: '01110 10001 10000 10000 10000 10001 01110', A: '01110 10001 10001 11111 10001 10001 10001',
    T: '11111 00100 00100 00100 00100 00100 00100', H: '10001 10001 10001 11111 10001 10001 10001',
    E: '11111 10000 10000 11110 10000 10000 11111', R: '11110 10001 10001 11110 10100 10010 10001',
    I: '11111 00100 00100 00100 00100 00100 11111', N: '10001 11001 11001 10101 10011 10011 10001',
    B: '11110 10001 10001 11110 10001 10001 11110', O: '01110 10001 10001 10001 10001 10001 01110',
    W: '10001 10001 10001 10101 10101 11011 10001',
  };
  function drawTitle() {
    const text = 'CATCH THE RAINBOW';
    title.width = text.length * 6 * 6;
    title.height = 8 * 6;
    const t = title.getContext('2d');
    const paint = (color, offset) => {
      t.fillStyle = color;
      [...text].forEach((letter, i) => (font[letter] || '').split(' ').forEach((row, y) =>
        [...row].forEach((bit, x) => { if (bit === '1') t.fillRect((i * 6 + x) * 6 + offset, y * 6 + offset, 6, 6); })));
    };
    paint(colors.accent, 3);
    paint(colors.text, 0);
  }

  // A cloud is a union of circles, snapped to the pixel grid.
  const puffs = [[11, 13, 8], [22, 8, 9], [33, 13, 8], [18, 16, 8], [27, 16, 8], [6, 17, 5], [39, 17, 5]];
  const inside = (x, y) => y < 22 && puffs.some(([cx, cy, r]) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r);
  function drawCloud(left, top) {
    for (let y = -2; y < 24; y++) {
      for (let x = -1; x < 47; x++) {
        if (!inside(x, y)) continue;
        const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
        let c = colors.light;
        if (edge) c = colors.dark;
        else if (y >= 19) c = colors.mid;
        else if (y >= 16 || (y === 15 && x % 2 === 0)) c = colors.tint;
        ctx.fillStyle = c;
        ctx.fillRect(left + x, top + y, 1, 1);
      }
    }
  }

  // Rainbow arc, drawn in 2x2 blocks. progress runs from 0 (left cloud) to 1 (right cloud).
  function drawRainbow(progress) {
    const cx = 96, cy = 68, outer = 76, band = 3;
    for (let y = 0; y < cy; y += 2) {
      for (let x = 0; x < 192; x += 2) {
        const dx = x + 1 - cx, dy = (y + 1 - cy) * 1.2;
        const i = Math.floor((outer - Math.hypot(dx, dy)) / band);
        if (i < 0 || i > 6) continue;
        const along = 1 - Math.atan2(-dy, dx) / Math.PI;
        if (along > progress) continue;
        ctx.fillStyle = colors.bands[i];
        ctx.fillRect(x, y, 2, 2);
      }
    }
  }

  function draw(progress, alpha = 1) {
    ctx.clearRect(0, 0, scene.width, scene.height);
    ctx.globalAlpha = alpha;
    drawRainbow(progress);
    ctx.globalAlpha = 1;
    drawCloud(4, 56);
    drawCloud(142, 56);
  }

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const grow = 3500, hold = 3500, fade = 800, rest = 500;
  let start = null, last = [1, 1];
  function frame(now) {
    start ??= now;
    const t = (now - start) % (grow + hold + fade + rest);
    if (still.matches) last = [1, 1];
    else if (t < grow) last = [t / grow, 1];
    else if (t < grow + hold) last = [1, 1];
    else if (t < grow + hold + fade) last = [1, 1 - (t - grow - hold) / fade];
    else last = [0, 1];
    draw(...last);
    requestAnimationFrame(frame);
  }
  const refresh = () => { readColors(); drawTitle(); draw(...last); };
  document.addEventListener('themechange', refresh);
  refresh();
  requestAnimationFrame(frame);
})();
