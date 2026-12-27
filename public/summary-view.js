// Draws the year in numbers above the list. The numbers are calculated in summary.js.
import { $, el, svg } from './dom.js';
import { formatDuration, formatNumber, formatPlayedHours, titleOf } from './format.js';
import { lang, t } from './i18n.js';
import { typeIcon } from './icons.js';
import { posterEl } from './list.js';
import { state, typeOrder } from './state.js';
import { highlights, summarize } from './summary.js';

const MAX_FAVOURITES = 4;

// A touch screen cannot hover over a bar. There the number is shown on tap, and disappears on the next tap.
let tappedBar = null;
addEventListener('click', event => {
  const bar = event.target.closest('.bars > span');
  tappedBar?.classList.remove('tip');
  tappedBar = bar === tappedBar ? null : bar;
  tappedBar?.classList.add('tip');
});

// A text where one of the values gets an element of its own, wherever the language places it.
function textWithElement(key, name, element, params = {}) {
  const [before, after = ''] = t(key, { ...params, [name]: '\0' }).split('\0');
  return [before, element, after];
}
const strong = text => el('strong', {}, text);
const section = (title, ...content) => el('section', {}, el('h3', {}, title), ...content);
const knownOf = ({ known, n }) => t('summary.known', { known, n });

function monthNames() {
  const name = (month, style) => new Date(2024, month, 15).toLocaleDateString(lang, { month: style });
  return Array.from({ length: 12 }, (_, month) => ({ short: name(month, 'narrow'), long: name(month, 'long') }));
}

// Each bar has a short name below it, and a long one for screen readers and the box shown when hovering.
function barChart({ values, names, label, isStrong = () => false, showCounts = false }) {
  const highest = Math.max(...values, 1);
  const description = values.map((count, index) => `${names[index].long} ${count}`).join(', ');
  return el('div', { class: showCounts ? 'bars rated' : 'bars', role: 'img', 'aria-label': `${label}: ${description}` }, ...values.map((count, index) => {
    const bar = el('i');
    bar.style.height = `${count / highest * 100}%`;
    return el('span', { class: isStrong(index) ? 'strong' : null },
      el('b', {}, showCounts && el('span', {}, String(count)), bar),
      el('small', {}, names[index].short),
      el('em', {}, `${names[index].long}: ${t('list.count', { n: count })}`));
  }));
}

// The months in small, as a hint of what is inside. The same numbers are described in the full chart.
function monthsPreview({ months, busiest }) {
  const highest = Math.max(...months);
  return el('span', { class: 'preview', 'aria-hidden': 'true' }, highest > 0 && el('span', {}, ...months.map((count, month) => {
    const bar = el('i', { class: busiest.includes(month) ? 'strong' : null });
    bar.style.height = `${count / highest * 100}%`;
    return bar;
  })));
}

const totalText = ({ name, sum }) => name === 'pages' ? formatNumber(sum) : formatPlayedHours(sum);

function highlightEl(highlight, months) {
  switch (highlight.name) {
    case 'fives': return el('span', { class: 'fives' }, ...textWithElement('summary.fives', 'value', strong(String(highlight.n)), { n: highlight.n }));
    case 'average': return el('span', {}, ...textWithElement('summary.average', 'value', strong(formatNumber(Math.round(highlight.value * 10) / 10))));
    case 'month': return el('span', {}, ...textWithElement('summary.mostIn', 'month', strong(months[highlight.month].long)));
    default: {
      const { total } = highlight;
      return el('span', {}, ...textWithElement(`summary.total.${total.name}`, 'value', strong(totalText(total))), total.known < total.n && ` (${knownOf(total)})`);
    }
  }
}

function heading(summary, months) {
  const shown = highlights(summary).map(highlight => highlightEl(highlight, months));
  return [
    el('span', { class: 'intro' },
      el('h2', {}, ...textWithElement('summary.title', 'year', el('span', {}, state.year))),
      shown.length > 0 && el('span', { class: 'highlights' }, ...shown.flatMap((highlight, index) => index ? [' · ', highlight] : [highlight]))),
    monthsPreview(summary),
    el('span', { class: 'chevron' }, svg('0 0 24 24', 'M6 9l6 6 6-6')),
  ];
}

