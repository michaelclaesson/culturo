// A row of the list on /edit, where the entry can be selected, rated and edited.
import { el } from '../dom.js';
import { showMessage, showingErrors } from '../feedback.js';
import { formatNumber, titleOf } from '../format.js';
import { t } from '../i18n.js';
import { dateEl, posterEl, rowClasses, textEl } from '../list.js';
import { state } from '../state.js';
import { drawBulkActions } from './bulk.js';
import { openEditor } from './editor.js';
import { entryWithId, updateEntries } from './entries.js';
import { ratingPicker } from './rating-picker.js';

function ratingCell(entry) {
  const cell = el('div', { class: 'rate' }), title = titleOf(entry);
  const draw = () => cell.replaceChildren(ratingPicker(t('rating.for', { title }), (entryWithId(entry.id) ?? entry).rating, saveRating));
  // The row stays where it is until the list is redrawn, so that it does not jump away from under the pointer.
  const setRating = rating => updateEntries([entry.id], { set: { rating } }, { redraw: false });
  const saveRating = showingErrors(async (rating, before) => {
    try { await setRating(rating); } catch (error) { draw(); throw error; }
    showMessage(rating ? t('rating.saved', { title, rating: formatNumber(rating) }) : t('rating.removed', { title }),
      showingErrors(async () => { await setRating(before); draw(); }));
  });
  draw();
  return cell;
}

export function adminRow(entry) {
  const title = titleOf(entry);
  const notes = [entry.unsure && t('item.unsure'), entry.hidden && t('item.hidden')].filter(Boolean);
  const classes = [...rowClasses(entry), ...(entry.deleted ? ['gone'] : []), ...(entry.hidden ? ['concealed'] : [])];
  const select = event => {
    if (event.target.checked) state.selected.add(entry.id); else state.selected.delete(entry.id);
    drawBulkActions();
  };
  return el('li', { class: classes.join(' ') },
    el('input', { type: 'checkbox', checked: state.selected.has(entry.id), 'aria-label': t('list.select', { title }), onchange: select }),
    posterEl(entry),
    textEl(entry, notes),
    ratingCell(entry),
    dateEl(entry),
    el('button', { type: 'button', class: 'btn', 'aria-label': t('action.editItem', { title }), onclick: () => openEditor(entryWithId(entry.id)) }, t('action.edit')));
}
