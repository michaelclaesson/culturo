// Logging in from the public page, or on /edit.
import { api, showLogin } from './api.js';
import { $, el } from './dom.js';
import { explain, t } from './i18n.js';
import { applyLook } from './look.js';
import { editing, state } from './state.js';

// The login opens on the current page. Someone already logged in goes straight to editing.
$('#to-edit').onclick = event => {
  if (state.signedIn !== false || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  $('#look').hidePopover(); // Focus then returns to the cog when the login is closed.
  showLogin();
};

export function startLogin(reload) {
  $('#login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.target, error = form.querySelector('.error');
    error.textContent = '';
    try {
      await api('POST', '/api/login', { password: form.password.value });
      form.reset();
      if (!editing) return location.assign('/edit' + location.search);
      // The page for someone not logged in lacks the tools for editing, so it is reloaded.
      if (!state.admin) return location.reload();
      $('#login').close();
      await reload();
    } catch (problem) { error.textContent = explain(problem); }
  });
}

// The server has answered with 403.
export function showForbidden() {
  applyLook();
  $('#heading').textContent = '403';
  $('.controls').hidden = true;
  $('#empty').hidden = false;
  $('#empty').replaceChildren(el('p', {}, t('login.needed')), el('div', { class: 'inline' },
    el('button', { type: 'button', class: 'btn solid', onclick: showLogin }, t('login.submit')),
    el('a', { class: 'btn', href: '/' }, t('login.back'))));
}
