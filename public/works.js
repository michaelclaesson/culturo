// What makes two entries the same work. Used both by the server and in the browser, so that they always agree.
export const TYPES = ['film', 'series', 'book', 'game'];

// Accents, capitals and punctuation are written differently by each source.
export const normalizeText = text => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Only films and series are on TMDB. Books and games have their own sources, and must never be looked up there.
export const isOnTmdb = entry => entry.type === 'film' || entry.type === 'series';

// The match on TMDB or IGDB that was chosen for the entry, such as "movie/949". The type may have been changed since, and then it no longer applies.
export function chosenMatch(entry) {
  if (!entry.ref) return null;
  const isGame = entry.ref.startsWith('game/');
  const fitsType = entry.type === 'game' ? isGame : isOnTmdb(entry) && !isGame;
  return fitsType ? entry.ref : null;
}

// A game can be an original on one platform and a remake on another, so the platform is included.
export function titleKey(entry) {
  const maker = entry.type === 'book' ? entry.creator : entry.type === 'game' ? entry.platform : '';
  return [entry.type, normalizeText(entry.title), entry.released ?? '', normalizeText(maker)].join('|');
}

// The same work shares an image, so a rewatch is not looked up twice.
// A chosen match decides, since two films can have the same title and year.
export const workKey = entry => chosenMatch(entry) ? `ref|${entry.ref}` : titleKey(entry);

const namesOf = work => [work.title, work.titleSv, work.original].map(normalizeText).filter(Boolean);

// Entries that already exist for the same work. If both have an id on TMDB or IGDB, that decides, otherwise title, year and, for books, author.
export function findSameWork(entries, work) {
  const names = namesOf(work);
  if (!names.length) return [];
  const authorNames = new Set(normalizeText(work.creator).split(' ').filter(name => name.length > 2));
  return entries.filter(entry => {
    if (entry.deleted || entry.type !== work.type) return false;
    if (entry.type === 'game' && work.ref && entry.ref) return entry.ref === work.ref;
    if (work.ref && entry.links?.tmdb) return entry.links.tmdb.endsWith(`.org/${work.ref}`);
    if (!namesOf(entry).some(name => names.includes(name))) return false;
    if (entry.type === 'book') return !authorNames.size || !entry.creator || normalizeText(entry.creator).split(' ').some(name => authorNames.has(name));
    return !work.released || !entry.released || Math.abs(work.released - entry.released) <= 1;
  });
}
