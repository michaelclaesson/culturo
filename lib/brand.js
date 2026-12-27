import { Languages } from './languages.js';

// The tool's own name. Each instance can set another in its settings.
export const TOOL = 'Culturo';

// The browser frame gets the same colour as the top of the page (--shell in style.css).
// A new theme needs a line here, a colour block in style.css, two icons in public/icons and an option in index.html.
export const PALETTES = {
  neutral: { light: '#DDE2E8', dark: '#17191D' },
  pink: { light: '#F6AFC7', dark: '#17191D' },
};

const LINKS = { openLibrary: ['https://openlibrary.org/', 'Open Library'], libris: ['https://libris.kb.se/', 'Libris'], google: ['https://books.google.com/', 'Google Books'], igdb: ['https://www.igdb.com/', 'IGDB.com'] };
const escape = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// Filled in on the server, so that the wrong name or colour is never seen.
export function fillPage(html, { siteName, tagline, palette, logo, showName }, { matomo = null, assets = '', language = new Languages('').get(), siteLanguage = language.code, languages = [], google = false, igdb = false, admin = false, heading = '', listAddress = '/api/items', share = {} } = {}) {
  const key = Object.hasOwn(PALETTES, palette) ? palette : 'neutral';
  const intro = tagline ? tagline.replace(/([^.!?])$/, '$1.') + ' ' : '';
  const values = {
    nameClass: showName === false ? 'sr' : '',
    // A wide logo is unreadable as an icon, so the theme's icon is kept.
    icon: logo && logo.width / logo.height < 1.5 && logo.height / logo.width < 1.5 ? `/brand/${logo.file}` : `/icons/${key}.svg`,
    tool: TOOL, name: siteName || TOOL, heading, listAddress, tagline: tagline || '', palette: key,
    description: share.description ?? intro + language.t('meta.description'), lang: language.code, assets,
    shellLight: PALETTES[key].light, shellDark: PALETTES[key].dark,
    shareTitle: share.year ? `${share.year}, ${siteName || TOOL}` : siteName || TOOL, shareUrl: share.url ?? '/',
    // Until the image is made, the theme's icon is shown.
    shareImage: share.image ?? `${share.base ?? ''}/icons/${key}.png`, shareCard: share.image ? 'summary_large_image' : 'summary',
    shareWidth: String(share.width ?? 180), shareHeight: String(share.height ?? 180),
    matomoUrl: matomo?.url ?? '', matomoSite: matomo?.site ?? '', matomoHost: matomo?.host ?? '',
  };
  if (logo) html = html.replace(/<!--logo-->[\s\S]*?<!--\/logo-->/, () => `<img src="/brand/${logo.file}" width="${logo.width}" height="${logo.height}" alt="">`);
  // Parts that are not used are left out, with their markers. The tools for managing the site are only sent to the owner.
  for (const [part, isUsed] of Object.entries({ admin, google, igdb, matomo })) {
    if (!isUsed) html = html.replace(new RegExp(`<!--${part}-->[\\s\\S]*?<!--/${part}-->\\n?`, 'g'), '');
  }
  const text = key => escape(language.t(key, { name: values.name, host: values.matomoHost }))
    .replace(/\{(\w+)\}/g, (all, k) => Object.hasOwn(LINKS, k) ? `<a href="${LINKS[k][0]}" target="_blank" rel="noopener">${LINKS[k][1]}</a>` : all);
  // JSON in a script tag: < must not remain, or a text could end the tag.
  const messages = () => JSON.stringify({ lang: language.code, siteLanguage, languages, messages: language.messages }).replace(/</g, '\\u003c');
  return html.replace(/\{\{(t\.)?([\w.]+)\}\}/g, (_, translated, k) => translated ? text(k) : k === 'messages' ? messages() : escape(values[k]));
}
