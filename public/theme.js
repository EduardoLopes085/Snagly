// Runs before CSS so saved appearance is applied before the first paint.
(() => {
  let theme = 'system', motion = 'system';
  try {
    const stored = JSON.parse(localStorage.getItem('snagly.appearance') || '{}');
    if (['system', 'light', 'dark'].includes(stored.theme)) theme = stored.theme;
    if (['system', 'reduced'].includes(stored.motion)) motion = stored.motion;
  } catch { /* Storage can be unavailable in a private or restricted context. */ }
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.scheme = theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
  document.documentElement.dataset.motion = motion;
})();
