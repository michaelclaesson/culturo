const $ = s => document.querySelector(s);
const TYPES = [['', 'Allt'], ['film', 'Film'], ['series', 'Serier'], ['book', 'Böcker']];
const URL_TYPES = { film: 'film', serier: 'series', bocker: 'book' };
const SITE = document.title; // Servern har fyllt i sidans namn.
const editing = location.pathname === '/redigera';
const collator = new Intl.Collator('sv', { numeric: true, sensitivity: 'base' });
const grade = n => String(n).replace('.', ',');

const query = new URLSearchParams(location.search);
const state = {
  items: [], settings: { defaultYear: 'latest', hiddenYears: [] }, admin: false, selected: new Set(), status: '', search: '',
  year: query.get('ar'),
  type: URL_TYPES[query.get('typ')] ?? '',
  sort: query.get('sort') === 'datum' ? 'date' : 'rating',
  asc: query.get('ordning') === 'stigande',
};

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n && !k.includes('-')) n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids.filter(k => k != null && k !== false));
  return n;
}
function svg(viewBox, path, cls) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path');
  s.setAttribute('viewBox', viewBox);
  s.setAttribute('aria-hidden', 'true');
  if (cls) s.setAttribute('class', cls);
  p.setAttribute('d', path);
  s.append(p);
  return s;
}

async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, { method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch { throw new Error('Servern svarar inte. Kontrollera anslutningen och försök igen.'); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/api/login') showLogin();
  if (!res.ok) throw new Error(data.error ?? `Servern svarade med fel ${res.status}`);
  return data;
}

let toastTimer;
function toast(msg, undo) {
  const t = $('#toast'), b = t.querySelector('button');
  t.querySelector('span').textContent = msg;
  b.hidden = !undo;
  b.onclick = () => { t.hidden = true; undo(); };
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, undo ? 8000 : 4000);
}
const attempt = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message); } };

// --- Urval och sortering ---
const yearOf = i => i.date ? i.date.slice(0, 4) : 'utan';
// Titeln som visas först: den svenska om man föredrar det och den finns, annars originalet.
const titleOf = i => (lookOn('swedishTitles') && i.titleSv) || i.title;
const alive = i => state.status === 'deleted' ? i.deleted : !i.deleted;
const STATUS = { undated: i => !i.date, unrated: i => i.rating == null, unsure: i => i.unsure, edited: i => i.edited, hidden: i => i.hidden };

function compare(a, b) {
  const dir = state.asc ? 1 : -1;
  const by = (x, y, d) => x == null || y == null ? (x == null) - (y == null) : x < y ? -d : x > y ? d : 0;
  const order = state.sort === 'rating'
    ? by(a.rating, b.rating, dir) || by(a.date, b.date, -1)
    : by(a.date, b.date, dir) || by(a.rating, b.rating, -1);
  return order || collator.compare(titleOf(a), titleOf(b));
}

function current() {
  const words = state.search.toLocaleLowerCase('sv').split(/\s+/).filter(Boolean);
  const inYear = state.items.filter(i => alive(i) && (!STATUS[state.status] || STATUS[state.status](i))
    && (state.year === 'alla' || yearOf(i) === state.year)
    && words.every(w => `${i.title} ${i.titleSv ?? ''} ${i.creator ?? ''} ${i.detail ?? ''}`.toLocaleLowerCase('sv').includes(w)));
  return { inYear, rows: inYear.filter(i => !state.type || i.type === state.type).sort(compare) };
}

