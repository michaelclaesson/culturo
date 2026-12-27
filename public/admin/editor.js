// The form for adding or editing an entry. The image is chosen in image-picker.js.
import { api } from '../api.js';
import { $, el } from '../dom.js';
import { showMessage, showingErrors } from '../feedback.js';
import { detailOf, formatNumber } from '../format.js';
import { explain, lang, t } from '../i18n.js';
import { posterEl, sourceLinks } from '../list.js';
import { choose } from '../page.js';
import { yearOf } from '../selection.js';
import { state } from '../state.js';
import { chosenMatch, findSameWork } from '../works.js';
import { deleteEntries, updateEntries, watchLookups } from './entries.js';
import { changedFields, formatPlayTime, parsePlayTime } from './entry-form.js';
import { imageButtonText, openImagePicker } from './image-picker.js';
import { ratingPicker } from './rating-picker.js';

const dialog = $('#editor'), form = $('#editor-form'), fields = form.elements, errorText = $('#editor .error');

// The entry being edited, or null when adding. When adding, there may be a match from the search.
let editedEntry = null, match = null;

export const matchPoster = work => work.thumb
  ? el('img', { class: 'poster', src: work.thumb, alt: '', loading: 'lazy', width: 72, height: 108 })
  : el('span', { class: 'poster blank', 'aria-hidden': 'true' }, [...work.title][0].toLocaleUpperCase(lang));

// Without an entry, a new one is added, from a match or from what has been typed ("start").
export function openEditor(entry, { match: newMatch = null, start = {} } = {}) {
  editedEntry = entry;
  match = newMatch;
  fillInForm(entry ?? match ?? start);
  $('#editor-h').textContent = entry ? t('action.edit') : t('admin.add');
  $('#comment-help').textContent = t(state.settings.showComments ? 'editor.commentShown' : 'editor.commentPrivate');
  $('#editor-delete').hidden = !entry || entry.deleted;
  $('#editor-reset').hidden = !entry?.edited || entry.source === 'manual';
  $('#poster-edit').hidden = !entry;
  if (entry) showImage();
  $('#chosen').hidden = !match;
  if (match) showMatch();
  showFieldsForType();
  showDuplicates();
  errorText.textContent = '';
  dialog.showModal();
  dialog.scrollTop = 0;
  // The rest is filled in, so start where the user has to answer.
  if (match) fields.day.focus({ preventScroll: true });
}

function fillInForm(source) {
  for (const name of ['title', 'titleSv', 'creator', 'released', 'url', 'platform']) fields[name].value = source[name] ?? '';
  fields.type.value = source.type ?? 'film';
  fields.playTime.value = formatPlayTime(source.minutes);
  fields.linked.checked = true;
  // The rest is the user's own, and never comes from a match.
  fields.comment.value = editedEntry?.comment ?? '';
  fields.detail.value = editedEntry ? detailOf(editedEntry) ?? '' : '';
  fields.visible.checked = !editedEntry?.hidden;
  fields.rating.value = editedEntry?.rating ?? '';
  $('#editor-rating').replaceChildren(ratingPicker(t('rating.label'), editedEntry?.rating, rating => { fields.rating.value = rating ?? ''; }));
  showDate(editedEntry ? editedEntry.date : today());
}

function showImage() {
  $('#editor-poster').replaceChildren(posterEl(editedEntry));
  $('#open-posters').textContent = imageButtonText(editedEntry);
}

function showMatch() {
  $('#chosen-poster').replaceChildren(matchPoster(match));
  $('#chosen-text').replaceChildren(el('strong', {}, match.title), el('span', { class: 'out' }, ...sourceLinks(match, match.title)));
}

function showFieldsForType() {
  const isGame = fields.type.value === 'game';
  $('#game-fields').hidden = !isGame;
  // A hidden field with invalid content must not prevent saving.
  fields.platform.disabled = fields.playTime.disabled = !isGame;
  // The match decides image and links. It can be removed if the wrong one was chosen.
  $('#linked').hidden = !refForType((editedEntry ?? match)?.ref);
  $('#linked span').textContent = t(isGame ? 'editor.linkedGame' : 'editor.linked');
}
const refForType = ref => chosenMatch({ type: fields.type.value, ref });

function showDuplicates() {
  const box = $('#duplicate');
  const found = editedEntry ? [] : findSameWork(state.items, {
    type: fields.type.value, title: fields.title.value, titleSv: fields.titleSv.value, original: match?.original, creator: fields.creator.value,
    released: numberOrNull(fields.released.value), ref: fields.linked.checked ? refForType(match?.ref) : null,
  });
  const describe = entry => [entry.date ?? t('item.noDate'), detailOf(entry), entry.rating != null && t('rating.of', { rating: formatNumber(entry.rating) })].filter(Boolean).join(', ');
  const latest = found.sort((a, b) => (b.date ?? '') < (a.date ?? '') ? -1 : 1).slice(0, 3);
  const text = found.length ? t('find.duplicate', { when: latest.map(describe).join('; ') }) : '';
  // Set only when it differs, so that screen readers do not repeat it for each letter.
  if (box.textContent !== text) box.textContent = text;
  box.hidden = !text;
}

