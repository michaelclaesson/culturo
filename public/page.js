// Loads the list, and draws everything on the page that depends on what has been chosen.
import { api } from './api.js';
import { $, el } from './dom.js';
import { detailOf, titleOf } from './format.js';
import { lang, t } from './i18n.js';
import { typeIcon } from './icons.js';
import { drawList, startListOver, visitorRow } from './list.js';
import { showForbidden } from './login.js';
import { applyLook } from './look.js';
import { ALL_YEARS, NO_YEAR, chooseYear, findEntries, isInBin, isInYear, isPublic, sortEntries, typesIn, yearsIn } from './selection.js';
import { readSort, usualSort, writeSort } from './sort.js';
import { markChosenOrder, sortValue } from './sort-menu.js';
import { editing, listSettings, query, siteName, state, typeOrder } from './state.js';
import { track } from './statistics.js';
import { drawSummary } from './summary-view.js';

// The module for managing the site. Only loaded on /edit, and only when logged in.
let admin = null;

const collator = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' });
const compareTitles = (a, b) => collator.compare(titleOf(a), titleOf(b));
const searchText = entry => [entry.title, entry.titleSv, entry.creator, detailOf(entry), entry.platform].map(value => value ?? '').join(' ');

// All types in the chosen year. The numbers on the buttons for the types come from here.
const entriesOfAllTypes = () => findEntries(state.items, state, { language: lang, searchText });
export function shownEntries(allTypes = entriesOfAllTypes()) {
  return sortEntries(allTypes.filter(entry => !state.type || entry.type === state.type), state, compareTitles);
}

const yearsToChoose = () => yearsIn(state.items.filter(entry => isInBin(entry, state.status)));
const typesToChoose = () => state.admin ? typeOrder() : typesIn(state.items, state.year, typeOrder());

// After a change, the chosen year or type may no longer have any entries, and selected entries may no longer be shown.
function correctChoices() {
  state.year = chooseYear(state.year, yearsToChoose(), state.settings);
  if (state.type && !typesToChoose().includes(state.type)) state.type = '';
  if (!state.selected.size) return;
  const shown = new Set(shownEntries().map(entry => entry.id));
  state.selected = new Set([...state.selected].filter(id => shown.has(id)));
}

function drawHeading() {
  const hasEntries = state.items.length > 0;
  const heading = [ALL_YEARS, NO_YEAR].includes(state.year) ? t(`years.${state.year}`) : state.year;
  $('#heading').textContent = hasEntries ? heading : String(new Date().getFullYear());
  document.title = hasEntries ? `${heading}, ${siteName}` : siteName;

  // Only what visitors can see can be shared.
  const hiddenYears = state.settings.hiddenYears ?? [];
  $('#share').hidden = !state.items.some(entry => isPublic(entry, hiddenYears) && isInYear(entry, state.year));
  const shareText = t(state.year === ALL_YEARS ? 'share.all' : 'share.year', { year: state.year });
  $('#share').setAttribute('aria-label', shareText);
  $('#share').title = shareText;
}

function yearButton(year, name) {
  const isHidden = (state.settings.hiddenYears ?? []).includes(year);
  return el('button', {
    type: 'button', 'data-key': year, 'aria-current': year === state.year ? 'true' : null,
    class: isHidden ? 'hidden-year' : null, title: isHidden ? t('years.hidden') : null,
    onclick: () => choose({ year }),
  }, name, isHidden && el('span', { class: 'sr' }, ` ${t('years.hiddenShort')}`));
}

function drawYears() {
  const row = $('#years'), scrolledTo = row.scrollLeft, { dated, hasUndated } = yearsToChoose();
  row.replaceChildren(...(state.items.length ? [
    ...dated.map(year => yearButton(year, year)),
    ...(hasUndated ? [yearButton(NO_YEAR, t('years.none'))] : []),
    yearButton(ALL_YEARS, t('years.all')),
  ] : []));
  row.scrollLeft = scrolledTo;

  // Only scroll the row of years sideways, never the page itself.
  const chosen = row.querySelector('[aria-current]');
  if (!chosen) return;
  const rowBox = row.getBoundingClientRect(), chosenBox = chosen.getBoundingClientRect();
  if (chosenBox.left < rowBox.left + 16 || chosenBox.right > rowBox.right - 16) {
    row.scrollLeft += chosenBox.left - rowBox.left - rowBox.width / 2 + chosenBox.width / 2;
  }
}