// --- Visning ---
const STAR = [0, 1, 2, 3, 4].map(i => `M${i * 20 + 10} 1l2.7 5.9 6.4.7-4.8 4.3 1.4 6.3-5.7-3.2-5.7 3.2 1.4-6.3L${i * 20 + .9} 7.6l6.4-.7z`).join('');
function starsEl(r) {
  if (r == null) return el('span', { class: 'none' }, 'Inget betyg');
  const on = svg('0 0 100 20', STAR, 'on');
  on.style.clipPath = `inset(0 ${100 - r * 20}% 0 0)`;
  return el('span', { class: 'stars', role: 'img', 'aria-label': `${grade(r)} av 5`, title: `${grade(r)} av 5` }, svg('0 0 100 20', STAR, 'off'), on);
}
function dateText(d) {
  if (!d) return 'Saknar datum';
  if (d.length === 4) return d;
  return new Date(d + 'T12:00:00').toLocaleDateString('sv-SE',
    { day: 'numeric', month: 'short', ...(state.year === 'alla' && { year: 'numeric' }) });
}
// Betyg i kvartssteg. Håll över för att se betyget, klicka för att välja. onpick får det nya och det förra värdet.
function ratingPicker(label, value, onpick) {
  let saved = value ?? null, shown = saved, pressed = false;
  const on = svg('0 0 100 20', STAR, 'on'), number = el('span', { class: 'number', 'aria-hidden': 'true' });
  const show = v => {
    shown = v;
    on.style.clipPath = `inset(0 ${100 - (v ?? 0) * 20}% 0 0)`;
    number.textContent = v == null ? '–' : grade(v);
    slider.setAttribute('aria-valuenow', String(v ?? 0));
    slider.setAttribute('aria-valuetext', v == null ? 'Inget betyg' : `${grade(v)} av 5`);
    clear.classList.toggle('gone', saved == null);
  };
  const pick = v => {
    const before = saved;
    saved = v;
    show(v);
    if (v !== before) onpick(v, before);
  };
  const at = e => {
    const box = slider.getBoundingClientRect();
    return Math.min(20, Math.max(1, Math.ceil((e.clientX - box.left) / box.width * 20))) / 4;
  };
  const slider = el('span', { class: 'stars', role: 'slider', tabindex: '0', 'aria-label': label, 'aria-valuemin': '0', 'aria-valuemax': '5',
    onpointerdown: e => { if (e.button) return; pressed = true; slider.setPointerCapture(e.pointerId); show(at(e)); },
    onpointermove: e => { if (pressed || e.pointerType === 'mouse') show(at(e)); },
    onpointerup: e => { if (pressed) { pressed = false; pick(at(e)); } },
    onpointercancel: () => { pressed = false; show(saved); },
    onpointerleave: () => { if (!pressed) show(saved); },
    // Piltangenterna provar ett betyg. Det sparas med Enter eller när man går vidare, inte för varje steg.
    onkeydown: e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const step = { ArrowRight: .25, ArrowUp: .25, ArrowLeft: -.25, ArrowDown: -.25 }[e.key];
      if (step) show(Math.min(5, Math.max(.25, (shown ?? 0) + step)));
      else if (/^[1-5]$/.test(e.key)) show(Number(e.key));
      else if (e.key === 'Home') show(.25);
      else if (e.key === 'End') show(5);
      else if (e.key === 'Delete' || e.key === 'Backspace') show(null);
      else if (e.key === 'Enter') pick(shown);
      else if (e.key === 'Escape' && shown !== saved) show(saved);
      else return;
      e.preventDefault();
    },
    onblur: () => { if (!pressed) pick(shown); },
  }, svg('0 0 100 20', STAR, 'off'), on);
  const clear = el('button', { type: 'button', class: 'clear', 'aria-label': `Ta bort: ${label}`, title: 'Ta bort betyget', onclick: () => { slider.focus({ preventScroll: true }); pick(null); } }, '×');
  show(saved);
  return el('span', { class: 'picker' }, slider, number, clear);
}

function posterEl(i) {
  if (i.poster) return el('img', { class: 'poster', src: `/posters/${i.poster}`, alt: '', loading: 'lazy', decoding: 'async', width: 72, height: 108 });
  return el('span', { class: 'poster blank', 'aria-hidden': 'true' }, [...titleOf(i)][0].toLocaleUpperCase('sv'));
}

function ratingCell(i) {
  const cell = el('div', { class: 'rate' });
  const draw = () => cell.replaceChildren(ratingPicker(`Betyg för ${titleOf(i)}`, i.rating, save));
  // Raden ligger kvar där den är tills listan ritas om, så att den inte hoppar iväg under pekaren.
  const set = async rating => {
    await patch([i.id], { set: { rating } }, false);
    Object.assign(i, state.items.find(x => x.id === i.id));
  };
  const save = attempt(async (v, before) => {
    try { await set(v); } catch (err) { draw(); throw err; }
    toast(v ? `${titleOf(i)} fick ${grade(v)}` : `Betyget för ${titleOf(i)} är borttaget`, attempt(async () => { await set(before); draw(); }));
  });
  draw();
  return cell;
}

function rowEl(i) {
  const label = state.type ? null : { film: 'Film', series: 'Serie', book: 'Bok' }[i.type];
  const meta = [i.creator, i.detail, i.released, label].filter(v => v != null && v !== '').map(v => el('span', {}, String(v)));
  // Den andra titeln står under, så att båda alltid går att se.
  const name = titleOf(i);
  if (i.titleSv && i.titleSv !== i.title) meta.unshift(name === i.title ? el('span', { class: 'swedish', lang: 'sv' }, i.titleSv) : el('span', { class: 'original' }, i.title));
  if (state.admin && i.unsure) meta.push(el('span', { class: 'flag' }, 'Osäkert datum'));
  if (state.admin && i.hidden) meta.push(el('span', { class: 'flag' }, 'Dold'));
  const title = el('h2', { class: 'title' }, i.url ? el('a', { href: i.url, target: '_blank', rel: 'noopener' }, name) : name);
  const text = el('div', { class: 'text' }, title, meta.length ? el('p', { class: 'meta' }, ...meta) : null);
  const date = el('div', { class: 'date' }, dateText(i.date));
  const cls = `row ${i.type} s${String((i.rating ?? 0) * 2).replace('.', '-')}${i.deleted ? ' gone' : ''}${i.hidden ? ' concealed' : ''}`;
  if (!state.admin) return el('li', { class: cls }, posterEl(i), text, el('div', { class: 'rate' }, starsEl(i.rating)), date);
  return el('li', { class: cls },
    el('input', { type: 'checkbox', checked: state.selected.has(i.id), 'aria-label': `Markera ${name}`,
      onchange: e => { state.selected[e.target.checked ? 'add' : 'delete'](i.id); renderBulk(); } }),
    posterEl(i),
    text,
    ratingCell(i),
    date,
    el('button', { type: 'button', class: 'btn', 'aria-label': `Redigera ${name}`, onclick: () => openEditor(state.items.find(x => x.id === i.id)) }, 'Redigera'));
}

