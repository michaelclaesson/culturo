// The messages in the corner of the page.
import { $ } from './dom.js';
import { explain } from './i18n.js';

let hideTimer;
export function showMessage(text, undo) {
  const box = $('#toast'), undoButton = box.querySelector('button');
  box.querySelector('span').textContent = text;
  undoButton.hidden = !undo;
  undoButton.onclick = () => { box.hidden = true; undo(); };
  box.hidden = false;
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { box.hidden = true; }, undo ? 8000 : 4000);
}

// Wraps something the user does, so that an error is shown instead of lost.
export const showingErrors = action => async (...values) => {
  try { return await action(...values); } catch (error) { showMessage(explain(error)); }
};

// Ongoing work stays in the corner until it is done. What the user started ("own") is shown before what happens in the background ("background").
const ongoing = {};
export function showProgress(job, text) {
  ongoing[job] = text;
  const shown = ongoing.own ?? ongoing.background;
  if (shown) {
    $('#progress span').textContent = shown;
    // An open dialog is at the top of the page. The box must be moved to the same layer to be visible.
    if ($('dialog[open]')) { $('.toasts').hidePopover(); $('.toasts').showPopover(); }
  }
  $('#progress').hidden = !shown;
}
