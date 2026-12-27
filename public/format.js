// Puts what is saved about an entry into words, in the visitor's language.
import { lang, t } from './i18n.js';
import { lookOn } from './look.js';
import { ALL_YEARS } from './selection.js';
import { state } from './state.js';

const decimals = new Intl.NumberFormat(lang, { maximumFractionDigits: 2 });
export const formatNumber = number => decimals.format(number);
const withUnit = (number, unit) => new Intl.NumberFormat(lang, { style: 'unit', unit, unitDisplay: 'short' }).format(number);

// The title shown first: the Swedish one if preferred and available, otherwise the original.
export const titleOf = entry => (lookOn('swedishTitles') && entry.titleSv) || entry.title;
export const typeName = entry => t(`type.${entry.type}`);

// Seasons and rewatches from the import are codes. What the user has written is shown as it is.
export function detailOf(entry) {
  const [, code, seasons] = /^@(rewatch|specials|seasons)(?: (.+))?$/.exec(entry.detail ?? '') ?? [];
  if (!code) return entry.detail;
  if (code === 'rewatch' && entry.type === 'game') return t('detail.replay');
  return t(`detail.${code}`, seasons ? { seasons, n: /^\d+$/.test(seasons) ? 1 : 2 } : {});
}

// Playing time is saved in minutes. Whole hours are enough in the list.
export const formatPlayedHours = minutes => minutes < 60 ? withUnit(minutes, 'minute') : withUnit(Math.round(minutes / 60), 'hour');

// The length of a film, such as "3 hr 21 min".
export const formatDuration = minutes => [[Math.floor(minutes / 60), 'hour'], [minutes % 60, 'minute']]
  .filter(([number]) => number).map(([number, unit]) => withUnit(number, unit)).join(' ');

// Only the year is known when the date has four characters. The year is left out when it is the one shown.
export function formatDate(date) {
  if (!date) return t('item.noDate');
  if (date.length === 4) return date;
  return new Date(date + 'T12:00:00').toLocaleDateString(lang, { day: 'numeric', month: 'short', ...(state.year === ALL_YEARS && { year: 'numeric' }) });
}
