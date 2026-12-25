// Only included in the page when Matomo is set up. Nothing is loaded from Matomo until the visitor has accepted.
const $ = s => document.querySelector(s);
// Change the value when the statistics are extended, so that those who accepted less are asked again.
const KEY = 'consent', GRANTED = 'granted-2', { content: url, dataset: { site } } = $('meta[name=matomo]');
const title = document.title; // The year is added later. The statistics get the same name no matter what happens first.
let choice = null, loaded = false;
const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

function start() {
  if (loaded) return;
  loaded = true;
  const q = window._paq = window._paq || [];
  q.push(['setDocumentTitle', title], ['trackPageView'], ['enableLinkTracking'], ['setTrackerUrl', url + 'matomo.php'], ['setSiteId', site]);
  const s = document.createElement('script');
  s.async = true;
  s.src = url + 'matomo.js';
  document.head.append(s);
}

function clearCookies() {
  for (const c of document.cookie.split('; ')) {
    const name = c.split('=')[0];
    if (name.startsWith('_pk_')) document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax`;
  }
}

function apply(value) {
  choice = value;
  $('#consent').hidden = choice !== null;
  $('#allow-statistics').checked = choice === GRANTED;
  if (choice === GRANTED) return start();
  clearCookies();
  // A script that is already running can only be fully stopped by reloading the page.
  if (loaded) location.reload();
}

function choose(value) {
  try { localStorage.setItem(KEY, value); } catch { /* then only applies until the page is closed */ }
  apply(value);
}

$('#consent-deny').onclick = () => choose('denied');
$('#consent-allow').onclick = () => choose(GRANTED);
$('#allow-statistics').onchange = e => choose(e.target.checked ? GRANTED : 'denied');
$('#open-consent').onclick = () => {
  $('#look').hidePopover();
  $('#consent').hidden = false;
  $('#consent details').open = true;
  $('#consent-h').focus();
};
// Choices of year, category and order, and searches. What is done before accepting is never sent.
addEventListener('track', e => {
  if (choice === GRANTED && loaded) window._paq.push(['trackEvent', 'List', ...e.detail.filter(v => v !== undefined)]);
});
// The choice also applies at once in other open tabs.
addEventListener('storage', e => { if (e.key === KEY || e.key === null) apply(valid(read())); });

function valid(v) { return v === GRANTED || v === 'denied' ? v : null; }
apply(valid(read()));
