// What visitors do is received by consent.js, which only passes it on if they have accepted statistics.
import { lang } from './i18n.js';
import { state } from './state.js';

export const track = (action, name, value) => dispatchEvent(new CustomEvent('track', { detail: [action, name, value] }));

let searchTimer, lastSearch = '';
// Wait until the typing is done, so that each letter does not become a search of its own.
export function trackSearch(countMatches) {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const words = state.search.trim().toLocaleLowerCase(lang);
    if (words.length > 1 && words !== lastSearch) track('search', words, countMatches());
    lastSearch = words;
  }, 1500);
}
