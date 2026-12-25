// Följer bara med på sidan när Matomo är inställt. Inget laddas från Matomo förrän besökaren har godkänt.
const $ = s => document.querySelector(s);
// Byt värde när statistiken utökas, så att de som godkände en mindre omfattning får frågan igen.
const KEY = 'consent', GRANTED = 'granted-2', { content: url, dataset: { site } } = $('meta[name=matomo]');
const title = document.title; // Året läggs till senare. Statistiken får samma namn oavsett vad som hinner först.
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
  // Ett skript som redan körs går bara att stoppa helt genom att ladda om sidan.
  if (loaded) location.reload();
}

function choose(value) {
  try { localStorage.setItem(KEY, value); } catch { /* gäller då bara tills sidan stängs */ }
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
// Val av år, kategori och ordning samt sökningar. Det som görs före ett godkännande skickas aldrig.
addEventListener('track', e => {
  if (choice === GRANTED && loaded) window._paq.push(['trackEvent', 'List', ...e.detail.filter(v => v !== undefined)]);
});
// Valet gäller direkt även i andra öppna flikar.
addEventListener('storage', e => { if (e.key === KEY || e.key === null) apply(valid(read())); });

function valid(v) { return v === GRANTED || v === 'denied' ? v : null; }
apply(valid(read()));
