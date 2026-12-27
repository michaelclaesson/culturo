// The rows of the list. The rows on /edit are made in admin/row.js, from the same parts.
import { $, el, svg } from './dom.js';
import { detailOf, formatDate, formatNumber, formatPlayedHours, titleOf, typeName } from './format.js';
import { lang, t } from './i18n.js';
import { STARS, typeIcon } from './icons.js';
import { lookOn } from './look.js';
import { state } from './state.js';

const isFilledIn = value => value != null && value !== '';

export function posterEl(entry) {
  if (entry.poster) return el('img', { class: 'poster', src: `/posters/${entry.poster}`, alt: '', loading: 'lazy', decoding: 'async', width: 72, height: 108 });
  return el('span', { class: 'poster blank', 'aria-hidden': 'true' }, [...titleOf(entry)][0].toLocaleUpperCase(lang));
}

// The stars are cut off where the rating ends. Each star is a fifth of the width.
export function starsShape(rating) {
  const filled = svg('0 0 100 20', STARS, 'on');
  const setRating = value => { filled.style.clipPath = `inset(0 ${100 - (value ?? 0) * 20}% 0 0)`; };
  setRating(rating);
  return { stars: [svg('0 0 100 20', STARS, 'off'), filled], setRating };
}

function ratingEl(rating) {
  if (rating == null) return el('span', { class: 'none' }, t('rating.none'));
  const description = t('rating.of', { rating: formatNumber(rating) });
  return el('span', { class: 'stars', role: 'img', 'aria-label': description, title: description }, ...starsShape(rating).stars);
}

const typeIconEl = entry => el('span', { class: 'type', role: 'img', 'aria-label': typeName(entry), title: typeName(entry) }, typeIcon(entry.type));

export function sourceLinks({ links }, title) {
  return [['imdb', 'IMDb'], ['tmdb', 'TMDB']].filter(([source]) => links?.[source]).map(([source, site]) =>
    el('a', { class: source, href: links[source], target: '_blank', rel: 'noopener', 'aria-label': t('item.linkTo', { title, site }) }, site));
}

// A long comment starts with its first words. The rest is shown on request.
const SHORT_COMMENT = 220;
function commentEl({ comment }, title) {
  if (!comment) return null;
  const onOneLine = comment.replace(/\s+/g, ' ');
  if (onOneLine.length <= SHORT_COMMENT * 1.3) return el('p', { class: 'comment' }, comment);

  const beginning = onOneLine.slice(0, SHORT_COMMENT).replace(/[\s,.;:–-]+\S*$/, '') + '…';
  const text = el('span', {}, beginning);
  const button = el('button', { type: 'button', 'aria-expanded': 'false', 'aria-label': t('comment.moreOf', { title }), onclick: () => {
    const open = button.getAttribute('aria-expanded') !== 'true';
    text.textContent = open ? comment : beginning;
    button.textContent = t(open ? 'comment.less' : 'comment.more');
    button.setAttribute('aria-label', t(open ? 'comment.lessOf' : 'comment.moreOf', { title }));
    button.setAttribute('aria-expanded', String(open));
  } }, t('comment.more'));
  return el('p', { class: 'comment' }, text, ' ', button);
}

// On phones, visitors get the details on lines of their own, so that every row reads the same way. The same width is in style.css.
export const narrowScreen = matchMedia('(max-width: 46rem)');
const usesLines = () => narrowScreen.matches && !state.admin && !document.body.classList.contains('compact');

const gameDetails = entry => entry.type === 'game' ? [entry.platform, entry.minutes && formatPlayedHours(entry.minutes)] : [];

// The other title is shown too, so that both can always be seen.
const hasTwoTitles = entry => entry.titleSv && entry.titleSv !== entry.title;

