import { t, lang, siteLanguage, languages, explain } from './i18n.js';
import { Problem } from './translate.js';
import { highlights, summarize } from './summary.js';
import { readSort, usualSort, writeSort } from './sort.js';

const $ = s => document.querySelector(s);
const TYPES = ['', 'film', 'series', 'book', 'game'];
// Only films and series are on TMDB. A chosen match only applies as long as the entry keeps its type.
const onTmdb = type => type === 'film' || type === 'series';
const refFits = (type, ref) => !!ref && (type === 'game' ? ref.startsWith('game/') : onTmdb(type) && !ref.startsWith('game/'));
const SITE = document.title; // The server has filled in the name of the site.
const editing = location.pathname === '/edit';
const collator = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' });
const decimals = new Intl.NumberFormat(lang, { maximumFractionDigits: 2 });
const grade = n => decimals.format(n);

const query = new URLSearchParams(location.search);
const state = {
  items: [], settings: { defaultYear: 'latest', hiddenYears: [] }, admin: false, selected: new Set(), status: '', search: '',
  year: query.get('year'),
  type: TYPES.includes(query.get('type')) ? query.get('type') : '',
  ...readSort(query),
};

// The order of the list and the types is chosen for visitors. The editing page always works the same way.
const listSettings = () => editing ? {} : state.settings;
const typeOrder = () => listSettings().typeOrder ?? TYPES.slice(1);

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
  } catch { throw new Problem('error.offline'); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/api/login') showLogin();
  if (!res.ok) throw data.error ? new Error(data.error) : new Problem('error.status', { status: res.status });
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
// Ongoing work stays in the corner until it is done. What the user started is shown before what happens in the background.
const working = {};
function progress(job, text) {
  working[job] = text;
  const now = working.own ?? working.background;
  if (now) $('#progress span').textContent = now;
  // An open dialog is at the top of the page. The box must be moved to the same layer to be visible.
  if (now && document.querySelector('dialog[open]')) { $('.toasts').hidePopover(); $('.toasts').showPopover(); }
  $('#progress').hidden = !now;
}
const attempt = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(explain(e)); } };

// --- Selection and sorting ---
const yearOf = i => i.date ? i.date.slice(0, 4) : 'none';
// The title shown first: the Swedish one if preferred and available, otherwise the original.
const titleOf = i => (lookOn('swedishTitles') && i.titleSv) || i.title;
const type = i => t(`type.${i.type}`);
// Seasons and rewatches from the import are codes. What the user has written is shown as it is.
function detailOf(i) {
  const code = /^@(rewatch|specials|seasons)(?: (.+))?$/.exec(i.detail ?? '');
  if (code?.[1] === 'rewatch' && i.type === 'game') return t('detail.replay');
  return code ? t(`detail.${code[1]}`, code[2] ? { seasons: code[2], n: /^\d+$/.test(code[2]) ? 1 : 2 } : {}) : i.detail;
}
// Playing time is saved in minutes. Whole hours are enough in the list.
function playTime(minutes) {
  const [value, unit] = minutes < 60 ? [minutes, 'minute'] : [Math.round(minutes / 60), 'hour'];
  return new Intl.NumberFormat(lang, { style: 'unit', unit, unitDisplay: 'short' }).format(value);
}
// The length of a film, such as "3 hr 21 min".
const duration = minutes => [[Math.floor(minutes / 60), 'hour'], [minutes % 60, 'minute']].filter(([n]) => n)
  .map(([n, unit]) => new Intl.NumberFormat(lang, { style: 'unit', unit, unitDisplay: 'short' }).format(n)).join(' ');
const alive = i => state.status === 'deleted' ? i.deleted : !i.deleted;
const STATUS = { undated: i => !i.date, noImage: i => !i.poster, unrated: i => i.rating == null, unsure: i => i.unsure, commented: i => i.comment, edited: i => i.edited, hidden: i => i.hidden };

function compare(a, b) {
  const dir = state.asc ? 1 : -1;
  const by = (x, y, d) => x == null || y == null ? (x == null) - (y == null) : x < y ? -d : x > y ? d : 0;
  const order = state.sort === 'rating'
    ? by(a.rating, b.rating, dir) || by(a.date, b.date, -1)
    : by(a.date, b.date, dir) || by(a.rating, b.rating, -1);
  return order || collator.compare(titleOf(a), titleOf(b));
}

function current() {
  const words = state.search.toLocaleLowerCase(lang).split(/\s+/).filter(Boolean);
  const inYear = state.items.filter(i => alive(i) && (!STATUS[state.status] || STATUS[state.status](i))
    && (state.year === 'all' || yearOf(i) === state.year)
    && words.every(w => `${i.title} ${i.titleSv ?? ''} ${i.creator ?? ''} ${detailOf(i) ?? ''} ${i.platform ?? ''}`.toLocaleLowerCase(lang).includes(w)));
  return { inYear, rows: inYear.filter(i => !state.type || i.type === state.type).sort(compare) };
}

