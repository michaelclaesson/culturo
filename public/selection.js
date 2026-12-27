// Which entries are shown, and in what order. Does not touch the page, so that it can be tested.
import { TYPES } from './works.js';

export const NO_YEAR = 'none';
export const ALL_YEARS = 'all';

export const yearOf = entry => entry.date ? entry.date.slice(0, 4) : NO_YEAR;
export const isInYear = (entry, year) => year === ALL_YEARS || yearOf(entry) === year;

// The only definition of what visitors may see. The server uses it for everything it sends to them.
export const isPublic = (entry, hiddenYears) => !entry.deleted && !entry.hidden && !!entry.date && !hiddenYears.includes(yearOf(entry));

// The choices under Show on /edit. Deleted entries are only shown when they are asked for.
const STATUS_FILTERS = {
  undated: entry => !entry.date,
  noImage: entry => !entry.poster,
  unrated: entry => entry.rating == null,
  unsure: entry => entry.unsure,
  commented: entry => entry.comment,
  edited: entry => entry.edited,
  hidden: entry => entry.hidden,
};
export const isInBin = (entry, status) => status === 'deleted' ? !!entry.deleted : !entry.deleted;
const hasStatus = (entry, status) => isInBin(entry, status) && (STATUS_FILTERS[status]?.(entry) ?? true);

// The latest first. Entries without a year come last.
export function yearsIn(entries) {
  const years = [...new Set(entries.map(yearOf))].sort().reverse();
  return { dated: years.filter(year => year !== NO_YEAR), hasUndated: years.includes(NO_YEAR) };
}

// The year asked for, if it has entries. Otherwise the one shown first according to the settings, or the latest that is not hidden.
export function chooseYear(requested, { dated, hasUndated }, { defaultYear, hiddenYears = [] }) {
  const exists = year => year === ALL_YEARS || dated.includes(year) || (year === NO_YEAR && hasUndated);
  if (exists(requested)) return requested;
  if (exists(defaultYear)) return defaultYear;
  return dated.find(year => !hiddenYears.includes(year)) ?? dated[0] ?? ALL_YEARS;
}

// The largest text on the page. The server writes it too, so that it does not have to wait for the list.
export function headingFor(year, hasEntries, t) {
  if (!hasEntries) return String(new Date().getFullYear());
  return [ALL_YEARS, NO_YEAR].includes(year) ? t(`years.${year}`) : year;
}

// Visitors only see categories that exist in the chosen year. The search does not count, so the buttons stay still while typing.
export function typesIn(entries, year, order = TYPES) {
  const present = new Set(entries.filter(entry => isInYear(entry, year)).map(entry => entry.type));
  return order.filter(type => present.has(type));
}

// Every word has to be found somewhere in the text of the entry.
export function findEntries(entries, { year, status, search }, { language, searchText }) {
  const words = search.toLocaleLowerCase(language).split(/\s+/).filter(Boolean);
  return entries.filter(entry => {
    if (!hasStatus(entry, status) || !isInYear(entry, year)) return false;
    const text = searchText(entry).toLocaleLowerCase(language);
    return words.every(word => text.includes(word));
  });
}

// What is missing comes last in both directions.
function compareValues(a, b, direction) {
  if (a == null || b == null) return (a == null) - (b == null);
  return a < b ? -direction : a > b ? direction : 0;
}

// Entries with the same rating are shown with the latest first, and those with the same date with the highest rating first.
export function sortEntries(entries, { sort, asc }, compareTitles) {
  const direction = asc ? 1 : -1, other = sort === 'rating' ? 'date' : 'rating';
  return entries.toSorted((a, b) => compareValues(a[sort], b[sort], direction) || compareValues(a[other], b[other], -1) || compareTitles(a, b));
}