// Bara början av listan ritas. Resten fylls på när man närmar sig slutet, så att långa listor går snabbt att byta och söka i.
const PAGE = 100;
let listed = [], drawn = 0, searchTimer;
const listEnd = new IntersectionObserver(seen => { if (seen.at(-1).isIntersecting) drawMore(); }, { rootMargin: '1500px 0px' });
function watchEnd() {
  listEnd.disconnect();
  if (drawn < listed.length) listEnd.observe($('#list').lastElementChild);
}
function drawList(rows) {
  listed = rows;
  // Efter en ändring ritas lika många rader som förut, så att sidan inte hoppar.
  drawn = Math.min(rows.length, Math.max(PAGE, drawn));
  $('#list').replaceChildren(...rows.slice(0, drawn).map(rowEl));
  watchEnd();
}
function drawMore(n = PAGE) {
  const next = listed.slice(drawn, drawn + n);
  drawn += next.length;
  $('#list').classList.remove('fresh');
  $('#list').append(...next.map(rowEl));
  watchEnd();
}
addEventListener('beforeprint', () => drawMore(Infinity));

// Ett nytt urval eller en ny ordning visas från början av listan.
function renderFromTop(fresh) {
  clearTimeout(searchTimer);
  drawn = 0;
  render(fresh);
  const above = $('#list').getBoundingClientRect().top - $('.controls').getBoundingClientRect().bottom;
  if (above < 0) scrollBy(0, above);
}

function render(fresh = false) {
  document.body.classList.toggle('admin', state.admin);
  applyLook();
  $('#adminbar').hidden = !state.admin;
  const years = [...new Set(state.items.filter(alive).map(yearOf))].sort().reverse();
  const dated = years.filter(y => y !== 'utan');
  const hidden = new Set(state.settings.hiddenYears ?? []), start = state.settings.defaultYear;
  const available = y => y === 'alla' || years.includes(y);
  if (!available(state.year)) state.year = available(start) ? start : dated.find(y => !hidden.has(y)) ?? dated[0] ?? 'alla';

  const heading = state.year === 'alla' ? 'Alla år' : state.year === 'utan' ? 'Utan år' : state.year;
  $('#heading').textContent = state.items.length ? heading : String(new Date().getFullYear());
  document.title = state.items.length ? `${heading}, ${SITE}` : SITE;
  const nav = $('#years'), scroll = nav.scrollLeft;
  const options = [...dated.map(y => [y, y]), ...(years.includes('utan') ? [['utan', 'Utan år']] : []), ['alla', 'Alla år']];
  nav.replaceChildren(...(state.items.length ? options : []).map(([v, t]) =>
    el('button', { type: 'button', 'data-key': v, 'aria-current': v === state.year ? 'true' : null,
      class: hidden.has(v) ? 'hidden-year' : null, title: hidden.has(v) ? 'Dolt för besökare' : null, onclick: () => go({ year: v }) },
    t, hidden.has(v) && el('span', { class: 'sr' }, ' dolt'))));
  nav.scrollLeft = scroll;
  // Rulla bara årsraden i sidled, aldrig själva sidan.
  const now = nav.querySelector('[aria-current]');
  if (now) {
    const a = nav.getBoundingClientRect(), b = now.getBoundingClientRect();
    if (b.left < a.left + 16 || b.right > a.right - 16) nav.scrollLeft += b.left - a.left - a.width / 2 + b.width / 2;
  }

  // Besökare ser bara kategorier som finns det valda året. Sökningen räknas inte, så knapparna ligger still medan man skriver.
  const present = new Set(state.items.filter(i => state.year === 'alla' || yearOf(i) === state.year).map(i => i.type));
  const shown = v => state.admin || !v || present.has(v);
  if (!shown(state.type)) state.type = '';
  const { inYear, rows } = current();
  $('#types').replaceChildren(...TYPES.filter(([v]) => shown(v)).map(([v, t]) => el('button',
    { type: 'button', class: v, 'data-key': v || 'allt', 'aria-pressed': String(state.type === v), onclick: () => go({ type: v }) },
    t, ' ', el('small', {}, String(v ? inYear.filter(i => i.type === v).length : inYear.length)))));
  $('#sorts').replaceChildren(...[['rating', 'Betyg', 'högst', 'lägst'], ['date', 'Datum', 'senast', 'tidigast']].map(([v, t, desc, asc]) => {
    const on = state.sort === v;
    return el('button', { type: 'button', 'data-key': v, class: on && state.asc ? 'asc' : null, 'aria-pressed': String(on),
      'aria-label': on ? `${t}, ${state.asc ? asc : desc} först. Vänd ordningen` : `Sortera på ${t.toLowerCase()}`,
      onclick: () => go(on ? { asc: !state.asc } : { sort: v, asc: false }) },
    t, on && svg('0 0 10 10', 'M4 0h2v6.2l2.3-2.3L9.7 5.300 5 10 .3 5.300 1.700 3.900 4 6.200z'));
  }));
  $('.controls').hidden = !state.items.length;

  drawList(rows);
  $('#list').classList.toggle('fresh', fresh);
  $('#status-line').textContent = `${rows.length} titlar`;

  const empty = $('#empty');
  empty.hidden = rows.length > 0;
  if (!rows.length) empty.replaceChildren(el('p', {}, state.items.length
    ? 'Inget matchar det du valt. Byt år eller ta bort ett filter.'
    : state.admin ? 'Listan är tom. Importera dina exportfiler för att fylla den.' : 'Här är tomt än så länge.'));

  const visible = new Set(rows.map(i => i.id));
  for (const id of state.selected) if (!visible.has(id)) state.selected.delete(id);
  renderBulk(rows);
}