// --- Display ---
const STAR = [0, 1, 2, 3, 4].map(i => `M${i * 20 + 10} 1l2.7 5.9 6.4.7-4.8 4.3 1.4 6.3-5.7-3.2-5.7 3.2 1.4-6.3L${i * 20 + .9} 7.6l6.4-.7z`).join('');
// TV, film strip, book and gamepad: Lucide, lucide.dev, ISC license, © Lucide Contributors. Rectangles and lines are rewritten as paths, so that each icon is a single element.
const ICONS = {
  film: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 3v18M3 7.5h4M3 12h18M3 16.5h4M17 3v18M17 7.5h4M17 16.5h4',
  series: 'M17 2l-5 5-5-5M4 7h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z',
  book: 'M12 5v16M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z',
  game: 'M6 11h4M8 9v4M15 12h.01M18 10h.01M17.32 5H6.68a4 4 0 0 0-3.978 3.59l-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258q-.01-.075-.017-.151A4 4 0 0 0 17.32 5',
};
const typeIcon = v => svg('0 0 24 24', ICONS[v], 'type-icon');
function starsEl(r) {
  if (r == null) return el('span', { class: 'none' }, t('rating.none'));
  const on = svg('0 0 100 20', STAR, 'on');
  on.style.clipPath = `inset(0 ${100 - r * 20}% 0 0)`;
  return el('span', { class: 'stars', role: 'img', 'aria-label': t('rating.of', { rating: grade(r) }), title: t('rating.of', { rating: grade(r) }) }, svg('0 0 100 20', STAR, 'off'), on);
}
function dateText(d) {
  if (!d) return t('item.noDate');
  if (d.length === 4) return d;
  return new Date(d + 'T12:00:00').toLocaleDateString(lang,
    { day: 'numeric', month: 'short', ...(state.year === 'all' && { year: 'numeric' }) });
}
// Ratings in steps of a quarter. Hover to see the rating, click to choose. onpick gets the new and the previous value.
function ratingPicker(label, value, onpick) {
  let saved = value ?? null, shown = saved, pressed = false;
  const on = svg('0 0 100 20', STAR, 'on'), number = el('span', { class: 'number', 'aria-hidden': 'true' });
  const show = v => {
    shown = v;
    on.style.clipPath = `inset(0 ${100 - (v ?? 0) * 20}% 0 0)`;
    number.textContent = v == null ? '–' : grade(v);
    slider.setAttribute('aria-valuenow', String(v ?? 0));
    slider.setAttribute('aria-valuetext', v == null ? t('rating.none') : t('rating.of', { rating: grade(v) }));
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
    // The arrow keys try a rating. It is saved with Enter or when moving on, not for each step.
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
  const clear = el('button', { type: 'button', class: 'clear', 'aria-label': t('rating.clearFor', { label }), title: t('rating.clear'), onclick: () => { slider.focus({ preventScroll: true }); pick(null); } }, '×');
  show(saved);
  return el('span', { class: 'picker' }, slider, number, clear);
}

function posterEl(i) {
  if (i.poster) return el('img', { class: 'poster', src: `/posters/${i.poster}`, alt: '', loading: 'lazy', decoding: 'async', width: 72, height: 108 });
  return el('span', { class: 'poster blank', 'aria-hidden': 'true' }, [...titleOf(i)][0].toLocaleUpperCase(lang));
}

function ratingCell(i) {
  const cell = el('div', { class: 'rate' });
  const draw = () => cell.replaceChildren(ratingPicker(t('rating.for', { title: titleOf(i) }), i.rating, save));
  // The row stays where it is until the list is redrawn, so that it does not jump away from under the pointer.
  const set = async rating => {
    await patch([i.id], { set: { rating } }, false);
    Object.assign(i, state.items.find(x => x.id === i.id));
  };
  const save = attempt(async (v, before) => {
    try { await set(v); } catch (err) { draw(); throw err; }
    toast(v ? t('rating.saved', { title: titleOf(i), rating: grade(v) }) : t('rating.removed', { title: titleOf(i) }), attempt(async () => { await set(before); draw(); }));
  });
  draw();
  return cell;
}

// A long comment starts with its first words. The rest is shown on request.
const SHORT = 220;
function commentEl(i, name) {
  if (!i.comment) return null;
  const words = i.comment.replace(/\s+/g, ' '), long = words.length > SHORT * 1.3;
  if (!long) return el('p', { class: 'comment' }, i.comment);
  const short = words.slice(0, SHORT).replace(/[\s,.;:–-]+\S*$/, '') + '…', text = el('span', {}, short);
  const more = el('button', { type: 'button', 'aria-expanded': 'false', 'aria-label': t('comment.moreOf', { title: name }), onclick: () => {
    const open = more.getAttribute('aria-expanded') !== 'true';
    text.textContent = open ? i.comment : short;
    more.textContent = t(open ? 'comment.less' : 'comment.more');
    more.setAttribute('aria-label', t(open ? 'comment.lessOf' : 'comment.moreOf', { title: name }));
    more.setAttribute('aria-expanded', String(open));
  } }, t('comment.more'));
  return el('p', { class: 'comment' }, text, ' ', more);
}

// On phones, visitors get the details on lines of their own, so that every row reads the same way.
const phone = matchMedia('(max-width: 46rem)');
phone.addEventListener('change', () => state.items.length && render());
const onLines = () => phone.matches && !state.admin && !document.body.classList.contains('compact');
function metaLines(i, name, out) {
  const other = i.titleSv && i.titleSv !== i.title && (name === i.title ? el('span', { lang: 'sv' }, i.titleSv) : i.title);
  const detail = detailOf(i), season = i.type === 'series' && detail;
  let first = [season || i.creator, i.released], more = [other, season ? i.creator : detail, ...(i.type === 'game' ? [i.platform, i.minutes && playTime(i.minutes)] : [])];
  const line = (cls, parts, ...before) => parts.length || before.length ? el('p', { class: cls }, ...before, ...parts.flatMap((v, n) => n ? [' · ', v] : [v])) : null;
  [first, more] = [first, more].map(parts => parts.filter(v => v != null && v !== false && v !== '').map(v => v instanceof Node ? v : String(v)));
  if (!first.length) [first, more] = [more, []];
  const icon = state.type ? [] : [el('span', { class: 'type', role: 'img', 'aria-label': type(i), title: type(i) }, typeIcon(i.type))];
  return [line('meta', first, ...icon), line('meta more', more), out.length ? el('p', { class: 'out' }, ...out) : null];
}

function rowEl(i) {
  const meta = [i.creator, detailOf(i), i.released, ...(i.type === 'game' ? [i.platform, i.minutes && playTime(i.minutes)] : [])].filter(v => v != null && v !== '').map(v => el('span', {}, String(v)));
  // The other title is shown below, so that both can always be seen.
  const name = titleOf(i);
  if (i.titleSv && i.titleSv !== i.title) meta.unshift(name === i.title ? el('span', { class: 'swedish', lang: 'sv' }, i.titleSv) : el('span', { class: 'original' }, i.title));
  // The icon is kept together with what comes first, so that it is not left alone on a line when a long title wraps.
  if (!state.type) meta.unshift(el('span', {}, el('span', { class: 'type', role: 'img', 'aria-label': type(i), title: type(i) }, typeIcon(i.type)), meta.shift()));
  const out = [['imdb', 'IMDb'], ['tmdb', 'TMDB']].filter(([k]) => i.links?.[k])
    .map(([k, site]) => el('a', { class: k, href: i.links[k], target: '_blank', rel: 'noopener', 'aria-label': t('item.linkTo', { title: name, site }) }, site));
  if (out.length) meta.push(el('span', { class: 'out' }, ...out));
  if (state.admin && i.unsure) meta.push(el('span', { class: 'flag' }, t('item.unsure')));
  if (state.admin && i.hidden) meta.push(el('span', { class: 'flag' }, t('item.hidden')));
  const title = el('h2', { class: 'title' }, i.url ? el('a', { href: i.url, target: '_blank', rel: 'noopener' }, name) : name);
  const lines = onLines();
  const text = el('div', { class: 'text' }, title, ...(lines ? metaLines(i, name, out) : [meta.length ? el('p', { class: 'meta' }, ...meta) : null]), commentEl(i, name));
  const date = el('div', { class: 'date' }, dateText(i.date));
  const cls = `row ${i.type} s${String((i.rating ?? 0) * 2).replace('.', '-')}${i.deleted ? ' gone' : ''}${i.hidden ? ' concealed' : ''}${lines ? ' lines' : ''}`;
  if (!state.admin) return el('li', { class: cls }, lookOn('showPosters') && posterEl(i), text, el('div', { class: 'rate' }, starsEl(i.rating)), date);
  return el('li', { class: cls },
    el('input', { type: 'checkbox', checked: state.selected.has(i.id), 'aria-label': t('list.select', { title: name }),
      onchange: e => { state.selected[e.target.checked ? 'add' : 'delete'](i.id); renderBulk(); } }),
    posterEl(i),
    text,
    ratingCell(i),
    date,
    el('button', { type: 'button', class: 'btn', 'aria-label': t('action.editItem', { title: name }), onclick: () => openEditor(state.items.find(x => x.id === i.id)) }, t('action.edit')));
}

// Only the start of the list is drawn. The rest is added when nearing the end, so that long lists are quick to switch and search.
const PAGE = 100;
let listed = [], drawn = 0, searchTimer;
const listEnd = new IntersectionObserver(seen => { if (seen.at(-1).isIntersecting) drawMore(); }, { rootMargin: '1500px 0px' });
function watchEnd() {
  listEnd.disconnect();
  if (drawn < listed.length) listEnd.observe($('#list').lastElementChild);
}
function drawList(rows) {
  listed = rows;
  // After a change, as many rows as before are drawn, so that the page does not jump.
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

// A new selection or order is shown from the start of the list.
function renderFromTop(fresh) {
  clearTimeout(searchTimer);
  drawn = 0;
  render(fresh);
  const above = $($('#summary').hidden ? '#list' : '#summary').getBoundingClientRect().top - $('.controls').getBoundingClientRect().bottom;
  if (above < 0) scrollBy(0, above);
}

// The year in numbers, for visitors. It follows the chosen type, but is not shown while searching.
const FAVOURITES = 4;
// A touch screen cannot hover over a bar. There the number is shown on tap, and disappears on the next tap.
let tip = null;
addEventListener('click', e => {
  const bar = e.target.closest('.bars > span');
  tip?.classList.remove('tip');
  tip = bar === tip ? null : bar;
  tip?.classList.add('tip');
});
function bars(values, names, label, strong = () => false, cls = 'bars', counted = false) {
  const max = Math.max(...values, 1);
  return el('div', { class: cls, role: 'img', 'aria-label': `${label}: ${values.map((n, i) => `${names[i].long} ${n}`).join(', ')}` },
    ...values.map((n, i) => {
      const bar = el('i');
      bar.style.height = `${n / max * 100}%`;
      return el('span', { class: strong(i) ? 'strong' : null }, el('b', {}, counted && el('span', {}, String(n)), bar), el('small', {}, names[i].short), el('em', {}, `${names[i].long}: ${t('list.count', { n })}`));
    }));
}
// A text where one of the values gets an element of its own, wherever the language places it.
function marked(key, name, value, tag = 'strong', params = {}) {
  const [before, after = ''] = t(key, { ...params, [name]: '\0' }).split('\0');
  return [before, el(tag, {}, value), after];
}
const average = v => decimals.format(Math.round(v * 10) / 10);
const totalText = ({ name, sum }) => name === 'pages' ? decimals.format(sum) : playTime(sum);
function highlightEl(h, months) {
  if (h.name === 'fives') return el('span', { class: 'fives' }, ...marked('summary.fives', 'value', String(h.n), 'strong', { n: h.n }));
  if (h.name === 'average') return el('span', {}, ...marked('summary.average', 'value', average(h.value)));
  if (h.name === 'month') return el('span', {}, ...marked('summary.mostIn', 'month', months[h.month].long));
  const { name, known, n } = h.total;
  return el('span', {}, ...marked(`summary.total.${name}`, 'value', totalText(h.total)), known < n && ` (${t('summary.known', { known, n })})`);
}
// The months in small, as a hint of what is inside. The same numbers are described in the full chart.
function previewEl(s) {
  const max = Math.max(...s.months);
  return el('span', { class: 'preview', 'aria-hidden': 'true' }, max > 0 && el('span', {}, ...s.months.map((n, m) => {
    const bar = el('i', { class: s.busiest.includes(m) ? 'strong' : null });
    bar.style.height = `${n / max * 100}%`;
    return bar;
  })));
}
function renderSummary() {
  const box = $('#summary'), s = state.settings.showSummary !== false && !state.admin && !state.search.trim() && /^\d{4}$/.test(state.year) ? summarize(state.items, state.year, state.type) : null;
  box.hidden = !s;
  if (!s) return;
  const part = (title, ...kids) => el('section', {}, el('h3', {}, title), ...kids);
  const change = d => d ? t(d > 0 ? 'summary.more' : 'summary.fewer', { n: Math.abs(d) }) : t('summary.same');
  const month = (m, style) => new Date(2024, m, 15).toLocaleDateString(lang, { month: style });
  const months = s.months.map((_, m) => ({ short: month(m, 'narrow'), long: month(m, 'long') }));
  // Quarter ratings are in the same bar as the half below.
  const steps = s.ratings.map((_, i) => { const r = (i + 1) / 2; return { short: grade(r), long: s.quarters[i] ? `${grade(r)}–${grade(r + .25)}` : grade(r) }; });
  const total = (name, value, { known, n }) => el('li', {}, el('span', {}, name), el('strong', {}, value), known < n && el('small', {}, t('summary.known', { known, n })));
  const { now, before } = s.unsure, leftOut = now && before ? t('summary.unsureBoth', { now, year: state.year, before, last: s.compared })
    : now || before ? t('summary.unsure', { n: now || before, year: now ? state.year : s.compared }) : null;
  const left = s.favourites.length - FAVOURITES;
  const quarter = s.quarters.indexOf(true), told = highlights(s).map(h => highlightEl(h, months));
  box.querySelector('summary').replaceChildren(
    el('span', { class: 'intro' }, el('h2', {}, ...marked('summary.title', 'year', state.year, 'span')),
      told.length > 0 && el('span', { class: 'highlights' }, ...told.flatMap((h, i) => i ? [' · ', h] : [h]))),
    previewEl(s), el('span', { class: 'chevron' }, svg('0 0 24 24', 'M6 9l6 6 6-6')));
  box.querySelector('div').replaceChildren(...[
    s.favourites.length && el('section', { class: 'favourites' }, el('h3', {}, s.top === 5 ? t('summary.favouritesFive') : t('summary.favourites', { rating: grade(s.top) })),
      el('ul', {}, ...s.favourites.slice(0, FAVOURITES).map(i => el('li', { class: i.type, title: titleOf(i) }, posterEl(i), el('span', { class: 'sr' }, titleOf(i)))),
        left > 0 && el('li', { class: 'left' }, el('span', { 'aria-hidden': 'true' }, `+${left}`), el('span', { class: 'sr' }, t('summary.left', { n: left }))))),
    s.average != null && part(t('summary.ratings'), bars(s.ratings, steps, t('sort.rating'), undefined, 'bars rated', true),
      quarter >= 0 && el('p', { class: 'hint' }, t('summary.quarters', { rating: grade((quarter + 1) / 2 + .25), bar: grade((quarter + 1) / 2) }))),
    s.months.some(Boolean) && part(s.busiest.length ? t('summary.busiest', { month: new Intl.ListFormat(lang).format(s.busiest.map(m => months[m].long)) }) : t('summary.months'),
      bars(s.months, months, t('summary.months'), m => s.busiest.includes(m))),
    part(s.compared ? t('summary.compared', { year: s.compared }) : t('summary.count'), el('ul', {},
      ...typeOrder().flatMap(v => s.kinds.filter(k => k.type === v)).map(k => el('li', { class: k.type }, typeIcon(k.type), el('span', {}, t(`types.${k.type}`)), el('strong', {}, String(k.n)), s.compared && el('small', {}, change(k.n - k.before)))),
      ),
      // Tells the owner why the numbers differ from those in the filter. Visitors have no use for it.
      signedIn && leftOut && el('p', { class: 'hint' }, leftOut)),
    s.totals.length && part(t('summary.time'), el('ul', {}, ...s.totals.map(k => total(t(`summary.${k.name}`), totalText(k), k)))),
    s.longest.length && part(t('summary.longest'), el('ul', {}, ...s.longest.map(({ item: i, value }) => el('li', { class: i.type }, typeIcon(i.type), el('span', {}, titleOf(i)),
      el('small', {}, i.type === 'book' ? t('summary.pageCount', { n: value, pages: decimals.format(value) }) : i.type === 'film' ? duration(value) : playTime(value)))))),
    s.names.length && part(t('summary.names'), el('ul', {}, ...s.names.map(c => el('li', { class: c.type }, typeIcon(c.type), el('span', {}, c.name), el('strong', {}, String(c.n)))))),
  ].filter(Boolean));
}

const sortValue = () => `${state.sort} ${state.asc ? 'asc' : 'desc'}`;
const sortChoices = [...document.querySelectorAll('#sort-menu button')];
$('#open-sort').hidden = editing;
$('#edit-sort').hidden = !editing;

function render(fresh = false) {
  document.body.classList.toggle('admin', state.admin);
  applyLook();
  // Swedish titles are only useful on a Swedish page, or when they already exist.
  document.body.classList.toggle('no-swedish', !/^sv\b/.test(lang) && !state.items.some(i => i.titleSv));
  for (const id of ['#admin-tools', '#logout', '#status-filter']) $(id).hidden = !state.admin;
  // Only hides the link. The editing page can always be opened by its address.
  $('#to-edit').hidden = editing || state.settings.showAdminLink === false;
  const years = [...new Set(state.items.filter(alive).map(yearOf))].sort().reverse();
  const dated = years.filter(y => y !== 'none');
  const hidden = new Set(state.settings.hiddenYears ?? []), start = state.settings.defaultYear;
  const available = y => y === 'all' || years.includes(y);
  if (!available(state.year)) state.year = available(start) ? start : dated.find(y => !hidden.has(y)) ?? dated[0] ?? 'all';

  const heading = state.year === 'all' || state.year === 'none' ? t(`years.${state.year}`) : state.year;
  $('#heading').textContent = state.items.length ? heading : String(new Date().getFullYear());
  document.title = state.items.length ? `${heading}, ${SITE}` : SITE;
  // Only what visitors can see can be shared.
  $('#share').hidden = !state.items.some(i => !i.deleted && !i.hidden && i.date && !hidden.has(yearOf(i)) && (state.year === 'all' || yearOf(i) === state.year));
  const share = t(state.year === 'all' ? 'share.all' : 'share.year', { year: state.year });
  $('#share').setAttribute('aria-label', share);
  $('#share').title = share;
  const nav = $('#years'), scroll = nav.scrollLeft;
  const options = [...dated.map(y => [y, y]), ...(years.includes('none') ? [['none', t('years.none')]] : []), ['all', t('years.all')]];
  nav.replaceChildren(...(state.items.length ? options : []).map(([v, name]) =>
    el('button', { type: 'button', 'data-key': v, 'aria-current': v === state.year ? 'true' : null,
      class: hidden.has(v) ? 'hidden-year' : null, title: hidden.has(v) ? t('years.hidden') : null, onclick: () => go({ year: v }) },
    name, hidden.has(v) && el('span', { class: 'sr' }, ` ${t('years.hiddenShort')}`))));
  nav.scrollLeft = scroll;
  // Only scroll the row of years sideways, never the page itself.
  const now = nav.querySelector('[aria-current]');
  if (now) {
    const a = nav.getBoundingClientRect(), b = now.getBoundingClientRect();
    if (b.left < a.left + 16 || b.right > a.right - 16) nav.scrollLeft += b.left - a.left - a.width / 2 + b.width / 2;
  }

  // Visitors only see categories that exist in the chosen year. The search does not count, so the buttons stay still while typing.
  const present = new Set(state.items.filter(i => state.year === 'all' || yearOf(i) === state.year).map(i => i.type));
  const shown = v => state.admin || !v || present.has(v);
  if (!shown(state.type)) state.type = '';
  const { inYear, rows } = current();
  $('#types').replaceChildren(...['', ...typeOrder()].filter(shown).map(v => el('button',
    { type: 'button', class: v, 'data-key': v || 'all', 'aria-pressed': String(state.type === v), onclick: () => go({ type: v }) },
    v && typeIcon(v), el('span', {}, t(`types.${v || 'all'}`)), ' ', el('small', {}, String(v ? inYear.filter(i => i.type === v).length : inYear.length)))));
  const order = sortValue(), orderName = t(`sort.${order.replace(' ', '.')}`);
  $('#sort').value = order;
  for (const n of document.querySelectorAll('.sort-now')) n.textContent = orderName;
  $('#open-sort').setAttribute('aria-label', t('sort.current', { order: orderName }));
  for (const b of sortChoices) b.setAttribute('aria-checked', String(b.dataset.order === order));
  // On a phone only the icon is visible, so it is marked when the order is not the usual one.
  const usual = usualSort(listSettings());
  for (const b of document.querySelectorAll('.sort')) b.classList.toggle('changed', state.sort !== usual.sort || state.asc !== usual.asc);
  $('.controls').hidden = !state.items.length;

  renderSummary();
  drawList(rows);
  $('#list').classList.toggle('fresh', fresh);
  $('#status-line').textContent = t('list.count', { n: rows.length });

  const empty = $('#empty');
  empty.hidden = rows.length > 0;
  if (!rows.length) empty.replaceChildren(el('p', {}, state.items.length
    ? t('list.noMatch')
    : state.admin ? t('list.emptyAdmin') : t('list.empty')));

  const visible = new Set(rows.map(i => i.id));
  for (const id of state.selected) if (!visible.has(id)) state.selected.delete(id);
  renderBulk(rows);
}

const lacksLinks = i => onTmdb(i.type) && !(i.links?.tmdb && i.links.imdb);
function renderBulk(rows = current().rows) {
  const n = state.selected.size, gone = state.status === 'deleted';
  $('#bulk').hidden = !n;
  $('#bulk-count').textContent = t('bulk.count', { n });
  $('#bulk-delete').hidden = $('#bulk-confirm').hidden = gone;
  $('#bulk-restore').hidden = !gone;
  const picked = state.items.filter(i => state.selected.has(i.id));
  $('#bulk-hide').hidden = gone || picked.every(i => i.hidden);
  $('#bulk-show').hidden = gone || !picked.some(i => i.hidden);
  $('#bulk-swedish').hidden = gone || !picked.some(i => i.type === 'book' && !i.titleSv);
  $('#bulk-links').hidden = gone || !picked.some(lacksLinks);
  $('#bulk-undate').hidden = gone || !picked.some(i => i.date);
  $('#all-row').hidden = !state.admin || !rows.length;
  $('#select-all').checked = n > 0 && n === rows.length;
  $('#select-all').indeterminate = n > 0 && n < rows.length;
}

// Received by consent.js, which only passes it on if the visitor has accepted statistics.
const track = (action, name, value) => dispatchEvent(new CustomEvent('track', { detail: [action, name, value] }));
let trackTimer, tracked = '';
// Wait until the typing is done, so that each letter does not become a search of its own.
function trackSearch() {
  clearTimeout(trackTimer);
  trackTimer = setTimeout(() => {
    const words = state.search.trim().toLocaleLowerCase(lang);
    if (words.length > 1 && words !== tracked) track('search', words, current().rows.length);
    tracked = words;
  }, 1500);
}

function go(change) {
  // The list is redrawn, so return keyboard focus to the same button.
  const parent = document.activeElement?.closest('#years, #types')?.id, key = document.activeElement?.dataset.key;
  Object.assign(state, change);
  if ('year' in change) track('year', change.year);
  if ('type' in change) track('type', change.type || 'all');
  if ('sort' in change || 'asc' in change) track('sort', sortValue());
  renderFromTop('year' in change);
  if (parent && key) document.querySelector(`#${parent} [data-key="${key}"]`)?.focus({ preventScroll: true });
  const q = new URLSearchParams();
  if (state.year) q.set('year', state.year);
  if (state.type) q.set('type', state.type);
  writeSort(q, state, listSettings());
  history.replaceState(null, '', `?${q}`);
}

// Phones have a menu for sharing. Elsewhere the link is copied.
$('#share').onclick = async () => {
  const url = `${location.origin}/?year=${state.year}`;
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { return await navigator.share({ title: `${$('#heading').textContent}, ${SITE}`, url }); } catch (e) { if (e.name === 'AbortError') return; }
  }
  // Browsers only allow copying over https or on localhost.
  try { await navigator.clipboard.writeText(url); toast(t('share.copied')); } catch { toast(url); }
};

let sorted = false;
async function load(fresh) {
  const data = await api('GET', '/api/items');
  state.items = data.items;
  state.settings = data.settings;
  // The site's order is known first now. Later, what the visitor has chosen is kept.
  if (!sorted) Object.assign(state, readSort(query, listSettings()));
  sorted = true;
  state.admin = editing && data.admin;
  signedIn = data.admin;
  if (editing && !data.admin) return showForbidden();
  if (!editing) state.items = state.items.filter(i => !i.deleted && !i.hidden && i.date && !(data.settings.hiddenYears ?? []).includes(yearOf(i)))
    .map(i => data.settings.showComments === false ? { ...i, comment: null } : i);
  render(fresh);
  if (state.admin) watchPosters();
}

// --- Editing ---
async function patch(ids, body, redraw = true) {
  const { items } = await api('PATCH', '/api/items', { ids, ...body });
  const byId = new Map(items.map(i => [i.id, i]));
  state.items = state.items.map(i => byId.get(i.id) ?? i);
  if (redraw) render();
  watchPosters();
}
async function remove(ids) {
  await patch(ids, { action: 'delete' });
  toast(t('bulk.deleted', { n: ids.length }), attempt(() => patch(ids, { action: 'restore' })));
}

let signedIn = null;
function showLogin() { if (!$('#login').open) $('#login').showModal(); }
// The login opens on the current page. Someone already logged in goes straight to editing.
$('#to-edit').onclick = e => {
  if (signedIn !== false || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  $('#look').hidePopover(); // Focus then returns to the cog when the login is closed.
  showLogin();
};
// The server has answered with 403.
function showForbidden() {
  applyLook();
  $('#heading').textContent = '403';
  $('.controls').hidden = true;
  $('#empty').hidden = false;
  $('#empty').replaceChildren(el('p', {}, t('login.needed')), el('div', { class: 'inline' },
    el('button', { type: 'button', class: 'btn solid', onclick: showLogin }, t('login.submit')), el('a', { class: 'btn', href: '/' }, t('login.back'))));
}
$('#login-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, err = f.querySelector('.error');
  err.textContent = '';
  try {
    await api('POST', '/api/login', { password: f.password.value });
    f.reset();
    if (!editing) return location.assign('/edit' + location.search);
    // The page for someone not logged in may not show image suggestions from elsewhere, so it is reloaded.
    if (!state.admin) return location.reload();
    $('#login').close();
    await load();
  } catch (x) { err.textContent = explain(x); }
});
$('#logout').onclick = attempt(async () => { await api('POST', '/api/logout', {}); location.href = '/'; });
$('#logout-all').onclick = attempt(async () => { await api('POST', '/api/logout-all', {}); location.href = '/'; });

// --- Find a work ---
const plain = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const namesOf = i => [i.title, i.titleSv, i.original].map(plain).filter(Boolean);
// Entries that already exist for the same work. If both have an id on TMDB or IGDB, that decides, otherwise title, year and, for books, author.
function already(work) {
  const names = namesOf(work), authors = new Set(plain(work.creator).split(' ').filter(w => w.length > 2));
  return names.length ? state.items.filter(i => {
    if (i.deleted || i.type !== work.type) return false;
    if (i.type === 'game' && work.ref && i.ref) return i.ref === work.ref;
    if (work.ref && i.links?.tmdb) return i.links.tmdb.endsWith(`.org/${work.ref}`);
    if (!namesOf(i).some(n => names.includes(n))) return false;
    if (i.type === 'book') return !authors.size || !i.creator || plain(i.creator).split(' ').some(w => authors.has(w));
    return !work.released || !i.released || Math.abs(work.released - i.released) <= 1;
  }) : [];
}
let findType = 'film', finding = 0, findTimer, asked = '';
function pickType(v) {
  findType = v;
  for (const b of document.querySelectorAll('[data-find]')) b.setAttribute('aria-pressed', String(b.dataset.find === v));
  const text = t(v === 'book' ? 'find.placeholderBook' : 'find.placeholder'), q = $('#finder-form').elements.q;
  q.placeholder = text;
  q.setAttribute('aria-label', text);
}
function clearHits() {
  finding++;
  clearTimeout(findTimer);
  asked = '';
  progress('own', null);
  $('#hits').replaceChildren();
  $('#google-hits')?.replaceChildren();
  if ($('#google')) $('#google').hidden = true;
  $('#finder-status').textContent = $('#finder .error').textContent = '';
}
function openFinder() {
  clearHits();
  $('#finder-form').reset();
  pickType(state.type || findType);
  $('#finder').showModal();
}
const thumbEl = h => h.thumb ? el('img', { class: 'poster', src: h.thumb, alt: '', loading: 'lazy', width: 72, height: 108 })
  : el('span', { class: 'poster blank', 'aria-hidden': 'true' }, [...h.title][0].toLocaleUpperCase(lang));
function hitEl(h) {
  // Only what differs from the title is shown below it.
  const others = [...new Set([h.original, h.titleSv])].filter(v => v && v !== h.title);
  const meta = [h.released ?? h.edition, h.creator].filter(v => v != null && v !== '').map(v => el('span', {}, String(v)));
  return el('li', { class: h.type }, el('button', { type: 'button', class: 'hit', onclick: () => choose(h) }, thumbEl(h),
    el('span', { class: 'text' }, el('strong', {}, h.title), ...others.map(v => el('span', {}, v)), meta.length ? el('span', { class: 'meta' }, ...meta) : null,
      already(h).length ? el('span', { class: 'flag' }, t('find.exists')) : null)),
  h.google && h.url ? el('a', { class: 'btn quiet', href: h.url, target: '_blank', rel: 'noopener', 'aria-label': t('item.linkTo', { title: h.title, site: 'Google Books' }) }, 'Google Books') : null);
}
async function searchWorks() {
  const q = $('#finder-form').elements.q.value.trim(), err = $('#finder .error'), status = $('#finder-status');
  // The same search need not be made twice when pressing Enter after it has started by itself.
  if (q && q === asked) return;
  if (!q) return clearHits();
  clearTimeout(findTimer);
  const mine = ++finding;
  asked = q;
  // The previous matches stay until the new ones arrive, so that the list does not flicker while typing.
  err.textContent = '';
  progress('own', t('find.searching'));
  status.textContent = t('find.searching');
  try {
    const { hits, google = [], failed } = await api('POST', '/api/search', { type: findType, q });
    if (mine !== finding) return;
    $('#hits').replaceChildren(...hits.map(hitEl));
    if ($('#google')) {
      $('#google').hidden = !google.length;
      if (google.length && !$('.google-head img')) $('.google-head').append(el('img', { src: 'https://books.google.com/googlebooks/images/poweredby.png', alt: 'Powered by Google' }));
      $('#google-hits').replaceChildren(...google.map(hitEl));
    }
    const n = hits.length + google.length;
    status.textContent = n ? t('find.count', { n }) : t('find.none');
    err.textContent = failed.map(s => t(`find.failed.${s}`)).join(' ');
  } catch (x) {
    if (mine !== finding) return;
    clearHits();
    err.textContent = explain(x);
  } finally { if (mine === finding) progress('own', null); }
}
// If the details cannot be fetched, the form opens anyway, with what the match already has.
async function choose(hit) {
  const mine = ++finding, swedish = !document.body.classList.contains('no-swedish');
  progress('own', t('find.details'));
  let more = { fields: {}, links: null, partial: true };
  try { more = await api('POST', '/api/search/details', { hit, swedish }); } catch { /* shown in the form */ }
  // The search may have been closed or repeated, or another match chosen, in the meantime.
  if (mine !== finding) return;
  progress('own', null);
  const work = { ...hit, ...Object.fromEntries(Object.entries(more.fields).filter(([, v]) => v != null)), links: more.links };
  if (!swedish) work.titleSv = null;
  $('#finder').close();
  openEditor(null, work);
  if (more.partial) $('#editor .error').textContent = t('find.partial');
}
$('#finder').addEventListener('close', () => { finding++; clearTimeout(findTimer); progress('own', null); });
for (const b of document.querySelectorAll('[data-find]')) b.onclick = () => {
  if (b.dataset.find === findType) return;
  pickType(b.dataset.find);
  clearHits();
  searchWorks();
};
$('#finder-form').onsubmit = e => { e.preventDefault(); searchWorks(); };
// Searches by itself when the typing stops. A single letter requires Enter or Search.
$('#finder-form').elements.q.oninput = e => {
  clearTimeout(findTimer);
  const q = e.target.value.trim();
  if (!q) clearHits();
  else if (q.length > 1) findTimer = setTimeout(searchWorks, 500);
};
// What has already been typed is carried over to the form.
$('#fill-in').onclick = () => {
  const title = $('#finder-form').elements.q.value.trim();
  $('#finder').close();
  openEditor(null, null, { type: findType, title });
};
// The matches stay, so that another can be chosen without searching again.
$('#find-again').onclick = () => { $('#editor').close(); $('#finder').showModal(); };

function showDuplicates() {
  const f = $('#editor-form').elements, box = $('#duplicate');
  const found = editItem ? [] : already({ type: f.type.value, title: f.title.value, titleSv: f.titleSv.value, original: chosen?.original, creator: f.creator.value,
    released: f.released.value ? Number(f.released.value) : null, ref: refFits(f.type.value, chosen?.ref) && f.linked.checked ? chosen.ref : null });
  const when = i => [i.date ?? t('item.noDate'), detailOf(i), i.rating != null && t('rating.of', { rating: grade(i.rating) })].filter(Boolean).join(', ');
  const text = found.length ? t('find.duplicate', { when: found.sort((a, b) => (b.date ?? '') < (a.date ?? '') ? -1 : 1).slice(0, 3).map(when).join('; ') }) : '';
  if (box.textContent !== text) box.textContent = text;
  box.hidden = !text;
}

let editItem = null, chosen = null;
function openEditor(item, work = null, start = {}) {
  editItem = item;
  chosen = work;
  const f = $('#editor-form').elements;
  $('#editor-h').textContent = item ? t('action.edit') : t('admin.add');
  const from = item ?? work ?? start;
  for (const k of ['title', 'titleSv', 'creator', 'released', 'url']) f[k].value = from[k] ?? '';
  f.comment.value = item?.comment ?? '';
  $('#comment-help').textContent = t(state.settings.showComments ? 'editor.commentShown' : 'editor.commentPrivate');
  f.detail.value = item ? detailOf(item) ?? '' : '';
  f.type.value = from.type ?? 'film';
  f.platform.value = from.platform ?? '';
  f.playTime.value = clock(from.minutes);
  showDate(item ? item.date : localToday());
  f.rating.value = item?.rating ?? '';
  $('#editor-rating').replaceChildren(ratingPicker(t('rating.label'), item?.rating, v => { f.rating.value = v ?? ''; }));
  f.visible.checked = !item?.hidden;
  $('#poster-edit').hidden = !item;
  $('#chosen').hidden = !work;
  if (work) {
    $('#chosen-poster').replaceChildren(thumbEl(work));
    const out = [['imdb', 'IMDb'], ['tmdb', 'TMDB']].filter(([k]) => work.links?.[k])
      .map(([k, site]) => el('a', { class: k, href: work.links[k], target: '_blank', rel: 'noopener', 'aria-label': t('item.linkTo', { title: work.title, site }) }, site));
    $('#chosen-text').replaceChildren(el('strong', {}, work.title), el('span', { class: 'out' }, ...out));
  }
  // The link to the work decides image and links. It can be removed if the wrong one was chosen.
  showTypeFields();
  f.linked.checked = true;
  if (item) {
    $('#editor-poster').replaceChildren(posterEl(item));
    $('#open-posters').textContent = pickText(item);
  }
  $('#editor-delete').hidden = !item || item.deleted;
  $('#editor-reset').hidden = !item?.edited || item.source === 'manual';
  $('#editor .error').textContent = '';
  showDuplicates();
  $('#editor').showModal();
  $('#editor').scrollTop = 0;
  // The rest is filled in, so start where the user has to answer.
  if (work) f.day.focus({ preventScroll: true });
}
// Playing time is written as hours and minutes, such as 11:04. Just hours also works.
const clock = minutes => minutes ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}` : '';
function clockMinutes(text) {
  const [h, m = 0] = text.trim().split(':').map(Number);
  return h * 60 + m || null;
}
function showTypeFields() {
  const f = $('#editor-form').elements, game = f.type.value === 'game';
  $('#game-fields').hidden = !game;
  // A hidden field with invalid content must not prevent saving.
  f.platform.disabled = f.playTime.disabled = !game;
  $('#linked').hidden = !refFits(f.type.value, (editItem ?? chosen)?.ref);
  $('#linked span').textContent = t(game ? 'editor.linkedGame' : 'editor.linked');
}
$('#editor-form').elements.type.addEventListener('input', showTypeFields);
for (const k of ['title', 'titleSv', 'type', 'creator', 'released', 'linked']) $('#editor-form').elements[k].addEventListener('input', showDuplicates);
const localToday = () => new Date().toLocaleDateString('sv-SE');
$('#open-new').onclick = openFinder;
$('#editor-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target.elements, err = $('#editor .error');
  const set = {
    title: f.title.value.trim(), titleSv: f.titleSv.value.trim() || null, type: f.type.value, date: pickedDate(), creator: f.creator.value.trim() || null,
    released: f.released.value ? Number(f.released.value) : null, detail: f.detail.value.trim() || null,
    url: f.url.value.trim() || null, comment: f.comment.value.trim() || null, rating: f.rating.value ? Number(f.rating.value) : null,
    platform: f.type.value === 'game' ? f.platform.value.trim() || null : null, minutes: f.type.value === 'game' ? clockMinutes(f.playTime.value) : null,
  };
  const visible = f.visible.checked;
  if (editItem?.ref && !f.linked.checked) set.ref = null;
  try {
    if (editItem) {
      // Only send what has changed, so that the rest keeps following the source.
      for (const k of Object.keys(set)) if (set[k] === ((k === 'detail' ? detailOf(editItem) : editItem[k]) ?? null)) delete set[k];
      const body = { ...(Object.keys(set).length && { set }), ...(visible === !!editItem.hidden && { action: visible ? 'show' : 'hide' }) };
      if (Object.keys(body).length) await patch([editItem.id], body);
    } else {
      const work = chosen && { isbn: set.type === 'book' ? chosen.isbn : null, ...(refFits(set.type, chosen.ref) && f.linked.checked && { ref: chosen.ref }),
        ...(chosen.cover && set.type === 'book' && { poster: `ol:${chosen.cover}` }) };
      if (set.type !== 'game') { delete set.platform; delete set.minutes; }
      const made = await api('POST', '/api/items', { ...set, ...work, hidden: !visible });
      state.items.push(made);
      watchPosters();
      go({ year: yearOf(made), type: '', status: $('#status').value = '', search: $('#search').value = '' });
    }
    $('#editor').close();
    toast(t('action.saved'));
  } catch (x) { err.textContent = explain(x); }
});
// The browser's date picker only handles full dates. If only the year is known, it is written in a field of its own.
function dateMode(onlyYear) {
  const { day, year, onlyYear: box } = $('#editor-form').elements;
  box.checked = onlyYear;
  day.hidden = day.disabled = onlyYear;
  year.hidden = year.disabled = !onlyYear;
}
function showDate(date) {
  const { day, year } = $('#editor-form').elements;
  day.value = date?.length > 4 ? date : '';
  year.value = date?.slice(0, 4) ?? '';
  dateMode(date?.length === 4);
}
function pickedDate() {
  const { day, year, onlyYear } = $('#editor-form').elements;
  // After switching to a full date without choosing one, the year is kept.
  return (onlyYear.checked ? year.value : day.value || year.value) || null;
}
$('#editor-form').elements.onlyYear.onchange = e => {
  const { day, year } = $('#editor-form').elements;
  if (e.target.checked && day.value) year.value = day.value.slice(0, 4);
  if (!e.target.checked && !day.value.startsWith(year.value)) day.value = '';
  dateMode(e.target.checked);
};
$('#editor-form').elements.day.onchange = e => { $('#editor-form').elements.year.value = e.target.value.slice(0, 4); };
$('#editor-undate').onclick = () => {
  const { day, year, onlyYear } = $('#editor-form').elements;
  day.value = year.value = '';
  (onlyYear.checked ? year : day).focus();
};
$('#editor-delete').onclick = attempt(async () => { await remove([editItem.id]); $('#editor').close(); });
$('#editor-reset').onclick = attempt(async () => { await patch([editItem.id], { action: 'reset' }); $('#editor').close(); toast(t('editor.resetDone')); });

$('#status').onchange = e => go({ status: e.target.value, ...(['undated', 'noImage'].includes(e.target.value) && { year: 'all' }) });
const chooseSort = value => { const [sort, order] = value.split(' '); go({ sort, asc: order === 'asc' }); };
$('#sort').onchange = e => chooseSort(e.target.value);
// The menu follows its button, since the filter stays at the top of wide screens while the page scrolls.
function placeSort() {
  const menu = $('#sort-menu'), { top, bottom, left, right } = $('#open-sort').getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = menu, { clientWidth, clientHeight } = document.documentElement;
  const below = bottom + 6, above = top - 6 - h;
  const fits = below + h <= clientHeight - 8 || above >= 8;
  menu.style.top = `${below + h <= clientHeight - 8 ? below : fits ? above : Math.max(8, clientHeight - 8 - h)}px`;
  // In a low window it goes beside the button, so that a second press closes it instead of choosing what lies on top.
  const edge = fits || left - 6 - w < 8 ? Math.min(right, clientWidth - 8) : left - 6;
  menu.style.left = `${Math.max(8, edge - w)}px`;
}
function closeSort() {
  $('#sort-menu').hidePopover();
  // Safari does not focus a button that is clicked, so the browser would not know where to return.
  $('#open-sort').focus({ preventScroll: true });
}
$('#sort-menu').addEventListener('beforetoggle', e => {
  $('#open-sort').setAttribute('aria-expanded', String(e.newState === 'open'));
  $('#sort-menu').classList.remove('placed');
});
$('#sort-menu').addEventListener('toggle', e => {
  const change = e.newState === 'open' ? addEventListener : removeEventListener;
  change('scroll', placeSort, { passive: true });
  change('resize', placeSort);
  if (e.newState !== 'open') return;
  // The size is only known once it is open.
  placeSort();
  $('#sort-menu').classList.add('placed');
  sortChoices.find(b => b.dataset.order === sortValue()).focus({ preventScroll: true });
});
$('#sort-menu').onkeydown = e => {
  // Tab then continues from the button.
  if (e.key === 'Tab') return closeSort();
  if (e.key === 'Escape') { e.preventDefault(); return closeSort(); }
  const n = sortChoices.indexOf(document.activeElement), last = sortChoices.length - 1;
  const to = { ArrowDown: n === last ? 0 : n + 1, ArrowUp: n <= 0 ? last : n - 1, Home: 0, End: last }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  sortChoices[to].focus();
};
for (const b of sortChoices) b.onclick = () => {
  closeSort();
  if (b.dataset.order !== sortValue()) chooseSort(b.dataset.order);
};
$('#search').oninput = e => {
  state.search = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderFromTop, 150);
  trackSearch();
};
$('#select-all').onchange = e => { state.selected = new Set(e.target.checked ? current().rows.map(i => i.id) : []); render(); };
$('#bulk-clear').onclick = () => { state.selected.clear(); render(); };
$('#bulk-move').onclick = attempt(async () => {
  const y = $('#bulk-year').value, ids = [...state.selected];
  if (!/^\d{4}$/.test(y)) return $('#bulk-year').focus();
  await patch(ids, { set: { date: y } });
  toast(t('bulk.moved', { n: ids.length, year: y }));
});
$('#bulk-undate').onclick = attempt(async () => {
  const before = state.items.filter(i => state.selected.has(i.id) && i.date);
  await patch(before.map(i => i.id), { set: { date: null } });
  state.selected.clear();
  render();
  toast(t('bulk.undated', { n: before.length }), attempt(async () => {
    // Uncertain dates are put back as uncertain, others get their old value.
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
      progress('own', t('bulk.libris', { left: ids.length - n }));
      const { items } = await api('POST', '/api/swedish', { ids: ids.slice(n, n + 5) });
      const byId = new Map(items.map(i => [i.id, i]));
      state.items = state.items.map(i => byId.get(i.id) ?? i);
      found += items.length;
    }
    toast(t('bulk.librisDone', { found, n: ids.length }));
  } finally { progress('own', null); button.disabled = false; render(); }
});
$('#bulk-links').onclick = attempt(async e => {
  const button = e.currentTarget, ids = state.items.filter(i => state.selected.has(i.id) && lacksLinks(i)).map(i => i.id);
  let found = 0;
  button.disabled = true;
  try {
    for (let n = 0; n < ids.length; n += 20) {
      progress('own', t('bulk.linksPending', { left: ids.length - n }));
      found += (await api('POST', '/api/links', { ids: ids.slice(n, n + 20) })).found;
    }
    toast(t('bulk.linksDone', { found, n: ids.length }));
  } finally {
    progress('own', null);
    button.disabled = false;
    // Rewatches of the same work may also have got links.
    await refreshPosters();
  }
});
for (const b of document.querySelectorAll('[data-bulk]')) b.onclick = attempt(async () => {
  const ids = [...state.selected], action = b.dataset.bulk;
  if (action === 'delete') return remove(ids);
  await patch(ids, { action });
  state.selected.clear();
  render();
  toast({
    restore: t('bulk.restored', { n: ids.length }), confirm: t('bulk.confirmed'),
    hide: t('bulk.hidden', { n: ids.length }), show: t('bulk.shown', { n: ids.length }),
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
  try { s = await api('GET', '/api/posters'); } catch { progress('background', null); return; }
  const was = line.dataset.busy;
  const busy = s.pending + s.links + s.details;
  line.dataset.busy = busy ? '1' : '';
  progress('background', s.pending ? t('images.pending', { left: s.pending }) : s.links ? t('bulk.linksPending', { left: s.links }) : s.details ? t('refetch.pending', { left: s.details }) : null);
  // An error stays above the list until it is solved.
  line.textContent = busy ? '' : s.error ?? '';
  line.hidden = !line.textContent;
  if (busy) posterTimer = setTimeout(watchPosters, 2500);
  if (was && !busy) await refreshPosters();
  if (!busy) prepareShare();
}
// --- Images for shared links ---
// Made again after changes, once everything has been still for a moment, since one change is often followed by more.
let shareTimer, sharing = false;
function prepareShare() {
  clearTimeout(shareTimer);
  shareTimer = setTimeout(async () => {
    if (sharing) return prepareShare();
    sharing = true;
    try {
      const { images } = await api('GET', '/api/share');
      if (!images.length) return;
      const { drawShare } = await import('./share.js');
      const number = n => new Intl.NumberFormat(siteLanguage).format(n);
      for (const plan of images) {
        const image = await drawShare(plan, { name: SITE, icons: ICONS, number });
        if (image) await api('PUT', '/api/share', { key: plan.key, image });
      }
    } catch (e) { console.error(e); /* tried again after the next change or visit */ } finally { sharing = false; }
  }, 3000);
}
async function refreshPosters() {
  state.items = (await api('GET', '/api/items')).items;
  render();
}
async function searchPosters() {
  const err = $('#posters .error'), box = $('#candidates');
  err.textContent = '';
  box.replaceChildren(el('p', {}, t('images.searching')));
  try {
    const { results } = await api('POST', '/api/posters/search', { id: editItem.id, q: $('#poster-search').elements.q.value });
    box.replaceChildren(...results.map(r => el('button', { type: 'button', title: r.label, onclick: () => choosePoster(r.ref, refFits(editItem.type, r.work) && $('#with-details input').checked ? r.work : null) },
      el('img', { src: r.thumb, alt: '', loading: 'lazy' }), el('span', {}, r.label))));
    if (!results.length) box.replaceChildren(el('p', {}, t('images.noResults')));
  } catch (x) { box.replaceChildren(); err.textContent = explain(x); }
}
async function choosePoster(ref, work = null) {
  $('#posters .error').textContent = '';
  try {
    await api('PUT', '/api/posters', { id: editItem.id, ref, work });
    await refreshPosters();
    const before = editItem, f = $('#editor-form').elements;
    editItem = state.items.find(i => i.id === before.id);
    // Show the new details, but keep what has already been typed.
    for (const k of ['released', 'creator', 'url']) if (f[k].value === String(before[k] ?? '')) f[k].value = editItem[k] ?? '';
    if (work) f.linked.checked = true;
    showTypeFields();
    watchPosters();
    $('#editor-poster').replaceChildren(posterEl(editItem));
    $('#posters').close();
    toast(t(ref === null ? 'images.removed' : ref === 'auto' && !editItem.poster ? 'images.notFound' : work ? 'images.linked' : 'images.changed'));
  } catch (x) { $('#posters .error').textContent = explain(x); }
}
const pickText = i => i.type === 'game' ? t('images.pickGame') : i.type === 'film' ? t('images.pickFilm') : i.type === 'series' ? t('images.pickSeries') : t('editor.changeImage');
$('#open-posters').onclick = () => {
  $('#poster-search').elements.q.value = editItem.title;
  $('#poster-url').reset();
  // Books are not tied to a work, so only the image is changed there.
  const game = editItem.type === 'game';
  $('#posters-h').textContent = pickText(editItem);
  $('#with-details').hidden = editItem.type === 'book';
  $('#with-details input').checked = true;
  $('#with-details span').textContent = t(game ? 'images.detailsGame' : 'images.details');
  $('#posters').showModal();
  searchPosters();
};
$('#poster-search').onsubmit = e => { e.preventDefault(); searchPosters(); };
$('#poster-url').onsubmit = e => { e.preventDefault(); choosePoster('url:' + e.target.elements.url.value.trim()); };
$('#poster-none').onclick = () => choosePoster(null);
$('#poster-auto').onclick = () => choosePoster('auto');

// --- Appearance ---
// The visitor's choices are saved in the browser. Only what differs from the site's settings is saved.
const BRAND = ['siteName', 'tagline', 'palette', 'language'];
let newLogo; // undefined: unchanged, null: remove, otherwise a new PNG as a data URL
const LOOK = { titleColor: true, titleSize: false, compact: false, swedishTitles: false, showPosters: true };
let look = {};
try { look = JSON.parse(localStorage.getItem('look')) ?? {}; } catch { /* saved choices cannot be read */ }
// Someone who has switched to another language than the site's gets original titles, unless Swedish was chosen.
const lookDefault = k => k === 'swedishTitles' && lang !== siteLanguage && !/^sv\b/.test(lang) ? false : state.settings[k] ?? LOOK[k];
function lookOn(k) { return look[k] ?? lookDefault(k); }
function saveLook() {
  for (const k of Object.keys(LOOK)) if (look[k] === lookDefault(k)) delete look[k];
  try { localStorage.setItem('look', JSON.stringify(look)); } catch { /* then only applies until the page is closed */ }
  applyLook();
}
function applyLook() {
  document.body.classList.toggle('one-color', !lookOn('titleColor'));
  document.body.classList.toggle('one-size', !lookOn('titleSize'));
  // Large titles need room, so the list can only be compact when they are off.
  document.body.classList.toggle('compact', !lookOn('titleSize') && lookOn('compact'));
  // The editing page always has covers, as a missing one is something to fix.
  document.body.classList.toggle('no-covers', !state.admin && !lookOn('showPosters'));
  $('#own-covers').hidden = state.admin;
  $('#own-compact').hidden = lookOn('titleSize');
  for (const b of document.querySelectorAll('[data-look]')) b.checked = lookOn(b.dataset.look);
  for (const b of document.querySelectorAll('[data-theme-choice]')) b.setAttribute('aria-pressed', String(b.dataset.themeChoice === (look.theme ?? 'auto')));
  applyTheme(look.theme);
}
// The menus open below their buttons, which move with the width of the screen.
function openBelow(menu, button, aligned = () => true) {
  menu.addEventListener('beforetoggle', e => {
    button.setAttribute('aria-expanded', String(e.newState === 'open'));
    const { bottom, left } = button.getBoundingClientRect();
    menu.style.top = `${bottom + scrollY + 6}px`;
    menu.style.right = aligned() ? 'auto' : '';
    menu.style.left = aligned() ? `${left + scrollX}px` : '';
  });
}
openBelow($('#tools'), $('#open-tools'));
// The settings for the look are wide. They stay at the right edge for visitors, and where the screen has no room to the right of the cog.
openBelow($('#look'), $('#open-look'), () => state.admin && matchMedia('(min-width: 56rem)').matches);
for (const b of document.querySelectorAll('#tools button')) b.addEventListener('click', () => $('#tools').hidePopover());
for (const b of document.querySelectorAll('[data-look]')) b.onchange = () => {
  look[b.dataset.look] = b.checked;
  saveLook();
  // The titles are switched in the list itself, and the order may change. A compact list has other rows on phones.
  if (b.dataset.look !== 'titleColor' && state.items.length) render();
};
for (const b of document.querySelectorAll('[data-theme-choice]')) b.onclick = () => {
  if (b.dataset.themeChoice === 'auto') delete look.theme; else look.theme = b.dataset.themeChoice;
  saveLook();
};

// The language is filled in by the server, so the choice is saved in a cookie. The site's own language needs none.
function chooseLanguage(code) {
  document.cookie = `language=${code ?? ''}; Path=/; Max-Age=${code ? 365 * 86400 : 0}; SameSite=Lax`;
}
const ownLanguage = $('#own-language select');
$('#own-language').hidden = languages.length < 2;
ownLanguage.replaceChildren(...languages.map(l => el('option', { value: l.code, lang: l.code }, l.name)));
ownLanguage.value = lang;
ownLanguage.onchange = () => { chooseLanguage(ownLanguage.value === siteLanguage ? null : ownLanguage.value); location.reload(); };

// --- Settings ---
const tabs = [...document.querySelectorAll('#settings [role=tab]')];
function openTab(tab) {
  for (const t of tabs) {
    t.setAttribute('aria-selected', String(t === tab));
    t.tabIndex = t === tab ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')).hidden = t !== tab;
  }
  document.getElementById(tab.getAttribute('aria-controls')).scrollTop = 0;
}
// Shadows and a button show that there is more to scroll to, since phones hide the scrollbar.
const panels = [...document.querySelectorAll('#settings .tab-panel')], moreBelow = $('#more-below');
const openPanel = () => panels.find(p => !p.hidden);
function showScroll() {
  const p = openPanel(), room = p.scrollHeight - p.clientHeight;
  const below = room - p.scrollTop > 2;
  $('#settings-form').classList.toggle('above', room > 2 && p.scrollTop > 0);
  $('#settings-form').classList.toggle('below', below);
  // Focus goes to what was scrolled, not to Save or Cancel, where another press would close the settings.
  if (!below && document.activeElement === moreBelow) p.focus({ preventScroll: true });
  moreBelow.hidden = !below;
}
// The fields are watched too, since some come and go without the panel changing size.
const resized = new ResizeObserver(entries => {
  const p = openPanel(), focused = document.activeElement;
  // An error makes the panel lower, which must not hide the field being used.
  if (focused !== p && p.contains(focused) && entries.some(e => e.target === p)) focused.scrollIntoView({ block: 'nearest' });
  showScroll();
});
for (const p of panels) {
  p.addEventListener('scroll', showScroll, { passive: true });
  for (const part of [p, ...p.children]) resized.observe(part);
}
moreBelow.onclick = () => {
  const p = openPanel();
  p.scrollBy({ top: p.clientHeight * .85, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
};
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
// Redrawn as a PNG of suitable size, whatever the file was to begin with.
async function toLogo(file) {
  const img = new Image();
  img.src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
  try { await img.decode(); } catch { throw new Problem('error.logoRead'); }
  const { naturalWidth: w, naturalHeight: h } = img;
  if (!w || !h) throw new Problem('error.logoNoSize');
  const scale = Math.min(240 / h, 1200 / w, file.type === 'image/svg+xml' ? Infinity : 1);
  const c = el('canvas', { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}
$('#logo-file').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  $('#settings .error').textContent = '';
  try { showLogo(newLogo = await toLogo(file)); } catch (x) { e.target.value = ''; $('#settings .error').textContent = explain(x); }
};
$('#logo-remove').onclick = () => { newLogo = null; $('#logo-file').value = ''; showLogo(null); };
function yearChoices(selected) {
  const shown = [...document.querySelectorAll('#year-boxes input:checked')].map(b => b.value);
  const s = $('#settings-form').elements.defaultYear;
  s.replaceChildren(el('option', { value: 'latest' }, t('settings.latest')), ...shown.map(y => el('option', { value: y }, y)), el('option', { value: 'all' }, t('years.all')));
  s.value = [...s.options].some(o => o.value === selected) ? selected : 'latest';
}
// The order of the types is changed one step at a time, which also works with a keyboard.
function limitMoves() {
  const rows = [...$('#type-order').children];
  rows.forEach((row, n) => { row.querySelector('.up').disabled = n === 0; row.querySelector('.down').disabled = n === rows.length - 1; });
}
function typeRow(kind) {
  const name = t(`types.${kind}`);
  const move = (way, path) => el('button', { type: 'button', class: way, 'aria-label': t(`settings.${way}`, { type: name }), title: t(`settings.${way}`, { type: name }), onclick: e => {
    const button = e.currentTarget;
    if (way === 'up') row.previousElementSibling.before(row); else row.nextElementSibling.after(row);
    limitMoves();
    // A button that can no longer be used loses focus, so the other one gets it.
    (button.disabled ? row.querySelector('button:not(:disabled)') : button).focus();
    $('#type-moved').textContent = t('settings.moved', { type: name, n: [...row.parentElement.children].indexOf(row) + 1 });
  } }, svg('0 0 24 24', path));
  const row = el('li', { class: kind, 'data-type': kind }, typeIcon(kind), el('span', {}, name), move('up', 'M6 15l6-6 6 6'), move('down', 'M6 9l6 6 6-6'));
  return row;
}
$('#open-settings').onclick = () => {
  const counts = {};
  for (const i of state.items) if (!i.deleted && i.date) counts[yearOf(i)] = (counts[yearOf(i)] ?? 0) + 1;
  $('#year-boxes').replaceChildren(...Object.keys(counts).sort().reverse().map(y => el('label', {},
    el('input', { type: 'checkbox', value: y, checked: !state.settings.hiddenYears.includes(y) }), y, el('small', {}, String(counts[y])))));
  yearChoices(state.settings.defaultYear);
  for (const k of Object.keys(LOOK)) $('#settings-form').elements[k].checked = state.settings[k] ?? LOOK[k];
  $('#site-compact').hidden = $('#settings-form').elements.titleSize.checked;
  $('#settings-form').elements.defaultOrder.value = `${state.settings.defaultSort} ${state.settings.defaultOrder}`;
  $('#type-order').replaceChildren(...state.settings.typeOrder.map(typeRow));
  limitMoves();
  openTab(tabs[0]);
  newLogo = undefined;
  $('#logo-file').value = '';
  showLogo(state.settings.logo && `/brand/${state.settings.logo.file}`);
  for (const k of ['showName', 'showAdminLink', 'showComments', 'showSummary']) $('#settings-form').elements[k].checked = state.settings[k];
  $('#settings-form').elements.language.replaceChildren(...languages.map(l => el('option', { value: l.code, lang: l.code }, l.name)));
  for (const k of BRAND) $('#settings-form').elements[k].value = state.settings[k] ?? '';
  // The language file may have been removed. The page is then shown in English.
  $('#settings-form').elements.language.value = siteLanguage;
  $('#settings .error').textContent = '';
  $('#settings').showModal();
  openPanel().scrollTop = 0; // Only possible once it is visible.
};
$('#settings-form').elements.titleSize.onchange = e => { $('#site-compact').hidden = e.target.checked; };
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
      swedishTitles: e.target.elements.swedishTitles.checked, compact: e.target.elements.compact.checked, showPosters: e.target.elements.showPosters.checked,
      ...Object.fromEntries(e.target.elements.defaultOrder.value.split(' ').map((v, n) => [n ? 'defaultOrder' : 'defaultSort', v])),
      typeOrder: [...$('#type-order').children].map(row => row.dataset.type),
      showName: e.target.elements.showName.checked, showAdminLink: e.target.elements.showAdminLink.checked, showComments: e.target.elements.showComments.checked, showSummary: e.target.elements.showSummary.checked, logo: newLogo && newLogo.split(',')[1],
      ...Object.fromEntries(BRAND.map(k => [k, e.target.elements[k].value])),
    });
    // Show what was just saved, even if something else was chosen with the cog.
    for (const k of Object.keys(LOOK)) delete look[k];
    saveLook();
    if (before.language !== state.settings.language) chooseLanguage(null);
    // Name, theme and icons are filled in by the server.
    if (newLogo !== undefined || [...BRAND, 'showName'].some(k => before[k] !== state.settings[k])) return location.reload();
    $('#settings').close();
    render();
    prepareShare();
    toast(t('settings.saved'));
  } catch (x) { $('#settings .error').textContent = explain(x); }
};

// --- Import ---
const NAMES = { letterboxd: 'Letterboxd', goodreads: 'Goodreads', trakt: 'Trakt', howlongtobeat: 'HowLongToBeat' };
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
    if (!found.length) throw new Problem('error.importNothing');
    for (const b of found) {
      b.result = await api('POST', '/api/import', { ...b, dry: true, full: true });
      const r = b.result, unsure = b.items.filter(i => i.unsure).length, undated = b.items.filter(i => !i.date).length;
      const parts = ['added', 'updated', 'unchanged'].map(k => t(`import.${k}`, { n: r[k] }));
      if (r.keptDeleted) parts.push(t('import.keptDeleted', { n: r.keptDeleted }));
      $('#preview').append(el('section', {}, el('h3', {}, NAMES[b.source]), el('p', {}, parts.join(', ')),
        unsure ? el('p', {}, t('import.unsure', { n: unsure })) : null,
        undated ? el('p', {}, t('import.undated', { n: undated })) : null,
        r.removed ? el('label', {}, el('input', { type: 'checkbox', checked: b.full, onchange: e => { b.full = e.target.checked; } }),
          el('span', {}, t('import.remove', { n: r.removed }))) : null));
    }
    batches = found;
    $('#do-import').hidden = false;
  } catch (x) { $('#importer .error').textContent = explain(x); }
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
    toast(t('import.done'));
  } catch (x) { $('#importer .error').textContent = explain(x); } finally { button.disabled = false; }
};

// --- Backup ---
let copy = null, images = [];
function resetRestore() {
  copy = null;
  images = [];
  $('#restore-file').value = '';
  $('#restore-preview').textContent = $('#backup .error').textContent = '';
  $('#do-restore').hidden = true;
}
$('#backup-images').onchange = e => { $('#get-backup').href = e.target.checked ? '/api/backup?images' : '/api/backup'; };
// --- Refetch details ---
const refetchItems = () => {
  const { year, type } = $('#refetch-form').elements;
  return state.items.filter(i => !i.deleted && (year.value === 'all' || yearOf(i) === year.value) && (!type.value || i.type === type.value));
};
function countRefetch() {
  const n = refetchItems().length;
  $('#refetch-count').textContent = t('list.count', { n });
  $('#refetch-form .solid').disabled = !n || refetching;
}
let refetching = false;
$('#open-refetch').onclick = () => {
  const { year, type } = $('#refetch-form').elements, years = [...new Set(state.items.filter(i => !i.deleted).map(yearOf))].sort().reverse();
  year.replaceChildren(el('option', { value: 'all' }, t('years.all')), ...years.map(y => el('option', { value: y }, y === 'none' ? t('years.none') : y)));
  year.value = years.includes(state.year) ? state.year : 'all';
  type.value = state.type;
  countRefetch();
  $('#refetch').showModal();
};
$('#refetch-form').oninput = countRefetch;
$('#refetch-form').onsubmit = attempt(async e => {
  e.preventDefault();
  const items = refetchItems(), n = items.length;
  let left = n, found = 0, problem = null;
  refetching = true;
  $('#refetch').close();
  try {
    for (const kind of TYPES.slice(1)) {
      // Open Library answers about one book per second, so each round is smaller there.
      const ids = items.filter(i => i.type === kind).map(i => i.id), size = kind === 'book' ? 5 : 20;
      for (let at = 0; at < ids.length; at += size) {
        progress('own', t('refetch.pending', { left: left - at }));
        // If a key is missing or a source does not answer, the other types can still be fetched.
        try { found += (await api('POST', '/api/details', { ids: ids.slice(at, at + size) })).found; } catch (x) { problem = x; break; }
      }
      left -= ids.length;
    }
    toast([t('refetch.done', { found, n }), problem && explain(problem)].filter(Boolean).join('. '));
  } finally {
    refetching = false;
    progress('own', null);
    await refreshPosters();
    watchPosters();
  }
});
$('#open-backup').onclick = () => { resetRestore(); $('#backup').showModal(); };
async function previewCopy([file]) {
  resetRestore();
  try {
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw new Problem('error.backupRead'); }
    const found = [];
    // The images are sent separately afterwards.
    for (const [key, p] of Object.entries(data?.posters ?? {})) if (p?.image) {
      found.push({ key, ref: p.ref, data: p.image });
      delete p.image;
    }
    const r = await api('POST', '/api/restore', { copy: data, dry: true });
    images = found;
    copy = data;
    $('#restore-preview').textContent = t('backup.preview', r);
    $('#do-restore').hidden = false;
  } catch (x) { $('#backup .error').textContent = explain(x); }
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
      $('#restore-preview').textContent = t('backup.addingImages', { left: images.length - n });
      await api('POST', '/api/restore/image', image).catch(() => { failed++; });
    }
    if (failed) {
      load();
      resetRestore();
      button.disabled = false;
      $('#restore-preview').textContent = t('backup.done');
      throw new Problem('backup.imagesFailed', { count: failed });
    }
    // Name, theme and icons are filled in by the server.
    location.reload();
  } catch (x) { $('#backup .error').textContent = explain(x); button.disabled = false; }
};

load(true).catch(e => {
  $('#empty').hidden = false;
  $('#empty').replaceChildren(el('p', {}, explain(e)), el('button', { class: 'btn', onclick: () => location.reload() }, t('action.retry')));
});
