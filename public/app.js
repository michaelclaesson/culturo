// Starts the page, both for visitors and for /edit.
import { $, el } from './dom.js';
import { showMessage } from './feedback.js';
import { explain, t } from './i18n.js';
import { narrowScreen } from './list.js';
import { startLogin } from './login.js';
import { startLookMenu } from './look.js';
import { chooseOrder, drawPage, loadPage, search, shownEntries } from './page.js';
import { startSortMenu } from './sort-menu.js';
import { editing, siteName, state } from './state.js';
import { trackSearch } from './statistics.js';

function redrawList() {
  if (state.items.length) drawPage();
}

// Phones have a menu for sharing. Elsewhere the link is copied.
async function shareYear() {
  const url = `${location.origin}/?year=${state.year}`;
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try {
      return await navigator.share({ title: `${$('#heading').textContent}, ${siteName}`, url });
    } catch (error) { if (error.name === 'AbortError') return; }
  }
  // Browsers only allow copying over https or on localhost.
  try {
    await navigator.clipboard.writeText(url);
    showMessage(t('share.copied'));
  } catch { showMessage(url); }
}

startLookMenu(redrawList);
startLogin(loadPage);
$('#open-sort').hidden = editing;
startSortMenu(chooseOrder);
narrowScreen.addEventListener('change', redrawList);
$('#share').onclick = shareYear;
$('#search').oninput = event => {
  search(event.target.value);
  trackSearch(() => shownEntries().length);
};
$('#open-about').onclick = () => $('#about').showModal();
for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => button.closest('dialog').close();

loadPage(true).catch(error => {
  $('#empty').hidden = false;
  $('#empty').replaceChildren(el('p', {}, explain(error)), el('button', { class: 'btn', onclick: () => location.reload() }, t('action.retry')));
});
