// Körs innan sidan ritas, så att ljust eller mörkt läge inte blinkar till vid laddning.
const shell = Object.fromEntries([...document.querySelectorAll('meta[name=theme-color]')].map(m => [m.media.includes('dark') ? 'dark' : 'light', m.content]));
globalThis.applyTheme = theme => {
  const forced = theme === 'light' || theme === 'dark';
  if (forced) document.documentElement.dataset.theme = theme; else delete document.documentElement.dataset.theme;
  for (const m of document.querySelectorAll('meta[name=theme-color]'))
    m.content = (forced ? theme === 'dark' : m.media.includes('dark')) ? shell.dark : shell.light;
};
try { applyTheme(JSON.parse(localStorage.getItem('utseende'))?.theme); } catch { /* sparade val går inte att läsa */ }
