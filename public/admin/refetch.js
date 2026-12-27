// The dialog for getting details again for a year and a type.
import { api } from '../api.js';
import { $, el } from '../dom.js';
import { showMessage, showProgress, showingErrors } from '../feedback.js';
import { explain, t } from '../i18n.js';
import { ALL_YEARS, NO_YEAR, isInYear, yearsIn } from '../selection.js';
import { state } from '../state.js';
import { TYPES } from '../works.js';
import { reloadEntries, watchLookups } from './entries.js';

const form = $('#refetch-form'), { year: yearMenu, type: typeMenu } = form.elements;
let isFetching = false;

const keptEntries = () => state.items.filter(entry => !entry.deleted);
const chosenEntries = () => keptEntries().filter(entry => isInYear(entry, yearMenu.value) && (!typeMenu.value || entry.type === typeMenu.value));

function showCount() {
  const count = chosenEntries().length;
  $('#refetch-count').textContent = t('list.count', { n: count });
  form.querySelector('.solid').disabled = !count || isFetching;
}

function open() {
  const { dated, hasUndated } = yearsIn(keptEntries());
  yearMenu.replaceChildren(el('option', { value: ALL_YEARS }, t('years.all')),
    ...dated.map(year => el('option', { value: year }, year)),
    ...(hasUndated ? [el('option', { value: NO_YEAR }, t('years.none'))] : []));
  yearMenu.value = [...yearMenu.options].some(option => option.value === state.year) ? state.year : ALL_YEARS;
  typeMenu.value = state.type;
  showCount();
  $('#refetch').showModal();
}

// If a key is missing or a source does not answer, the other types can still be fetched. The last problem is returned.
async function fetchDetails(entries) {
  let left = entries.length, found = 0, problem = null;
  for (const type of TYPES) {
    // Open Library answers about one book per second, so each round is smaller there.
    const ids = entries.filter(entry => entry.type === type).map(entry => entry.id), roundSize = type === 'book' ? 5 : 20;
    try {
      for (let start = 0; start < ids.length; start += roundSize) {
        showProgress('own', t('refetch.pending', { left: left - start }));
        found += (await api('POST', '/api/details', { ids: ids.slice(start, start + roundSize) })).found;
      }
    } catch (error) { problem = error; }
    left -= ids.length;
  }
  return { found, problem };
}

$('#open-refetch').onclick = open;
form.oninput = showCount;
form.onsubmit = showingErrors(async event => {
  event.preventDefault();
  const entries = chosenEntries();
  isFetching = true;
  $('#refetch').close();
  try {
    const { found, problem } = await fetchDetails(entries);
    showMessage([t('refetch.done', { found, n: entries.length }), problem && explain(problem)].filter(Boolean).join('. '));
  } finally {
    isFetching = false;
    showProgress('own', null);
    await reloadEntries();
    watchLookups();
  }
});
