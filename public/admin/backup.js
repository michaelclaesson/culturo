// The dialog for downloading and restoring a backup.
import { api } from '../api.js';
import { $ } from '../dom.js';
import { explain, t } from '../i18n.js';
import { loadPage } from '../page.js';
import { Problem } from '../translate.js';
import { acceptFiles } from './file-drop.js';

const errorText = $('#backup .error'), previewText = $('#restore-preview'), restoreButton = $('#do-restore');

// What has been read from the file. The images are sent one at a time, so that many images fit despite the limit on how much can be sent.
let backup = null, images = [];

function reset() {
  backup = null;
  images = [];
  $('#restore-file').value = '';
  previewText.textContent = errorText.textContent = '';
  restoreButton.hidden = true;
}

function takeImagesFrom(data) {
  const found = [];
  for (const [key, poster] of Object.entries(data?.posters ?? {})) if (poster?.image) {
    found.push({ key, ref: poster.ref, data: poster.image });
    delete poster.image;
  }
  return found;
}

async function preview([file]) {
  reset();
  try {
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw new Problem('error.backupRead'); }
    const foundImages = takeImagesFrom(data);
    const counts = await api('POST', '/api/restore', { copy: data, dry: true });
    backup = data;
    images = foundImages;
    previewText.textContent = t('backup.preview', counts);
    restoreButton.hidden = false;
  } catch (error) { errorText.textContent = explain(error); }
}

// Returns how many images could not be restored.
async function restoreImages() {
  let failed = 0;
  for (const [index, image] of images.entries()) {
    previewText.textContent = t('backup.addingImages', { left: images.length - index });
    await api('POST', '/api/restore/image', image).catch(() => { failed++; });
  }
  return failed;
}

$('#open-backup').onclick = () => { reset(); $('#backup').showModal(); };
$('#backup-images').onchange = event => { $('#get-backup').href = event.target.checked ? '/api/backup?images' : '/api/backup'; };
acceptFiles($('#restore-drop'), $('#restore-file'), preview);
restoreButton.onclick = async () => {
  restoreButton.disabled = true;
  try {
    await api('POST', '/api/restore', { copy: backup });
    const failed = await restoreImages();
    // Name, theme and icons are filled in by the server.
    if (!failed) return location.reload();
    reset();
    previewText.textContent = t('backup.done');
    errorText.textContent = t('backup.imagesFailed', { count: failed });
    await loadPage();
  } catch (error) { errorText.textContent = explain(error); }
  restoreButton.disabled = false;
};
