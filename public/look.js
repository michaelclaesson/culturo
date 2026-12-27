// The appearance, which visitors can change with the cog. Their choices are saved in the browser, but only what differs from the site's settings.
import { $, el, openBelow } from './dom.js';
import { lang, languages, siteLanguage } from './i18n.js';
import { state } from './state.js';

// What applies until the settings have arrived from the server.
export const LOOK_DEFAULTS = { titleColor: true, titleSize: false, compact: false, swedishTitles: false, showPosters: true };

let ownChoices = {};
try { ownChoices = JSON.parse(localStorage.getItem('look')) ?? {}; } catch { /* saved choices cannot be read */ }

function siteChoice(name) {
  // Someone who has switched to another language than the site's gets original titles, unless Swedish was chosen.
  if (name === 'swedishTitles' && lang !== siteLanguage && !/^sv\b/.test(lang)) return false;
  return state.settings[name] ?? LOOK_DEFAULTS[name];
}
export const lookOn = name => ownChoices[name] ?? siteChoice(name);

function save() {
  for (const name of Object.keys(LOOK_DEFAULTS)) if (ownChoices[name] === siteChoice(name)) delete ownChoices[name];
  try { localStorage.setItem('look', JSON.stringify(ownChoices)); } catch { /* then only applies until the page is closed */ }
  applyLook();
}

export function followSiteLook() {
  for (const name of Object.keys(LOOK_DEFAULTS)) delete ownChoices[name];
  save();
}

export function applyLook() {
  const { classList } = document.body;
  classList.toggle('one-color', !lookOn('titleColor'));
  classList.toggle('one-size', !lookOn('titleSize'));
  // Large titles need room, so the list can only be compact when they are off.
  classList.toggle('compact', !lookOn('titleSize') && lookOn('compact'));
  // The editing page always has covers, as a missing one is something to fix.
  classList.toggle('no-covers', !state.admin && !lookOn('showPosters'));
  $('#own-covers').hidden = state.admin;
  $('#own-compact').hidden = lookOn('titleSize');
  for (const box of document.querySelectorAll('[data-look]')) box.checked = lookOn(box.dataset.look);
  for (const button of document.querySelectorAll('[data-theme-choice]')) button.setAttribute('aria-pressed', String(button.dataset.themeChoice === (ownChoices.theme ?? 'auto')));
  applyTheme(ownChoices.theme); // In theme.js, which runs before the page is drawn.
}

// The language is filled in by the server, so the choice is saved in a cookie. The site's own language needs none.
export function saveLanguage(code) {
  document.cookie = `language=${code ?? ''}; Path=/; Max-Age=${code ? 365 * 86400 : 0}; SameSite=Lax`;
}

export function startLookMenu(redrawList) {
  // The menu is wide. It stays at the right edge for visitors, and where the screen has no room to the right of the cog.
  openBelow($('#look'), $('#open-look'), () => state.admin && matchMedia('(min-width: 56rem)').matches);
  for (const box of document.querySelectorAll('[data-look]')) box.onchange = () => {
    ownChoices[box.dataset.look] = box.checked;
    save();
    // The titles are switched in the list itself, and the order may change. A compact list has other rows on phones.
    if (box.dataset.look !== 'titleColor') redrawList();
  };
  for (const button of document.querySelectorAll('[data-theme-choice]')) button.onclick = () => {
    if (button.dataset.themeChoice === 'auto') delete ownChoices.theme; else ownChoices.theme = button.dataset.themeChoice;
    save();
  };

  const languageMenu = $('#own-language select');
  $('#own-language').hidden = languages.length < 2;
  languageMenu.replaceChildren(...languages.map(({ code, name }) => el('option', { value: code, lang: code }, name)));
  languageMenu.value = lang;
  languageMenu.onchange = () => {
    saveLanguage(languageMenu.value === siteLanguage ? null : languageMenu.value);
    location.reload();
  };
}
