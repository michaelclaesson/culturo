// Chooses another image for an entry, or the film, series or game it belongs to.
import { api } from '../api.js';
import { $, el } from '../dom.js';
import { showMessage } from '../feedback.js';
import { explain, t } from '../i18n.js';
import { chosenMatch } from '../works.js';
import { entryWithId, reloadEntries, watchLookups } from './entries.js';

const dialog = $('#posters'), errorText = $('#posters .error'), alsoDetails = $('#with-details');
const BUTTON_TEXTS = { game: 'images.pickGame', film: 'images.pickFilm', series: 'images.pickSeries' };

let entry = null, onImageChosen = null;

export const imageButtonText = ({ type }) => t(BUTTON_TEXTS[type] ?? 'editor.changeImage');

// The function gets the entry with its new image, and whether it was tied to another work.
export function openImagePicker(newEntry, onChosen) {
  entry = newEntry;
  onImageChosen = onChosen;
  $('#poster-search').elements.q.value = entry.title;
  $('#poster-url').reset();
  $('#posters-h').textContent = imageButtonText(entry);
  // Books are not tied to a work, so only the image is changed there.
  alsoDetails.hidden = entry.type === 'book';
  alsoDetails.querySelector('input').checked = true;
  alsoDetails.querySelector('span').textContent = t(entry.type === 'game' ? 'images.detailsGame' : 'images.details');
  dialog.showModal();
  searchImages();
}

function imageButton({ ref, work, thumb, label }) {
  const choose = () => {
    const workFits = chosenMatch({ type: entry.type, ref: work });
    chooseImage(ref, workFits && alsoDetails.querySelector('input').checked ? work : null);
  };
  return el('button', { type: 'button', title: label, onclick: choose }, el('img', { src: thumb, alt: '', loading: 'lazy' }), el('span', {}, label));
}

async function searchImages() {
  const box = $('#candidates');
  errorText.textContent = '';
  box.replaceChildren(el('p', {}, t('images.searching')));
  try {
    const { results } = await api('POST', '/api/posters/search', { id: entry.id, q: $('#poster-search').elements.q.value });
    box.replaceChildren(...(results.length ? results.map(imageButton) : [el('p', {}, t('images.noResults'))]));
  } catch (error) {
    box.replaceChildren();
    errorText.textContent = explain(error);
  }
}

function doneText(ref, work) {
  if (ref === null) return t('images.removed');
  if (ref === 'auto' && !entry.poster) return t('images.notFound');
  return t(work ? 'images.linked' : 'images.changed');
}

// The image is an address such as "tmdb:/abc.jpg" or "url:https://…", "auto" to look it up again, or null for none.
async function chooseImage(ref, work = null) {
  errorText.textContent = '';
  try {
    await api('PUT', '/api/posters', { id: entry.id, ref, work });
    await reloadEntries();
    entry = entryWithId(entry.id);
    onImageChosen(entry, !!work);
    watchLookups();
    dialog.close();
    showMessage(doneText(ref, work));
  } catch (error) { errorText.textContent = explain(error); }
}

$('#poster-search').onsubmit = event => { event.preventDefault(); searchImages(); };
$('#poster-url').onsubmit = event => { event.preventDefault(); chooseImage('url:' + event.target.elements.url.value.trim()); };
$('#poster-none').onclick = () => chooseImage(null);
$('#poster-auto').onclick = () => chooseImage('auto');