function detailsOnLines(entry, title, links) {
  const detail = detailOf(entry), season = entry.type === 'series' && detail;
  const otherTitle = hasTwoTitles(entry) && (title === entry.title ? el('span', { lang: 'sv' }, entry.titleSv) : entry.title);
  const tidy = parts => parts.filter(part => isFilledIn(part) && part !== false).map(part => part instanceof Node ? part : String(part));
  let first = tidy([season || entry.creator, entry.released]);
  let second = tidy([otherTitle, season ? entry.creator : detail, ...gameDetails(entry)]);
  if (!first.length) [first, second] = [second, []];

  const withDots = parts => parts.flatMap((part, index) => index ? [' · ', part] : [part]);
  const icon = state.type ? [] : [typeIconEl(entry)];
  return [
    (first.length || icon.length) ? el('p', { class: 'meta' }, ...icon, ...withDots(first)) : null,
    second.length ? el('p', { class: 'meta more' }, ...withDots(second)) : null,
    links.length ? el('p', { class: 'out' }, ...links) : null,
  ];
}

function detailsTogether(entry, title, links, notes) {
  const details = [entry.creator, detailOf(entry), entry.released, ...gameDetails(entry)].filter(isFilledIn).map(value => el('span', {}, String(value)));
  if (hasTwoTitles(entry)) details.unshift(title === entry.title
    ? el('span', { class: 'swedish', lang: 'sv' }, entry.titleSv)
    : el('span', { class: 'original' }, entry.title));
  // The icon is kept together with what comes first, so that it is not left alone on a line when a long title wraps.
  if (!state.type) details.unshift(el('span', {}, typeIconEl(entry), details.shift()));
  if (links.length) details.push(el('span', { class: 'out' }, ...links));
  details.push(...notes.map(note => el('span', { class: 'flag' }, note)));
  return details.length ? el('p', { class: 'meta' }, ...details) : null;
}

// Title, details and comment. Notes are only for the owner.
export function textEl(entry, notes = []) {
  const title = titleOf(entry), links = sourceLinks(entry, title);
  return el('div', { class: 'text' },
    el('h2', { class: 'title' }, entry.url ? el('a', { href: entry.url, target: '_blank', rel: 'noopener' }, title) : title),
    ...(usesLines() ? detailsOnLines(entry, title, links) : [detailsTogether(entry, title, links, notes)]),
    commentEl(entry, title));
}

export const dateEl = entry => el('div', { class: 'date' }, formatDate(entry.date));

// The rating decides how large the title is, with a class for each half star, such as s9 or s9-5.
export const rowClasses = entry => ['row', entry.type, `s${String((entry.rating ?? 0) * 2).replace('.', '-')}`];

export function visitorRow(entry) {
  const classes = [...rowClasses(entry), ...(usesLines() ? ['lines'] : [])];
  return el('li', { class: classes.join(' ') },
    lookOn('showPosters') && posterEl(entry),
    textEl(entry),
    el('div', { class: 'rate' }, ratingEl(entry.rating)),
    dateEl(entry));
}

// Only the start of the list is drawn. The rest is added when nearing the end, so that long lists are quick to switch and search.
const ROWS_AT_A_TIME = 100;
let entries = [], drawnCount = 0, makeRow = visitorRow;
const endOfList = new IntersectionObserver(changes => { if (changes.at(-1).isIntersecting) drawMore(); }, { rootMargin: '1500px 0px' });

function watchEnd() {
  endOfList.disconnect();
  if (drawnCount < entries.length) endOfList.observe($('#list').lastElementChild);
}

export function drawList(newEntries, rowMaker) {
  entries = newEntries;
  makeRow = rowMaker;
  // After a change, as many rows as before are drawn, so that the page does not jump.
  drawnCount = Math.min(entries.length, Math.max(ROWS_AT_A_TIME, drawnCount));
  $('#list').replaceChildren(...entries.slice(0, drawnCount).map(makeRow));
  watchEnd();
}

function drawMore(count = ROWS_AT_A_TIME) {
  const next = entries.slice(drawnCount, drawnCount + count);
  drawnCount += next.length;
  $('#list').classList.remove('fresh');
  $('#list').append(...next.map(makeRow));
  watchEnd();
}

// The next time, the list is drawn from its start again.
export const startListOver = () => { drawnCount = 0; };

addEventListener('beforeprint', () => drawMore(Infinity));