function drawTypes(allTypes) {
  const button = (type, count) => el('button',
    { type: 'button', class: type, 'data-key': type || 'all', 'aria-pressed': String(state.type === type), onclick: () => choose({ type }) },
    type && typeIcon(type), el('span', {}, t(`types.${type || 'all'}`)), ' ', el('small', {}, String(count)));
  $('#types').replaceChildren(button('', allTypes.length),
    ...typesToChoose().map(type => button(type, allTypes.filter(entry => entry.type === type).length)));
}

function drawOrder() {
  const order = sortValue(), orderName = t(`sort.${order.replace(' ', '.')}`);
  for (const text of document.querySelectorAll('.sort-now')) text.textContent = orderName;
  $('#open-sort').setAttribute('aria-label', t('sort.current', { order: orderName }));
  markChosenOrder();
  // On a phone only the icon is visible, so it is marked when the order is not the usual one.
  const usual = usualSort(listSettings()), isChanged = state.sort !== usual.sort || state.asc !== usual.asc;
  for (const button of document.querySelectorAll('.sort')) button.classList.toggle('changed', isChanged);
}

function drawEmptyMessage(isEmpty) {
  $('#empty').hidden = !isEmpty;
  if (!isEmpty) return;
  const text = state.items.length ? t('list.noMatch') : state.admin ? t('list.emptyAdmin') : t('list.empty');
  $('#empty').replaceChildren(el('p', {}, text));
}

// Draws the page again after a change. A fresh list is animated.
export function drawPage(fresh = false) {
  correctChoices();
  const allTypes = entriesOfAllTypes(), entries = shownEntries(allTypes);
  document.body.classList.toggle('admin', state.admin);
  applyLook();
  // Swedish titles are only useful on a Swedish page, or when they already exist.
  document.body.classList.toggle('no-swedish', !/^sv\b/.test(lang) && !state.items.some(entry => entry.titleSv));
  // Only hides the link. The editing page can always be opened by its address.
  $('#to-edit').hidden = editing || state.settings.showAdminLink === false;
  $('.controls').hidden = !state.items.length;
  drawHeading();
  drawYears();
  drawTypes(allTypes);
  drawOrder();
  drawSummary();
  drawList(entries, admin ? admin.adminRow : visitorRow);
  $('#list').classList.toggle('fresh', fresh);
  $('#status-line').textContent = t('list.count', { n: entries.length });
  drawEmptyMessage(!entries.length);
  admin?.drawAdminControls(entries);
}

// A new selection or order is shown from the start of the list.
function drawFromTop(fresh) {
  clearTimeout(searchTimer);
  startListOver();
  drawPage(fresh);
  const content = $($('#summary').hidden ? '#list' : '#summary');
  const coveredByControls = content.getBoundingClientRect().top - $('.controls').getBoundingClientRect().bottom;
  if (coveredByControls < 0) scrollBy(0, coveredByControls);
}

function saveChoicesInAddress() {
  const choices = new URLSearchParams();
  if (state.year) choices.set('year', state.year);
  if (state.type) choices.set('type', state.type);
  writeSort(choices, state, listSettings());
  history.replaceState(null, '', `?${choices}`);
}

// Changes the year, type, order or filter.
export function choose(change) {
  // The buttons are made again, so keyboard focus is returned to the same one.
  const focused = document.activeElement, focusedRow = focused?.closest('#years, #types')?.id, focusedKey = focused?.dataset.key;
  Object.assign(state, change);
  if ('year' in change) track('year', change.year);
  if ('type' in change) track('type', change.type || 'all');
  if ('sort' in change || 'asc' in change) track('sort', sortValue());
  drawFromTop('year' in change);
  if (focusedRow && focusedKey) $(`#${focusedRow} [data-key="${focusedKey}"]`)?.focus({ preventScroll: true });
  saveChoicesInAddress();
}

export function chooseOrder(value) {
  const [sort, order] = value.split(' ');
  choose({ sort, asc: order === 'asc' });
}

let searchTimer;
export function search(text) {
  state.search = text;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(drawFromTop, 150);
}

let orderIsKnown = false;
export async function loadPage(fresh) {
  const { admin: signedIn, items, settings } = await api('GET', editing ? '/api/items?edit' : '/api/items');
  Object.assign(state, { items, settings, signedIn, admin: editing && signedIn });
  // The site's order is known first now. Later, what the visitor has chosen is kept.
  if (!orderIsKnown) Object.assign(state, readSort(query, listSettings()));
  orderIsKnown = true;
  if (editing && !signedIn) return showForbidden();
  if (state.admin) admin ??= await import('./admin/admin.js');
  drawPage(fresh);
  admin?.watchLookups();
}
