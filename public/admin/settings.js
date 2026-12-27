// The dialog for the site's settings.
import { api } from '../api.js';
import { $, el, svg } from '../dom.js';
import { showMessage } from '../feedback.js';
import { explain, languages, siteLanguage, t } from '../i18n.js';
import { typeIcon } from '../icons.js';
import { LOOK_DEFAULTS, followSiteLook, saveLanguage } from '../look.js';
import { drawPage } from '../page.js';
import { ALL_YEARS, yearOf } from '../selection.js';
import { state } from '../state.js';
import { Problem } from '../translate.js';
import { prepareShareImages } from './share.js';

const dialog = $('#settings'), form = $('#settings-form'), fields = form.elements, errorText = $('#settings .error');

// The names are the same in the form, on the server and in the saved file.
const TEXT_SETTINGS = ['siteName', 'tagline', 'palette', 'language'];
const CHECKBOX_SETTINGS = [...Object.keys(LOOK_DEFAULTS), 'showName', 'showAdminLink', 'showComments', 'showSummary'];
// These are filled in by the server, so the page is loaded again when they change.
const FILLED_IN_BY_SERVER = [...TEXT_SETTINGS, 'showName'];

// --- Tabs ---
const tabs = [...dialog.querySelectorAll('[role=tab]')], panels = [...dialog.querySelectorAll('.tab-panel')];
const panelOf = tab => document.getElementById(tab.getAttribute('aria-controls'));
const openPanel = () => panels.find(panel => !panel.hidden);

function openTab(chosen) {
  for (const tab of tabs) {
    tab.setAttribute('aria-selected', String(tab === chosen));
    tab.tabIndex = tab === chosen ? 0 : -1;
    panelOf(tab).hidden = tab !== chosen;
  }
  panelOf(chosen).scrollTop = 0;
}
for (const [index, tab] of tabs.entries()) {
  tab.onclick = () => openTab(tab);
  tab.onkeydown = event => {
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1 + tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    openTab(tabs[next % tabs.length]);
    tabs[next % tabs.length].focus();
  };
}

// --- More to scroll to ---
// Shadows and a button show that there is more, since phones hide the scrollbar.
const moreBelow = $('#more-below');

function showWhatIsLeft() {
  const panel = openPanel(), hiddenHeight = panel.scrollHeight - panel.clientHeight;
  const hasMoreBelow = hiddenHeight - panel.scrollTop > 2;
  form.classList.toggle('above', hiddenHeight > 2 && panel.scrollTop > 0);
  form.classList.toggle('below', hasMoreBelow);
  // Focus goes to what was scrolled, not to Save or Cancel, where another press would close the settings.
  if (!hasMoreBelow && document.activeElement === moreBelow) panel.focus({ preventScroll: true });
  moreBelow.hidden = !hasMoreBelow;
}
const sizeObserver = new ResizeObserver(changes => {
  const panel = openPanel(), focused = document.activeElement;
  // An error makes the panel lower, which must not hide the field being used.
  const panelChanged = changes.some(change => change.target === panel);
  if (panelChanged && focused !== panel && panel.contains(focused)) focused.scrollIntoView({ block: 'nearest' });
  showWhatIsLeft();
});
for (const panel of panels) {
  panel.addEventListener('scroll', showWhatIsLeft, { passive: true });
  // The fields are watched too, since some come and go without the panel changing size.
  for (const element of [panel, ...panel.children]) sizeObserver.observe(element);
}
moreBelow.onclick = () => {
  const panel = openPanel(), reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  panel.scrollBy({ top: panel.clientHeight * .85, behavior: reduceMotion ? 'auto' : 'smooth' });
};

// --- Logo ---
const MAX_LOGO_WIDTH = 1200, MAX_LOGO_HEIGHT = 240;
let newLogo; // undefined: unchanged, null: remove, otherwise a new PNG as a data URL

function showLogo(address) {
  $('#logo-now').hidden = !address;
  if (address) $('#logo-preview').src = address; else $('#logo-preview').removeAttribute('src');
}
const readAsDataUrl = file => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = reject;
  reader.readAsDataURL(file);
});
// Redrawn as a PNG of suitable size, whatever the file was to begin with.
async function convertLogo(file) {
  const image = new Image();
  image.src = await readAsDataUrl(file);
  try { await image.decode(); } catch { throw new Problem('error.logoRead'); }
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height) throw new Problem('error.logoNoSize');
  // Only an SVG can be made larger without becoming blurry.
  const scale = Math.min(MAX_LOGO_HEIGHT / height, MAX_LOGO_WIDTH / width, file.type === 'image/svg+xml' ? Infinity : 1);
  const canvas = el('canvas', { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) });
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}
$('#logo-file').onchange = async event => {
  const field = event.target, [file] = field.files;
  if (!file) return;
  errorText.textContent = '';
  try {
    newLogo = await convertLogo(file);
    showLogo(newLogo);
  } catch (error) {
    field.value = '';
    errorText.textContent = explain(error);
  }
};
$('#logo-remove').onclick = () => {
  newLogo = null;
  $('#logo-file').value = '';
  showLogo(null);
};

// --- Years ---
const yearBoxes = () => [...document.querySelectorAll('#year-boxes input')];

