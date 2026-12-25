import { Languages } from './languages.js';

// Verktygets eget namn. Varje instans kan sätta ett annat i sina inställningar.
export const TOOL = 'Culturo';

// Webbläsarens ram får samma färg som sidans topp (--shell i style.css).
// Ett nytt tema behöver en rad här, ett färgblock i style.css, två ikoner i public/icons och ett val i index.html.
export const PALETTES = {
  neutral: { light: '#DDE2E8', dark: '#17191D' },
  pink: { light: '#F6AFC7', dark: '#17191D' },
};

const LINKS = { openLibrary: ['https://openlibrary.org/', 'Open Library'], libris: ['https://libris.kb.se/', 'Libris'], google: ['https://books.google.com/', 'Google Books'], igdb: ['https://www.igdb.com/', 'IGDB.com'] };
const escape = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// Fylls i på servern, så att fel namn eller färg aldrig hinner synas.
export function fillPage(html, { siteName, tagline, palette, logo, showName }, { matomo = null, assets = '', language = new Languages('').get(), siteLanguage = language.code, languages = [], google = false, igdb = false } = {}) {
  const key = Object.hasOwn(PALETTES, palette) ? palette : 'neutral';
  const intro = tagline ? tagline.replace(/([^.!?])$/, '$1.') + ' ' : '';
  const values = {
    nameClass: showName === false ? 'sr' : '',
    // En bred logotyp blir oläslig som ikon, då behålls temats.
    icon: logo && logo.width / logo.height < 1.5 && logo.height / logo.width < 1.5 ? `/brand/${logo.file}` : `/icons/${key}.svg`,
    tool: TOOL, name: siteName || TOOL, tagline: tagline || '', palette: key,
    description: intro + language.t('meta.description'), lang: language.code, assets,
    shellLight: PALETTES[key].light, shellDark: PALETTES[key].dark,
    matomoUrl: matomo?.url ?? '', matomoSite: matomo?.site ?? '', matomoHost: matomo?.host ?? '',
  };
  if (logo) html = html.replace(/<!--logo-->[\s\S]*?<!--\/logo-->/, () => `<img src="/brand/${logo.file}" width="${logo.width}" height="${logo.height}" alt="">`);
  if (!google) html = html.replace(/<!--google-->[\s\S]*?<!--\/google-->\n?/g, '');
  if (!igdb) html = html.replace(/<!--igdb-->[\s\S]*?<!--\/igdb-->\n?/g, '');
  if (!matomo) html = html.replace(/<!--matomo-->[\s\S]*?<!--\/matomo-->\n?/g, '');
  const text = key => escape(language.t(key, { name: values.name, host: values.matomoHost }))
    .replace(/\{(\w+)\}/g, (all, k) => Object.hasOwn(LINKS, k) ? `<a href="${LINKS[k][0]}" target="_blank" rel="noopener">${LINKS[k][1]}</a>` : all);
  // JSON i en script-tagg: < får inte stå kvar, annars kan en text avsluta taggen.
  const messages = () => JSON.stringify({ lang: language.code, siteLanguage, languages, messages: language.messages }).replace(/</g, '\\u003c');
  return html.replace(/\{\{(t\.)?([\w.]+)\}\}/g, (_, translated, k) => translated ? text(k) : k === 'messages' ? messages() : escape(values[k]));
}