function renderBulk(rows = current().rows) {
  const n = state.selected.size, gone = state.status === 'deleted';
  $('#bulk').hidden = !n;
  $('#bulk-count').textContent = n === 1 ? '1 markerad' : `${n} markerade`;
  $('#bulk-delete').hidden = $('#bulk-confirm').hidden = gone;
  $('#bulk-restore').hidden = !gone;
  const picked = state.items.filter(i => state.selected.has(i.id));
  $('#bulk-hide').hidden = gone || picked.every(i => i.hidden);
  $('#bulk-show').hidden = gone || !picked.some(i => i.hidden);
  $('#bulk-swedish').hidden = gone || !picked.some(i => i.type === 'book' && !i.titleSv);
  $('#bulk-undate').hidden = gone || !picked.some(i => i.date);
  $('#all-row').hidden = !state.admin || !rows.length;
  $('#select-all').checked = n > 0 && n === rows.length;
  $('#select-all').indeterminate = n > 0 && n < rows.length;
}

function go(change) {
  // Listan ritas om, så lägg tillbaka tangentbordsfokus på samma knapp.
  const parent = document.activeElement?.closest('#years, #types, #sorts')?.id, key = document.activeElement?.dataset.key;
  Object.assign(state, change);
  renderFromTop('year' in change);
  if (parent && key) document.querySelector(`#${parent} [data-key="${key}"]`)?.focus({ preventScroll: true });
  const q = new URLSearchParams();
  if (state.year) q.set('ar', state.year);
  if (state.type) q.set('typ', Object.keys(URL_TYPES).find(k => URL_TYPES[k] === state.type));
  if (state.sort === 'date') q.set('sort', 'datum');
  if (state.asc) q.set('ordning', 'stigande');
  history.replaceState(null, '', `?${q}`);
}

async function load(fresh) {
  const data = await api('GET', '/api/items');
  state.items = data.items;
  state.settings = data.settings;
  state.admin = editing && data.admin;
  if (editing && !data.admin) {
    showLogin();
    return;
  }
  if (!editing) state.items = state.items.filter(i => !i.deleted && !i.hidden && i.date && !(data.settings.hiddenYears ?? []).includes(yearOf(i)));
  render(fresh);
  if (state.admin) watchPosters();
}

// --- Redigering ---
async function patch(ids, body, redraw = true) {
  const { items } = await api('PATCH', '/api/items', { ids, ...body });
  const byId = new Map(items.map(i => [i.id, i]));
  state.items = state.items.map(i => byId.get(i.id) ?? i);
  if (redraw) render();
  watchPosters();
}
const count = n => n === 1 ? '1 post' : `${n} poster`;
async function remove(ids) {
  await patch(ids, { action: 'delete' });
  toast(`${count(ids.length)} borttagen`.replace(/er borttagen$/, 'er borttagna'), attempt(() => patch(ids, { action: 'restore' })));
}

function showLogin() { if (editing && !$('#login').open) $('#login').showModal(); }
$('#login').addEventListener('cancel', e => e.preventDefault());
$('#login-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, err = f.querySelector('.error');
  err.textContent = '';
  try {
    await api('POST', '/api/login', { password: f.password.value });
    f.reset();
    $('#login').close();
    await load();
  } catch (x) { err.textContent = x.message; }
});
$('#logout').onclick = attempt(async () => { await api('POST', '/api/logout', {}); location.href = '/'; });