// --- The date ---
// The browser's date picker only handles full dates. If only the year is known, it is written in a field of its own.
const today = () => new Date().toLocaleDateString('sv-SE'); // Written as YYYY-MM-DD.

function showDateField(onlyYear) {
  fields.onlyYear.checked = onlyYear;
  fields.day.hidden = fields.day.disabled = onlyYear;
  fields.year.hidden = fields.year.disabled = !onlyYear;
}
function showDate(date) {
  const onlyYear = date?.length === 4;
  fields.day.value = date && !onlyYear ? date : '';
  fields.year.value = date?.slice(0, 4) ?? '';
  showDateField(onlyYear);
}
function writtenDate() {
  // After switching to a full date without choosing one, the year is kept.
  return (fields.onlyYear.checked ? fields.year.value : fields.day.value || fields.year.value) || null;
}
fields.onlyYear.onchange = () => {
  const onlyYear = fields.onlyYear.checked;
  if (onlyYear && fields.day.value) fields.year.value = fields.day.value.slice(0, 4);
  if (!onlyYear && !fields.day.value.startsWith(fields.year.value)) fields.day.value = '';
  showDateField(onlyYear);
};
fields.day.onchange = () => { fields.year.value = fields.day.value.slice(0, 4); };
$('#editor-undate').onclick = () => {
  fields.day.value = fields.year.value = '';
  (fields.onlyYear.checked ? fields.year : fields.day).focus();
};

// --- Saving ---
const textOrNull = value => value.trim() || null;
const numberOrNull = value => value ? Number(value) : null;

function writtenValues() {
  const type = fields.type.value, isGame = type === 'game';
  return {
    type, title: fields.title.value.trim(), titleSv: textOrNull(fields.titleSv.value), date: writtenDate(), creator: textOrNull(fields.creator.value),
    released: numberOrNull(fields.released.value), detail: textOrNull(fields.detail.value), url: textOrNull(fields.url.value),
    comment: textOrNull(fields.comment.value), rating: numberOrNull(fields.rating.value),
    platform: isGame ? textOrNull(fields.platform.value) : null, minutes: isGame ? parsePlayTime(fields.playTime.value) : null,
  };
}

async function saveChanges() {
  const values = writtenValues(), isVisible = fields.visible.checked;
  if (editedEntry.ref && !fields.linked.checked) values.ref = null;
  const set = changedFields({ ...editedEntry, detail: detailOf(editedEntry) }, values);
  const change = {
    ...(Object.keys(set).length && { set }),
    ...(isVisible === !!editedEntry.hidden && { action: isVisible ? 'show' : 'hide' }),
  };
  if (Object.keys(change).length) await updateEntries([editedEntry.id], change);
}

async function addEntry() {
  const { platform, minutes, ...values } = writtenValues();
  const isBook = values.type === 'book', ref = fields.linked.checked ? refForType(match?.ref) : null;
  const added = await api('POST', '/api/items', {
    ...values,
    ...(values.type === 'game' && { platform, minutes }),
    ...(isBook && match && { isbn: match.isbn }),
    ...(isBook && match?.cover && { poster: `ol:${match.cover}` }),
    ...(ref && { ref }),
    hidden: !fields.visible.checked,
  });
  state.items.push(added);
  watchLookups();
  // Show the new entry, whatever was chosen before.
  $('#status').value = $('#search').value = '';
  choose({ year: yearOf(added), type: '', status: '', search: '' });
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  try {
    await (editedEntry ? saveChanges() : addEntry());
    dialog.close();
    showMessage(t('action.saved'));
  } catch (error) { errorText.textContent = explain(error); }
});
$('#editor-delete').onclick = showingErrors(async () => {
  await deleteEntries([editedEntry.id]);
  dialog.close();
});
$('#editor-reset').onclick = showingErrors(async () => {
  await updateEntries([editedEntry.id], { action: 'reset' });
  dialog.close();
  showMessage(t('editor.resetDone'));
});

fields.type.addEventListener('input', showFieldsForType);
for (const name of ['title', 'titleSv', 'type', 'creator', 'released', 'linked']) fields[name].addEventListener('input', showDuplicates);
// The matches stay, so that another can be chosen without searching again.
$('#find-again').onclick = () => { dialog.close(); $('#finder').showModal(); };

// Shows the new image and details, but keeps what has already been typed.
function useNewImage(updatedEntry, isLinked) {
  for (const name of ['released', 'creator', 'url']) {
    const isUntouched = fields[name].value === String(editedEntry[name] ?? '');
    if (isUntouched) fields[name].value = updatedEntry[name] ?? '';
  }
  editedEntry = updatedEntry;
  if (isLinked) fields.linked.checked = true;
  showFieldsForType();
  $('#editor-poster').replaceChildren(posterEl(editedEntry));
}
$('#open-posters').onclick = () => openImagePicker(editedEntry, useNewImage);
