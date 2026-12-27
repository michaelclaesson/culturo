// The bar at the bottom of the screen, for changing all selected entries at once.
import { api } from '../api.js';
import { $ } from '../dom.js';
import { showMessage, showProgress, showingErrors } from '../feedback.js';
import { t } from '../i18n.js';
import { drawPage, shownEntries } from '../page.js';
import { state } from '../state.js';
import { isOnTmdb } from '../works.js';
import { deleteEntries, reloadEntries, replaceEntries, updateEntries } from './entries.js';

const selectedEntries = () => state.items.filter(entry => state.selected.has(entry.id));
const idsOf = entries => entries.map(entry => entry.id);
const lacksLinks = entry => isOnTmdb(entry) && !(entry.links?.tmdb && entry.links.imdb);
const lacksSwedishTitle = entry => entry.type === 'book' && !entry.titleSv;

// Only shows the actions that would change something.
export function drawBulkActions(entries = shownEntries()) {
  const selected = selectedEntries(), count = state.selected.size, showsDeleted = state.status === 'deleted';
  const isUseful = {
    '#bulk-delete': !showsDeleted,
    '#bulk-confirm': !showsDeleted,
    '#bulk-restore': showsDeleted,
    '#bulk-hide': !showsDeleted && selected.some(entry => !entry.hidden),
    '#bulk-show': !showsDeleted && selected.some(entry => entry.hidden),
    '#bulk-swedish': !showsDeleted && selected.some(lacksSwedishTitle),
    '#bulk-links': !showsDeleted && selected.some(lacksLinks),
    '#bulk-undate': !showsDeleted && selected.some(entry => entry.date),
  };
  for (const [button, useful] of Object.entries(isUseful)) $(button).hidden = !useful;
  $('#bulk').hidden = !count;
  $('#bulk-count').textContent = t('bulk.count', { n: count });
  $('#all-row').hidden = !entries.length;
  $('#select-all').checked = count > 0 && count === entries.length;
  $('#select-all').indeterminate = count > 0 && count < entries.length;
}

function clearSelection() {
  state.selected.clear();
  drawPage();
}

$('#select-all').onchange = event => {
  state.selected = new Set(event.target.checked ? idsOf(shownEntries()) : []);
  drawPage();
};
$('#bulk-clear').onclick = clearSelection;

$('#bulk-move').onclick = showingErrors(async () => {
  const year = $('#bulk-year').value, ids = [...state.selected];
  if (!/^\d{4}$/.test(year)) return $('#bulk-year').focus();
  await updateEntries(ids, { set: { date: year } });
  showMessage(t('bulk.moved', { n: ids.length, year }));
});

// Uncertain dates are put back as uncertain, others get their old value.
async function restoreDates(entries) {
  const uncertain = entries.filter(entry => entry.unsure);
  if (uncertain.length) await updateEntries(idsOf(uncertain), { action: 'resetDate' });
  const byDate = Map.groupBy(entries.filter(entry => !entry.unsure), entry => entry.date);
  for (const [date, sameDate] of byDate) await updateEntries(idsOf(sameDate), { set: { date } });
}
$('#bulk-undate').onclick = showingErrors(async () => {
  const dated = selectedEntries().filter(entry => entry.date);
  await updateEntries(idsOf(dated), { set: { date: null } });
  clearSelection();
  showMessage(t('bulk.undated', { n: dated.length }), showingErrors(() => restoreDates(dated)));
});

// Looks up a few entries at a time, so that the progress can be shown. Returns how many were found.
async function lookUpInRounds(button, ids, roundSize, progressKey, lookUp) {
  let found = 0;
  button.disabled = true;
  try {
    for (let start = 0; start < ids.length; start += roundSize) {
      showProgress('own', t(progressKey, { left: ids.length - start }));
      found += await lookUp(ids.slice(start, start + roundSize));
    }
    return found;
  } finally {
    showProgress('own', null);
    button.disabled = false;
  }
}
$('#bulk-swedish').onclick = showingErrors(async event => {
  const ids = idsOf(selectedEntries().filter(lacksSwedishTitle));
  try {
    const found = await lookUpInRounds(event.currentTarget, ids, 5, 'bulk.libris', async someIds => {
      const { items } = await api('POST', '/api/swedish', { ids: someIds });
      replaceEntries(items);
      return items.length;
    });
    showMessage(t('bulk.librisDone', { found, n: ids.length }));
  } finally { drawPage(); }
});
$('#bulk-links').onclick = showingErrors(async event => {
  const ids = idsOf(selectedEntries().filter(lacksLinks));
  try {
    const found = await lookUpInRounds(event.currentTarget, ids, 20, 'bulk.linksPending', async someIds => (await api('POST', '/api/links', { ids: someIds })).found);
    showMessage(t('bulk.linksDone', { found, n: ids.length }));
  } finally {
    // Rewatches of the same work may also have got links.
    await reloadEntries();
  }
});

const DONE_TEXTS = { restore: 'bulk.restored', confirm: 'bulk.confirmed', hide: 'bulk.hidden', show: 'bulk.shown' };
const OPPOSITES = { hide: 'show', show: 'hide' };
for (const button of document.querySelectorAll('[data-bulk]')) button.onclick = showingErrors(async () => {
  const ids = [...state.selected], action = button.dataset.bulk, opposite = OPPOSITES[action];
  if (action === 'delete') return deleteEntries(ids);
  await updateEntries(ids, { action });
  clearSelection();
  showMessage(t(DONE_TEXTS[action], { n: ids.length }), opposite && showingErrors(() => updateEntries(ids, { action: opposite })));
});