// Only years that are shown can be the first one.
function fillFirstYearMenu(chosen) {
  const menu = fields.defaultYear, shownYears = yearBoxes().filter(box => box.checked).map(box => box.value);
  menu.replaceChildren(el('option', { value: 'latest' }, t('settings.latest')),
    ...shownYears.map(year => el('option', { value: year }, year)),
    el('option', { value: ALL_YEARS }, t('years.all')));
  menu.value = [...menu.options].some(option => option.value === chosen) ? chosen : 'latest';
}
function fillYearBoxes() {
  const byYear = Map.groupBy(state.items.filter(entry => !entry.deleted && entry.date), yearOf);
  const years = [...byYear.keys()].sort().reverse();
  $('#year-boxes').replaceChildren(...years.map(year => el('label', {},
    el('input', { type: 'checkbox', value: year, checked: !state.settings.hiddenYears.includes(year) }),
    year, el('small', {}, String(byYear.get(year).length)))));
}
$('#year-boxes').onchange = () => fillFirstYearMenu(fields.defaultYear.value);
for (const button of document.querySelectorAll('[data-all]')) button.onclick = () => {
  for (const box of yearBoxes()) box.checked = !!button.dataset.all;
  fillFirstYearMenu(fields.defaultYear.value);
};

// --- Order of the types ---
// Changed one step at a time, which also works with a keyboard.
function disableMovesAtEnds() {
  const rows = [...$('#type-order').children];
  for (const [index, row] of rows.entries()) {
    row.querySelector('.up').disabled = index === 0;
    row.querySelector('.down').disabled = index === rows.length - 1;
  }
}
function typeOrderRow(type) {
  const typeName = t(`types.${type}`);
  const moveButton = (direction, arrow) => {
    const label = t(`settings.${direction}`, { type: typeName });
    return el('button', { type: 'button', class: direction, 'aria-label': label, title: label, onclick: event => move(direction, event.currentTarget) }, svg('0 0 24 24', arrow));
  };
  function move(direction, button) {
    if (direction === 'up') row.previousElementSibling.before(row); else row.nextElementSibling.after(row);
    disableMovesAtEnds();
    // A button that can no longer be used loses focus, so the other one gets it.
    (button.disabled ? row.querySelector('button:not(:disabled)') : button).focus();
    $('#type-moved').textContent = t('settings.moved', { type: typeName, n: [...row.parentElement.children].indexOf(row) + 1 });
  }
  const row = el('li', { class: type, 'data-type': type }, typeIcon(type), el('span', {}, typeName),
    moveButton('up', 'M6 15l6-6 6 6'), moveButton('down', 'M6 9l6 6 6-6'));
  return row;
}

// --- Opening and saving ---
// Compact rows can only be chosen when the titles are the same size.
function showCompactChoice() {
  $('#site-compact').hidden = fields.titleSize.checked;
}
fields.titleSize.onchange = showCompactChoice;

$('#open-settings').onclick = () => {
  const { settings } = state;
  fields.language.replaceChildren(...languages.map(({ code, name }) => el('option', { value: code, lang: code }, name)));
  for (const name of TEXT_SETTINGS) fields[name].value = settings[name] ?? '';
  // The language file may have been removed. The page is then shown in English.
  fields.language.value = siteLanguage;
  for (const name of CHECKBOX_SETTINGS) fields[name].checked = settings[name];
  showCompactChoice();
  fields.defaultOrder.value = `${settings.defaultSort} ${settings.defaultOrder}`;
  $('#type-order').replaceChildren(...settings.typeOrder.map(typeOrderRow));
  disableMovesAtEnds();
  fillYearBoxes();
  fillFirstYearMenu(settings.defaultYear);
  newLogo = undefined;
  $('#logo-file').value = '';
  showLogo(settings.logo && `/brand/${settings.logo.file}`);
  errorText.textContent = '';
  openTab(tabs[0]);
  dialog.showModal();
  openPanel().scrollTop = 0; // Only possible once it is visible.
};

function writtenSettings() {
  const [defaultSort, defaultOrder] = fields.defaultOrder.value.split(' ');
  return {
    ...Object.fromEntries(TEXT_SETTINGS.map(name => [name, fields[name].value])),
    ...Object.fromEntries(CHECKBOX_SETTINGS.map(name => [name, fields[name].checked])),
    defaultSort, defaultOrder,
    typeOrder: [...$('#type-order').children].map(row => row.dataset.type),
    defaultYear: fields.defaultYear.value,
    hiddenYears: yearBoxes().filter(box => !box.checked).map(box => box.value),
    logo: newLogo && newLogo.split(',')[1], // Only the data itself.
  };
}

form.onsubmit = async event => {
  event.preventDefault();
  const before = state.settings;
  try {
    state.settings = await api('PUT', '/api/settings', writtenSettings());
    // Show what was just saved, even if something else was chosen with the cog.
    followSiteLook();
    if (before.language !== state.settings.language) saveLanguage(null);
    if (newLogo !== undefined || FILLED_IN_BY_SERVER.some(name => before[name] !== state.settings[name])) return location.reload();
    dialog.close();
    drawPage();
    prepareShareImages();
    showMessage(t('settings.saved'));
  } catch (error) { errorText.textContent = explain(error); }
};
