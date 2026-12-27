// Everything for managing the site. page.js loads this on /edit when logged in. Visitors never do.
// Modules here may import from the public ones, but never the other way around.
import { api } from '../api.js';
import { $, openBelow } from '../dom.js';
import { showingErrors } from '../feedback.js';
import { choose, chooseOrder } from '../page.js';
import { ALL_YEARS } from '../selection.js';
import { sortValue } from '../sort-menu.js';
import { drawBulkActions } from './bulk.js';
import './backup.js';
import './finder.js';
import './importer.js';
import './refetch.js';
import './settings.js';

export { adminRow } from './row.js';
export { watchLookups } from './entries.js';

export function drawAdminControls(shownEntries) {
  $('#sort').value = sortValue();
  drawBulkActions(shownEntries);
}

for (const id of ['#admin-tools', '#logout', '#status-filter', '#edit-sort']) $(id).hidden = false;
openBelow($('#tools'), $('#open-tools'));
for (const button of document.querySelectorAll('#tools button')) button.addEventListener('click', () => $('#tools').hidePopover());

$('#sort').onchange = event => chooseOrder(event.target.value);
$('#status').onchange = event => {
  const status = event.target.value;
  // What is missing is easiest to find in all years at once.
  choose({ status, ...(['undated', 'noImage'].includes(status) && { year: ALL_YEARS }) });
};

const logOut = url => showingErrors(async () => {
  await api('POST', url, {});
  location.href = '/';
});
$('#logout').onclick = logOut('/api/logout');
$('#logout-all').onclick = logOut('/api/logout-all');
