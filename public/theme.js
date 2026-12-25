// Runs before the page is drawn, so that light or dark mode does not flash on load.
const shell = Object.fromEntries([...document.querySelectorAll('meta[name=theme-color]')].map(m => [m.media.includes('dark') ? 'dark' : 'light', m.content]));
globalThis.applyTheme = theme => {
  const forced = theme === 'light' || theme === 'dark';
  if (forced) document.documentElement.dataset.theme = theme; else delete document.documentElement.dataset.theme;
  for (const m of document.querySelectorAll('meta[name=theme-color]'))
    m.content = (forced ? theme === 'dark' : m.media.includes('dark')) ? shell.dark : shell.light;
};
try { applyTheme(JSON.parse(localStorage.getItem('look'))?.theme); } catch { /* saved choices cannot be read */ }