let editItem = null;
function openEditor(item) {
  editItem = item;
  const f = $('#editor-form').elements;
  $('#editor-h').textContent = item ? 'Redigera' : 'Lägg till';
  for (const k of ['title', 'titleSv', 'date', 'creator', 'released', 'detail', 'url']) f[k].value = item?.[k] ?? '';
  f.type.value = item?.type ?? (state.type || 'film');
  if (!item) f.date.value = localToday();
  f.rating.value = item?.rating ?? '';
  $('#editor-rating').replaceChildren(ratingPicker('Betyg', item?.rating, v => { f.rating.value = v ?? ''; }));
  f.visible.checked = !item?.hidden;
  $('#poster-edit').hidden = !item;
  if (item) $('#editor-poster').replaceChildren(posterEl(item));
  $('#editor-delete').hidden = !item || item.deleted;
  $('#editor-reset').hidden = !item?.edited || item.source === 'manual';
  $('#editor .error').textContent = '';
  $('#editor').showModal();
}
const localToday = () => new Date().toLocaleDateString('sv-SE');
$('#open-new').onclick = () => openEditor(null);
$('#editor-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target.elements, err = $('#editor .error');
  const set = {
    title: f.title.value.trim(), titleSv: f.titleSv.value.trim() || null, type: f.type.value, date: f.date.value.trim() || null, creator: f.creator.value.trim() || null,
    released: f.released.value ? Number(f.released.value) : null, detail: f.detail.value.trim() || null,
    url: f.url.value.trim() || null, rating: f.rating.value ? Number(f.rating.value) : null,
  };
  const visible = f.visible.checked;
  try {
    if (editItem) {
      // Skicka bara det som ändrats, så att resten fortsätter följa källan.
      for (const k of Object.keys(set)) if (set[k] === (editItem[k] ?? null)) delete set[k];
      const body = { ...(Object.keys(set).length && { set }), ...(visible === !!editItem.hidden && { action: visible ? 'show' : 'hide' }) };
      if (Object.keys(body).length) await patch([editItem.id], body);
    } else {
      const made = await api('POST', '/api/items', set);
      state.items.push(made);
      if (!visible) await patch([made.id], { action: 'hide' });
      watchPosters();
      go({ year: yearOf(made), type: '', status: $('#status').value = '', search: $('#search').value = '' });
    }
    $('#editor').close();
    toast('Sparat');
  } catch (x) { err.textContent = x.message; }
});
$('#editor-undate').onclick = () => { const d = $('#editor-form').elements.date; d.value = ''; d.focus(); };
$('#editor-delete').onclick = attempt(async () => { await remove([editItem.id]); $('#editor').close(); });
$('#editor-reset').onclick = attempt(async () => { await patch([editItem.id], { action: 'reset' }); $('#editor').close(); toast('Originalet är återställt'); });

$('#status').onchange = e => go({ status: e.target.value, ...(e.target.value === 'undated' && { year: 'alla' }) });
$('#search').oninput = e => {
  state.search = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderFromTop, 150);
};
$('#select-all').onchange = e => { state.selected = new Set(e.target.checked ? current().rows.map(i => i.id) : []); render(); };
$('#bulk-clear').onclick = () => { state.selected.clear(); render(); };
$('#bulk-move').onclick = attempt(async () => {
  const y = $('#bulk-year').value, ids = [...state.selected];
  if (!/^\d{4}$/.test(y)) return $('#bulk-year').focus();
  await patch(ids, { set: { date: y } });
  toast(`${count(ids.length)} flyttad till ${y}`.replace('er flyttad', 'er flyttade'));
});
$('#bulk-undate').onclick = attempt(async () => {
  const before = state.items.filter(i => state.selected.has(i.id) && i.date);
  await patch(before.map(i => i.id), { set: { date: null } });
  state.selected.clear();
  render();
  toast(`Datum borttaget för ${count(before.length)}`, attempt(async () => {
    // Osäkra datum läggs tillbaka som osäkra, övriga får sitt gamla värde.
    const groups = new Map();
    for (const i of before) { const k = i.unsure ? '' : i.date; groups.set(k, [...groups.get(k) ?? [], i]); }
    for (const [date, items] of groups) await patch(items.map(i => i.id), date ? { set: { date } } : { action: 'resetDate' });
  }));
});
$('#bulk-swedish').onclick = attempt(async e => {
  const button = e.currentTarget, ids = state.items.filter(i => state.selected.has(i.id) && i.type === 'book' && !i.titleSv).map(i => i.id);
  let found = 0;
  button.disabled = true;
  try {
    for (let n = 0; n < ids.length; n += 5) {
      toast(`Söker i Libris, ${ids.length - n} kvar`);
      const { items } = await api('POST', '/api/swedish', { ids: ids.slice(n, n + 5) });
      const byId = new Map(items.map(i => [i.id, i]));
      state.items = state.items.map(i => byId.get(i.id) ?? i);
      found += items.length;
    }
    toast(`Hittade svensk titel till ${found} av ${ids.length} böcker`);
  } finally { button.disabled = false; render(); }
});
for (const b of document.querySelectorAll('[data-bulk]')) b.onclick = attempt(async () => {
  const ids = [...state.selected], action = b.dataset.bulk;
  if (action === 'delete') return remove(ids);
  await patch(ids, { action });
  state.selected.clear();
  render();
  toast({
    restore: `${count(ids.length)} tillbaka i listan`, confirm: 'Datumen är bekräftade',
    hide: `${count(ids.length)} ${ids.length === 1 ? 'dold' : 'dolda'} för besökare`, show: `${count(ids.length)} visas för besökare`,
  }[action], action === 'hide' || action === 'show' ? attempt(() => patch(ids, { action: action === 'hide' ? 'show' : 'hide' })) : null);
});
$('#open-about').onclick = () => $('#about').showModal();
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();