function favouritesSection({ favourites, top }) {
  if (!favourites.length) return null;
  const notShown = favourites.length - MAX_FAVOURITES;
  return el('section', { class: 'favourites' },
    el('h3', {}, top === 5 ? t('summary.favouritesFive') : t('summary.favourites', { rating: formatNumber(top) })),
    el('ul', {},
      ...favourites.slice(0, MAX_FAVOURITES).map(entry => el('li', { class: entry.type, title: titleOf(entry) }, posterEl(entry), el('span', { class: 'sr' }, titleOf(entry)))),
      notShown > 0 && el('li', { class: 'left' }, el('span', { 'aria-hidden': 'true' }, `+${notShown}`), el('span', { class: 'sr' }, t('summary.left', { n: notShown })))));
}

function ratingsSection({ average, ratings, quarters }) {
  if (average == null) return null;
  const ratingOf = bar => (bar + 1) / 2;
  // Quarter ratings are in the same bar as the half below.
  const names = ratings.map((_, bar) => {
    const rating = formatNumber(ratingOf(bar));
    return { short: rating, long: quarters[bar] ? `${rating}–${formatNumber(ratingOf(bar) + .25)}` : rating };
  });
  const firstQuarter = quarters.indexOf(true);
  return section(t('summary.ratings'),
    barChart({ values: ratings, names, label: t('sort.rating'), showCounts: true }),
    firstQuarter >= 0 && el('p', { class: 'hint' }, t('summary.quarters', { rating: formatNumber(ratingOf(firstQuarter) + .25), bar: formatNumber(ratingOf(firstQuarter)) })));
}

function monthsSection({ months: counts, busiest }, months) {
  if (!counts.some(Boolean)) return null;
  const busiestNames = new Intl.ListFormat(lang).format(busiest.map(month => months[month].long));
  return section(busiest.length ? t('summary.busiest', { month: busiestNames }) : t('summary.months'),
    barChart({ values: counts, names: months, label: t('summary.months'), isStrong: month => busiest.includes(month) }));
}

// Tells the owner why the numbers differ from those in the filter. Visitors have no use for it.
function uncertainDatesHint({ unsure: { now, before }, compared }) {
  if (!state.signedIn || (!now && !before)) return null;
  return el('p', { class: 'hint' }, now && before
    ? t('summary.unsureBoth', { now, year: state.year, before, last: compared })
    : t('summary.unsure', { n: now || before, year: now ? state.year : compared }));
}

function typesSection(summary) {
  const { kinds, compared } = summary;
  const changeText = change => change ? t(change > 0 ? 'summary.more' : 'summary.fewer', { n: Math.abs(change) }) : t('summary.same');
  const inOrder = typeOrder().flatMap(type => kinds.filter(kind => kind.type === type));
  return section(compared ? t('summary.compared', { year: compared }) : t('summary.count'),
    el('ul', {}, ...inOrder.map(({ type, n, before }) => el('li', { class: type },
      typeIcon(type), el('span', {}, t(`types.${type}`)), strong(String(n)), compared && el('small', {}, changeText(n - before))))),
    uncertainDatesHint(summary));
}

function totalsSection({ totals }) {
  if (!totals.length) return null;
  return section(t('summary.time'), el('ul', {}, ...totals.map(total => el('li', {},
    el('span', {}, t(`summary.${total.name}`)), strong(totalText(total)), total.known < total.n && el('small', {}, knownOf(total))))));
}

function lengthText(type, value) {
  if (type === 'book') return t('summary.pageCount', { n: value, pages: formatNumber(value) });
  return type === 'film' ? formatDuration(value) : formatPlayedHours(value);
}

function longestSection({ longest }) {
  if (!longest.length) return null;
  return section(t('summary.longest'), el('ul', {}, ...longest.map(({ item: entry, value }) => el('li', { class: entry.type },
    typeIcon(entry.type), el('span', {}, titleOf(entry)), el('small', {}, lengthText(entry.type, value))))));
}

function namesSection({ names }) {
  if (!names.length) return null;
  return section(t('summary.names'), el('ul', {}, ...names.map(({ type, name, n }) => el('li', { class: type }, typeIcon(type), el('span', {}, name), strong(String(n))))));
}

// It is for visitors and follows the chosen type, but is not shown while searching.
export function drawSummary() {
  const box = $('#summary');
  const wanted = state.settings.showSummary !== false && !state.admin && !state.search.trim() && /^\d{4}$/.test(state.year);
  const summary = wanted ? summarize(state.items, state.year, state.type) : null;
  box.hidden = !summary;
  if (!summary) return;
  const months = monthNames();
  box.querySelector('summary').replaceChildren(...heading(summary, months));
  box.querySelector('div').replaceChildren(...[
    favouritesSection(summary), ratingsSection(summary), monthsSection(summary, months), typesSection(summary),
    totalsSection(summary), longestSection(summary), namesSection(summary),
  ].filter(Boolean));
}
