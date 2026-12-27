// The search under Add. The chosen match fills in the form in editor.js.
import { api } from '../api.js';
import { $, el } from '../dom.js';
import { showProgress } from '../feedback.js';
import { explain, t } from '../i18n.js';
import { state } from '../state.js';
import { findSameWork } from '../works.js';
import { openEditor, matchPoster } from './editor.js';

const GOOGLE_LOGO = 'https://books.google.com/googlebooks/images/poweredby.png';

const form = $('#finder-form'), errorText = $('#finder .error'), statusText = $('#finder-status');
const googleSection = $('#google'); // Missing when the site has no key for Google Books.
const typeButtons = document.querySelectorAll('[data-find]');

let type = 'film', lastQuery = '', typingTimer;
// Raised for each new search, and when the search is closed. An answer to an older one is then ignored.
let currentRequest = 0;

function chooseType(newType) {
  type = newType;
  for (const button of typeButtons) button.setAttribute('aria-pressed', String(button.dataset.find === type));
  const hint = t(type === 'book' ? 'find.placeholderBook' : 'find.placeholder');
  form.elements.q.placeholder = hint;
  form.elements.q.setAttribute('aria-label', hint);
}

function stopSearching() {
  currentRequest++;
  clearTimeout(typingTimer);
  showProgress('own', null);
}

function clearMatches() {
  stopSearching();
  lastQuery = '';
  $('#hits').replaceChildren();
  $('#google-hits')?.replaceChildren();
  if (googleSection) googleSection.hidden = true;
  statusText.textContent = errorText.textContent = '';
}

function matchEl(match) {
  // Only what differs from the title is shown below it.
  const otherTitles = [...new Set([match.original, match.titleSv])].filter(title => title && title !== match.title);
  const details = [match.released ?? match.edition, match.creator].filter(value => value != null && value !== '');
  return el('li', { class: match.type },
    el('button', { type: 'button', class: 'hit', onclick: () => chooseMatch(match) },
      matchPoster(match),
      el('span', { class: 'text' },
        el('strong', {}, match.title),
        ...otherTitles.map(title => el('span', {}, title)),
        details.length ? el('span', { class: 'meta' }, ...details.map(value => el('span', {}, String(value)))) : null,
        findSameWork(state.items, match).length ? el('span', { class: 'flag' }, t('find.exists')) : null)),
    match.google && match.url
      ? el('a', { class: 'btn quiet', href: match.url, target: '_blank', rel: 'noopener', 'aria-label': t('item.linkTo', { title: match.title, site: 'Google Books' }) }, 'Google Books')
      : null);
}

function showGoogleMatches(matches) {
  if (!googleSection) return;
  googleSection.hidden = !matches.length;
  if (matches.length && !$('.google-head img')) $('.google-head').append(el('img', { src: GOOGLE_LOGO, alt: 'Powered by Google' }));
  $('#google-hits').replaceChildren(...matches.map(matchEl));
}

async function searchWorks() {
  const query = form.elements.q.value.trim();
  // The same search need not be made twice when pressing Enter after it has started by itself.
  if (query && query === lastQuery) return;
  if (!query) return clearMatches();
  clearTimeout(typingTimer);
  const request = ++currentRequest;
  lastQuery = query;
  // The previous matches stay until the new ones arrive, so that the list does not flicker while typing.
  errorText.textContent = '';
  showProgress('own', t('find.searching'));
  statusText.textContent = t('find.searching');
  try {
    const { hits, google = [], failed } = await api('POST', '/api/search', { type, q: query });
    if (request !== currentRequest) return;
    $('#hits').replaceChildren(...hits.map(matchEl));
    showGoogleMatches(google);
    const count = hits.length + google.length;
    statusText.textContent = count ? t('find.count', { n: count }) : t('find.none');
    errorText.textContent = failed.map(source => t(`find.failed.${source}`)).join(' ');
  } catch (error) {
    if (request !== currentRequest) return;
    clearMatches();
    errorText.textContent = explain(error);
  } finally {
    if (request === currentRequest) showProgress('own', null);
  }
}

// If the details cannot be fetched, the form opens anyway, with what the match already has.
async function chooseMatch(match) {
  const request = ++currentRequest, swedish = !document.body.classList.contains('no-swedish');
  showProgress('own', t('find.details'));
  let details = { fields: {}, links: null, partial: true };
  try { details = await api('POST', '/api/search/details', { hit: match, swedish }); } catch { /* shown in the form */ }
  // The search may have been closed or repeated, or another match chosen, in the meantime.
  if (request !== currentRequest) return;
  showProgress('own', null);
  const known = Object.fromEntries(Object.entries(details.fields).filter(([, value]) => value != null));
  const work = { ...match, ...known, links: details.links };
  if (!swedish) work.titleSv = null;
  $('#finder').close();
  openEditor(null, { match: work });
  if (details.partial) $('#editor .error').textContent = t('find.partial');
}

$('#open-new').onclick = () => {
  clearMatches();
  form.reset();
  chooseType(state.type || type);
  $('#finder').showModal();
};
$('#finder').addEventListener('close', stopSearching);
for (const button of typeButtons) button.onclick = () => {
  if (button.dataset.find === type) return;
  chooseType(button.dataset.find);
  clearMatches();
  searchWorks();
};
form.onsubmit = event => { event.preventDefault(); searchWorks(); };
// Searches by itself when the typing stops. A single letter requires Enter or Search.
form.elements.q.oninput = event => {
  clearTimeout(typingTimer);
  const query = event.target.value.trim();
  if (!query) clearMatches();
  else if (query.length > 1) typingTimer = setTimeout(searchWorks, 500);
};
// What has already been typed is carried over to the form.
$('#fill-in').onclick = () => {
  const title = form.elements.q.value.trim();
  $('#finder').close();
  openEditor(null, { start: { type, title } });
};