// --- Posters ---
let posterTimer;
async function watchPosters() {
  clearTimeout(posterTimer);
  const line = $('#poster-status');
  let s;
  try { s = await api('GET', '/api/posters'); } catch { return; }
  const was = line.dataset.busy;
  line.dataset.busy = s.pending ? '1' : '';
  line.textContent = s.pending ? `Hämtar bilder, ${s.pending} kvar` : s.error ?? '';
  line.hidden = !line.textContent;
  if (s.pending) posterTimer = setTimeout(watchPosters, 2500);
  if (was && !s.pending) await refreshPosters();
}
async function refreshPosters() {
  state.items = (await api('GET', '/api/items')).items;
  render();
}
async function searchPosters() {
  const err = $('#posters .error'), box = $('#candidates');
  err.textContent = '';
  box.replaceChildren(el('p', {}, 'Söker'));
  try {
    const { results } = await api('POST', '/api/posters/search', { id: editItem.id, q: $('#poster-search').elements.q.value });
    box.replaceChildren(...results.map(r => el('button', { type: 'button', title: r.label, onclick: () => choosePoster(r.ref) },
      el('img', { src: r.thumb, alt: '', loading: 'lazy' }), el('span', {}, r.label))));
    if (!results.length) box.replaceChildren(el('p', {}, 'Inga träffar. Prova originaltiteln.'));
  } catch (x) { box.replaceChildren(); err.textContent = x.message; }
}
async function choosePoster(ref) {
  $('#posters .error').textContent = '';
  try {
    await api('PUT', '/api/posters', { id: editItem.id, ref });
    await refreshPosters();
    editItem = state.items.find(i => i.id === editItem.id);
    $('#editor-poster').replaceChildren(posterEl(editItem));
    $('#posters').close();
    toast(ref === null ? 'Bilden är borttagen' : ref === 'auto' && !editItem.poster ? 'Hittade ingen bild' : 'Bilden är bytt');
  } catch (x) { $('#posters .error').textContent = x.message; }
}
$('#open-posters').onclick = () => {
  $('#poster-search').elements.q.value = editItem.title;
  $('#poster-url').reset();
  $('#posters').showModal();
  searchPosters();
};
$('#poster-search').onsubmit = e => { e.preventDefault(); searchPosters(); };
$('#poster-url').onsubmit = e => { e.preventDefault(); choosePoster('url:' + e.target.elements.url.value.trim()); };
$('#poster-none').onclick = () => choosePoster(null);
$('#poster-auto').onclick = () => choosePoster('auto');

// --- Utseende ---
// Egna val sparas i webbläsaren. Bara det som avviker från sidans inställningar sparas.
const BRAND = ['siteName', 'tagline', 'palette'];
let newLogo; // undefined: oförändrad, null: ta bort, annars en ny PNG som data-URL
const LOOK = { titleColor: true, titleSize: true, swedishTitles: false };
let look = {};
try { look = JSON.parse(localStorage.getItem('utseende')) ?? {}; } catch { /* sparade val går inte att läsa */ }
function lookOn(k) { return look[k] ?? state.settings[k] ?? LOOK[k]; }
function saveLook() {
  for (const k of Object.keys(LOOK)) if (look[k] === (state.settings[k] ?? LOOK[k])) delete look[k];
  try { localStorage.setItem('utseende', JSON.stringify(look)); } catch { /* gäller då bara tills sidan stängs */ }
  applyLook();
}
function applyLook() {
  document.body.classList.toggle('one-color', !lookOn('titleColor'));
  document.body.classList.toggle('one-size', !lookOn('titleSize'));
  for (const b of document.querySelectorAll('[data-look]')) b.checked = lookOn(b.dataset.look);
  for (const b of document.querySelectorAll('[data-theme-choice]')) b.setAttribute('aria-pressed', String(b.dataset.themeChoice === (look.theme ?? 'auto')));
  applyTheme(look.theme);
}
$('#look').addEventListener('toggle', e => $('#open-look').setAttribute('aria-expanded', String(e.newState === 'open')));
for (const b of document.querySelectorAll('[data-look]')) b.onchange = () => {
  look[b.dataset.look] = b.checked;
  saveLook();
  // Titlarna byts i själva listan, och ordningen kan ändras.
  if (b.dataset.look === 'swedishTitles' && state.items.length) render();
};
for (const b of document.querySelectorAll('[data-theme-choice]')) b.onclick = () => {
  if (b.dataset.themeChoice === 'auto') delete look.theme; else look.theme = b.dataset.themeChoice;
  saveLook();
};

