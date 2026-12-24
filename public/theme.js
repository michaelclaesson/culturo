// Körs innan sidan ritas, så att ljust eller mörkt läge inte blinkar till vid laddning.
globalThis.applyTheme = theme => {
  const forced = theme === 'light' || theme === 'dark';
  if (forced) document.documentElement.dataset.theme = theme; else delete document.documentElement.dataset.theme;
  for (const m of document.querySelectorAll('meta[name=theme-color]'))
    m.content = (forced ? theme === 'dark' : m.media.includes('dark')) ? '#17191D' : '#F6AFC7';
};
try { applyTheme(JSON.parse(localStorage.getItem('utseende'))?.theme); } catch { /* sparade val går inte att läsa */ }
