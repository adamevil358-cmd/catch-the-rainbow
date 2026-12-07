'use strict';
(() => {
  const root = document.documentElement;
  const read = () => { try { return localStorage.getItem('ctr-theme'); } catch { return null; } };
  const apply = (theme) => {
    root.dataset.theme = theme;
    const button = document.querySelector('[data-theme-toggle]');
    if (button) button.textContent = theme === 'dark' ? '■ Black' : '☾ Purple';
    document.dispatchEvent(new Event('themechange'));
  };
  apply(read() || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  document.addEventListener('DOMContentLoaded', () => {
    apply(root.dataset.theme);
    document.querySelector('[data-theme-toggle]')?.addEventListener('click', () => {
      const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('ctr-theme', next); } catch { /* storage blocked */ }
      apply(next);
    });
  });
  addEventListener('storage', (e) => { if (e.key === 'ctr-theme' && e.newValue) apply(e.newValue); });
})();