// --- Inställningar ---
const tabs = [...document.querySelectorAll('#settings [role=tab]')];
function openTab(tab) {
  for (const t of tabs) {
    t.setAttribute('aria-selected', String(t === tab));
    t.tabIndex = t === tab ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')).hidden = t !== tab;
  }
}
for (const [i, t] of tabs.entries()) {
  t.onclick = () => openTab(t);
  t.onkeydown = e => {
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1 + tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    openTab(tabs[to % tabs.length]);
    tabs[to % tabs.length].focus();
  };
}
function showLogo(src) {
  $('#logo-now').hidden = !src;
  if (src) $('#logo-preview').src = src; else $('#logo-preview').removeAttribute('src');
}
// Ritas om till PNG i lagom storlek, vad filen än var från början.
async function toLogo(file) {
  const img = new Image();
  img.src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
  try { await img.decode(); } catch { throw new Error('Bilden går inte att läsa. Välj en PNG, SVG, WebP eller JPEG.'); }
  const { naturalWidth: w, naturalHeight: h } = img;
  if (!w || !h) throw new Error('Bilden saknar mått. Spara den som PNG och försök igen.');
  const scale = Math.min(240 / h, 1200 / w, file.type === 'image/svg+xml' ? Infinity : 1);
  const c = el('canvas', { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}
$('#logo-file').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  $('#settings .error').textContent = '';
  try { showLogo(newLogo = await toLogo(file)); } catch (x) { e.target.value = ''; $('#settings .error').textContent = x.message; }
};
$('#logo-remove').onclick = () => { newLogo = null; $('#logo-file').value = ''; showLogo(null); };
function yearChoices(selected) {
  const shown = [...document.querySelectorAll('#year-boxes input:checked')].map(b => b.value);
  const s = $('#settings-form').elements.defaultYear;
  s.replaceChildren(el('option', { value: 'latest' }, 'Senaste året'), ...shown.map(y => el('option', { value: y }, y)), el('option', { value: 'alla' }, 'Alla år'));
  s.value = [...s.options].some(o => o.value === selected) ? selected : 'latest';
}
$('#open-settings').onclick = () => {
  const counts = {};
  for (const i of state.items) if (!i.deleted && i.date) counts[yearOf(i)] = (counts[yearOf(i)] ?? 0) + 1;
  $('#year-boxes').replaceChildren(...Object.keys(counts).sort().reverse().map(y => el('label', {},
    el('input', { type: 'checkbox', value: y, checked: !state.settings.hiddenYears.includes(y) }), y, el('small', {}, String(counts[y])))));
  yearChoices(state.settings.defaultYear);
  for (const k of Object.keys(LOOK)) $('#settings-form').elements[k].checked = state.settings[k] ?? LOOK[k];
  openTab(tabs[0]);
  newLogo = undefined;
  $('#logo-file').value = '';
  showLogo(state.settings.logo && `/brand/${state.settings.logo.file}`);
  $('#settings-form').elements.showName.checked = state.settings.showName;
  for (const k of BRAND) $('#settings-form').elements[k].value = state.settings[k] ?? '';
  $('#settings .error').textContent = '';
  $('#settings').showModal();
};
$('#year-boxes').onchange = () => yearChoices($('#settings-form').elements.defaultYear.value);
for (const b of document.querySelectorAll('[data-all]')) b.onclick = () => {
  for (const c of document.querySelectorAll('#year-boxes input')) c.checked = !!b.dataset.all;
  yearChoices($('#settings-form').elements.defaultYear.value);
};
$('#settings-form').onsubmit = async e => {
  e.preventDefault();
  const before = state.settings;
  try {
    state.settings = await api('PUT', '/api/settings', {
      defaultYear: e.target.elements.defaultYear.value,
      hiddenYears: [...document.querySelectorAll('#year-boxes input:not(:checked)')].map(c => c.value),
      titleColor: e.target.elements.titleColor.checked, titleSize: e.target.elements.titleSize.checked,
      swedishTitles: e.target.elements.swedishTitles.checked,
      showName: e.target.elements.showName.checked, logo: newLogo && newLogo.split(',')[1],
      ...Object.fromEntries(BRAND.map(k => [k, e.target.elements[k].value])),
    });
    // Visa det du nyss sparade, även om du valt något annat med kugghjulet.
    for (const k of Object.keys(LOOK)) delete look[k];
    saveLook();
    // Namn, tema och ikoner fylls i av servern.
    if (newLogo !== undefined || [...BRAND, 'showName'].some(k => before[k] !== state.settings[k])) return location.reload();
    $('#settings').close();
    render();
    toast('Inställningarna är sparade');
  } catch (x) { $('#settings .error').textContent = x.message; }
};

// --- Import ---
const NAMES = { letterboxd: 'Letterboxd', goodreads: 'Goodreads', trakt: 'Trakt' };
let batches = [];
function resetImport() {
  batches = [];
  $('#files').value = '';
  $('#preview').replaceChildren();
  $('#importer .error').textContent = '';
  $('#do-import').hidden = true;
}
$('#open-import').onclick = () => { resetImport(); $('#importer').showModal(); };

async function previewFiles(list) {
  resetImport();
  try {
    const { readFiles } = await import('./import.js');
    const found = await readFiles(list);
    if (!found.length) throw new Error('Hittade inget att importera. Välj exportfilen från Letterboxd, Goodreads eller Trakt.');
    for (const b of found) {
      b.result = await api('POST', '/api/import', { ...b, dry: true, full: true });
      const r = b.result, unsure = b.items.filter(i => i.unsure).length;
      const parts = [`${r.added} nya`, `${r.updated} uppdaterade`, `${r.unchanged} oförändrade`];
      if (r.keptDeleted) parts.push(`${r.keptDeleted} förblir borttagna`);
      $('#preview').append(el('section', {}, el('h3', {}, NAMES[b.source]), el('p', {}, parts.join(', ')),
        unsure ? el('p', {}, `${count(unsure)} saknar säkert datum. Du hittar dem under Visa, Osäkert datum.`) : null,
        r.removed ? el('label', {}, el('input', { type: 'checkbox', checked: b.full, onchange: e => { b.full = e.target.checked; } }),
          el('span', {}, `Rensa bort ${count(r.removed)} som inte finns i filen`)) : null));
    }
    batches = found;
    $('#do-import').hidden = false;
  } catch (x) { $('#importer .error').textContent = x.message; }
}
$('#files').onchange = e => { if (e.target.files.length) previewFiles([...e.target.files]); };
function dropZone(drop, onfiles) {
  for (const t of ['dragenter', 'dragover']) drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); });
  for (const t of ['dragleave', 'drop']) drop.addEventListener(t, () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files.length) onfiles([...e.dataTransfer.files]); });
}
dropZone($('#drop'), previewFiles);
$('#do-import').onclick = async e => {
  const button = e.currentTarget;
  button.disabled = true;
  try {
    for (const { source, items, full } of batches) await api('POST', '/api/import', { source, items, full });
    $('#importer').close();
    await load();
    toast('Importen är klar');
  } catch (x) { $('#importer .error').textContent = x.message; } finally { button.disabled = false; }
};

