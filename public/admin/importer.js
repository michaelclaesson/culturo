// The dialog for importing export files. They are read in read-exports.js.
import { api } from '../api.js';
import { $, el } from '../dom.js';
import { showMessage } from '../feedback.js';
import { explain, t } from '../i18n.js';
import { loadPage } from '../page.js';
import { Problem } from '../translate.js';
import { acceptFiles } from './file-drop.js';
import { readFiles } from './read-exports.js';

const SOURCE_NAMES = { letterboxd: 'Letterboxd', goodreads: 'Goodreads', trakt: 'Trakt', howlongtobeat: 'HowLongToBeat' };
const errorText = $('#importer .error'), importButton = $('#do-import');

// What has been read from the files, one for each source.
let batches = [];

function reset() {
  batches = [];
  $('#files').value = '';
  $('#preview').replaceChildren();
  errorText.textContent = '';
  importButton.hidden = true;
}

function previewEl(batch, result) {
  const uncertain = batch.items.filter(entry => entry.unsure).length, undated = batch.items.filter(entry => !entry.date).length;
  const counts = ['added', 'updated', 'unchanged'].map(name => t(`import.${name}`, { n: result[name] }));
  if (result.keptDeleted) counts.push(t('import.keptDeleted', { n: result.keptDeleted }));
  return el('section', {},
    el('h3', {}, SOURCE_NAMES[batch.source]),
    el('p', {}, counts.join(', ')),
    uncertain ? el('p', {}, t('import.unsure', { n: uncertain })) : null,
    undated ? el('p', {}, t('import.undated', { n: undated })) : null,
    result.removed ? el('label', {},
      el('input', { type: 'checkbox', checked: batch.full, onchange: event => { batch.full = event.target.checked; } }),
      el('span', {}, t('import.remove', { n: result.removed }))) : null);
}

async function preview(files) {
  reset();
  try {
    const found = await readFiles(files);
    if (!found.length) throw new Problem('error.importNothing');
    for (const batch of found) $('#preview').append(previewEl(batch, await api('POST', '/api/import', { ...batch, dry: true, full: true })));
    batches = found;
    importButton.hidden = false;
  } catch (error) { errorText.textContent = explain(error); }
}

$('#open-import').onclick = () => { reset(); $('#importer').showModal(); };
acceptFiles($('#drop'), $('#files'), preview);
importButton.onclick = async () => {
  importButton.disabled = true;
  try {
    for (const { source, items, full } of batches) await api('POST', '/api/import', { source, items, full });
    $('#importer').close();
    await loadPage();
    showMessage(t('import.done'));
  } catch (error) { errorText.textContent = explain(error); } finally { importButton.disabled = false; }
};
