// Changes entries on the server and keeps the list on the page up to date.
import { api } from '../api.js';
import { $ } from '../dom.js';
import { showMessage, showProgress, showingErrors } from '../feedback.js';
import { t } from '../i18n.js';
import { drawPage } from '../page.js';
import { state } from '../state.js';
import { prepareShareImages } from './share.js';

export const entryWithId = id => state.items.find(entry => entry.id === id);

export function replaceEntries(changedEntries) {
  const changed = new Map(changedEntries.map(entry => [entry.id, entry]));
  state.items = state.items.map(entry => changed.get(entry.id) ?? entry);
}

// The change has "set" with new values, "action" such as "hide", or both. See update in lib/store.js.
export async function updateEntries(ids, change, { redraw = true } = {}) {
  const { items } = await api('PATCH', '/api/items', { ids, ...change });
  replaceEntries(items);
  if (redraw) drawPage();
  watchLookups();
}

export async function deleteEntries(ids) {
  await updateEntries(ids, { action: 'delete' });
  showMessage(t('bulk.deleted', { n: ids.length }), showingErrors(() => updateEntries(ids, { action: 'restore' })));
}

export async function reloadEntries() {
  state.items = (await api('GET', '/api/items?edit')).items;
  drawPage();
}

function lookupText({ pending, links, details }) {
  if (pending) return t('images.pending', { left: pending });
  if (links) return t('bulk.linksPending', { left: links });
  return details ? t('refetch.pending', { left: details }) : null;
}

// Follows what the server looks up in the background, and shows the result when it is done.
let nextCheck, wasBusy = false;
export async function watchLookups() {
  clearTimeout(nextCheck);
  let status;
  try { status = await api('GET', '/api/posters'); } catch { return showProgress('background', null); }
  const isBusy = status.pending + status.links + status.details > 0, hasFinished = wasBusy && !isBusy;
  wasBusy = isBusy;
  showProgress('background', lookupText(status));
  // An error stays above the list until it is solved.
  $('#poster-status').textContent = isBusy ? '' : status.error ?? '';
  $('#poster-status').hidden = !$('#poster-status').textContent;
  if (isBusy) nextCheck = setTimeout(watchLookups, 2500);
  if (hasFinished) await reloadEntries();
  if (!isBusy) prepareShareImages();
}