// --- Säkerhetskopia ---
let copy = null, images = [];
function resetRestore() {
  copy = null;
  images = [];
  $('#restore-file').value = '';
  $('#restore-preview').textContent = $('#backup .error').textContent = '';
  $('#do-restore').hidden = true;
}
$('#backup-images').onchange = e => { $('#get-backup').href = e.target.checked ? '/api/backup?bilder' : '/api/backup'; };
$('#open-backup').onclick = () => { resetRestore(); $('#backup').showModal(); };
async function previewCopy([file]) {
  resetRestore();
  try {
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw new Error('Filen går inte att läsa. Välj json-filen från Hämta kopia.'); }
    const found = [];
    // Bilderna skickas för sig efteråt.
    for (const [key, p] of Object.entries(data?.posters ?? {})) if (p?.image) {
      found.push({ key, ref: p.ref, data: p.image });
      delete p.image;
    }
    const r = await api('POST', '/api/restore', { copy: data, dry: true });
    images = found;
    copy = data;
    $('#restore-preview').textContent = `Kopian har ${count(r.items)} och ersätter ${count(r.replaced)}. Det som finns nu sparas först i data/backup på servern.`;
    $('#do-restore').hidden = false;
  } catch (x) { $('#backup .error').textContent = x.message; }
}
$('#restore-file').onchange = e => { if (e.target.files.length) previewCopy([...e.target.files]); };
dropZone($('#restore-drop'), previewCopy);
$('#do-restore').onclick = async e => {
  const button = e.currentTarget;
  button.disabled = true;
  try {
    await api('POST', '/api/restore', { copy });
    let failed = 0;
    for (const [n, image] of images.entries()) {
      $('#restore-preview').textContent = `Listan är återställd. Lägger in bilder, ${images.length - n} kvar`;
      await api('POST', '/api/restore/image', image).catch(() => { failed++; });
    }
    if (failed) {
      load();
      resetRestore();
      button.disabled = false;
      $('#restore-preview').textContent = 'Listan är återställd.';
      throw new Error(`${failed} av bilderna gick inte att lägga in. Välj dem igen med Byt bild.`);
    }
    // Namn, tema och ikoner fylls i av servern.
    location.reload();
  } catch (x) { $('#backup .error').textContent = x.message; button.disabled = false; }
};

load(true).catch(e => {
  $('#empty').hidden = false;
  $('#empty').replaceChildren(el('p', {}, e.message), el('button', { class: 'btn', onclick: () => location.reload() }, 'Försök igen'));
});
