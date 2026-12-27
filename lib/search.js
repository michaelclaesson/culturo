import { TYPES, normalizeText } from '../public/works.js';
import { swedishTitle } from './libris.js';
import { coverUrl, readGame } from './igdb.js';
import { InputError } from './errors.js';
import { Problem } from '../public/translate.js';

// Finds works when adding by hand. Saves nothing itself.
const LIBRIS = 'https://libris.kb.se/find.jsonld';
const GOOGLE = 'https://www.googleapis.com/books/v1/volumes';
const MAX_HITS = 20;

const list = v => v == null ? [] : Array.isArray(v) ? v : [v];
const year = v => Number(/^-?\d{4}/.exec(v ?? '')?.[0]) || null;
const idOf = v => String(v?.['@id'] ?? '').split('/').pop();
const most = values => {
  const n = new Map();
  for (const v of values) n.set(v, (n.get(v) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

// The same book can have both ten and thirteen digits. Always compare with thirteen.
export function isbn13(v) {
  const s = String(v ?? '').replace(/[\s-]/g, '').toUpperCase();
  if (/^97[89]\d{10}$/.test(s)) return s;
  if (!/^\d{9}[\dX]$/.test(s)) return null;
  const body = '978' + s.slice(0, 9), sum = [...body].reduce((n, d, i) => n + d * (i % 2 ? 3 : 1), 0);
  return body + (10 - sum % 10) % 10;
}

// "Coma 2019" and "Coma (2019)" are a title and a year. "Blade Runner 2049" is just a title.
export function splitYear(q) {
  const [, title, y] = /^(.+?)\s+\(?(\d{4})\)?$/.exec(q) ?? [];
  return title && y >= 1870 && y <= new Date().getFullYear() + 5 ? { title, year: Number(y) } : null;
}

// Square brackets are the catalogue's own additions, such as "E[dvard]".
const name = a => ([a.givenName, a.familyName].flat().filter(Boolean).join(' ') || String(list(a.name)[0] ?? '')).replace(/[[\]]/g, '').trim();
const mainTitle = o => list(o?.hasTitle).filter(t => !t['@type'] || t['@type'] === 'Title').flatMap(t => list(t.mainTitle))[0];
const tidy = s => String(s ?? '').replace(/\s*(\(svensk utgåva\)|filmutgåva)\s*$/i, '').replace(/[\s.:/]+$/, '').trim();
// Libris may give the original as "三体/Three body (The Three-Body Problem)". Then the one in parentheses counts.
const original = s => tidy(/\(([^()]+)\)\s*$/.exec(s ?? '')?.[1] ?? s);

// An edition in Libris, or null if it lacks a title or author.
export function readLibris(record) {
  const work = list(record.instanceOf)[0], title = tidy(mainTitle(record));
  if (!work || !title) return null;
  const roles = c => list(c.role).map(idOf);
  const people = list(work.contribution).filter(c => roles(c).includes('author') || (c['@type'] === 'PrimaryContribution' && !roles(c).length));
  const authors = [...new Set(people.flatMap(c => list(c.agent)).map(name).filter(Boolean))];
  if (!authors.length) return null;
  const from = list(work.translationOf).map(mainTitle).find(Boolean);
  return {
    title, authors, original: from ? original(from) : null, viaEnglish: !!from && original(from) !== tidy(from),
    translated: !!from || list(work.translationOf).length > 0 || list(work.contribution).some(c => roles(c).includes('translator')),
    swedish: list(work.language).some(l => idOf(l) === 'swe'),
    year: list(record.publication).filter(p => p['@type'] === 'PrimaryPublication').map(p => year(p.year)).find(Boolean) ?? null,
    isbns: list(record.identifiedBy).filter(i => i['@type'] === 'ISBN').flatMap(i => list(i.value)).map(isbn13).filter(Boolean),
    url: String(record['@id'] ?? '').replace(/#it$/, ''),
  };
}

const person = s => normalizeText(s).split(' ').sort().join(' ');
const key = (title, author) => `${normalizeText(title)}|${person(author)}`;

// The editions of a work become one match. Translations belong to the original when Libris states it.
export function groupLibris(records) {
  const editions = records.map(readLibris).filter(Boolean), groups = new Map(), known = new Map();
  for (const e of editions) if (e.original) known.set(key(e.title, e.authors[0]), e.original);
  for (const e of editions) {
    // Not every edition of a translation states the original.
    const title = e.original ?? (e.translated && known.get(key(e.title, e.authors[0]))) ?? null;
    const k = key(title || e.title, e.authors[0]);
    groups.set(k, [...groups.get(k) ?? [], { ...e, original: title || null }]);
  }
  return [...groups.values()].map(all => {
    const originals = all.filter(e => !e.translated), home = originals.some(e => e.swedish);
    const title = most(originals.map(e => e.title)) ?? all[0].original ?? all[0].title;
    const swedish = most(all.filter(e => e.swedish && e.original).map(e => e.title));
    const best = originals[0] ?? all.find(e => e.swedish) ?? all[0];
    const years = originals.filter(e => e.swedish).map(e => e.year).filter(Boolean), printed = all.map(e => e.year).filter(Boolean);
    return {
      title, titleSv: !home && swedish && normalizeText(swedish) !== normalizeText(title) ? swedish : null,
      creator: best.authors.join(', '), home,
      // The year in Libris is that of the edition. Only for Swedish originals does it say anything about the work.
      released: years.length ? Math.min(...years) : null,
      // If the English title is in parentheses, the book was written in another language, and years from other sources are often those of the translation.
      yearless: all.some(e => e.viaEnglish), printed: printed.length ? Math.min(...printed) : null,
      people: [...new Set(all.flatMap(e => e.authors).map(person))], isbns: [...new Set(all.flatMap(e => e.isbns))], isbn: best.isbns[0] ?? null, url: best.url, cover: null,
      names: [...new Set(all.flatMap(e => [e.title, e.original]).filter(Boolean))], editions: all.length, sources: ['libris'],
    };
  });
}

export const readOpenLibrary = d => ({
  title: d.title, titleSv: null, creator: d.author_name?.[0] ?? null, home: false,
  released: Number.isInteger(d.first_publish_year) ? d.first_publish_year : null,
  yearless: false, printed: null, people: (d.author_name ?? []).slice(0, 1).map(person),
  isbns: [...new Set((d.isbn ?? []).map(isbn13).filter(Boolean))], isbn: null,
  url: /^\/works\/OL\d+W$/.test(d.key) ? `https://openlibrary.org${d.key}` : null, cover: d.cover_i > 0 ? d.cover_i : null,
  names: [d.title], editions: d.edition_count ?? 1, sources: ['openLibrary'],
});

// A work cannot have been published after one of its own editions. Then the year is wrong, and is left out.
const safeYear = (released, { yearless, printed }) => released == null || yearless || (printed != null && printed < released) ? null : released;
const earliest = years => years.some(v => v != null) ? Math.min(...years.filter(v => v != null)) : null;

function join(a, b) {
  const largest = source => [a, b].filter(h => h.sources.includes(source)).sort((x, y) => y.editions - x.editions)[0];
  const libris = largest('libris'), open = largest('openLibrary'), first = libris ?? open;
  const yearless = a.yearless || b.yearless, printed = earliest([a.printed, b.printed]);
  const same = open && normalizeText(open.title) === normalizeText(first.title);
  return {
    // Libris writes "The teacher" and Open Library "The Teacher". Swedish titles are most reliable in Libris.
    title: same && !first.home ? open.title : first.title,
    titleSv: a.titleSv ?? b.titleSv, creator: first.creator ?? a.creator ?? b.creator, home: a.home || b.home,
    released: safeYear(earliest([a.released, b.released]), { yearless, printed }), yearless, printed, people: [...new Set([...a.people, ...b.people])],
    isbns: [...new Set([...a.isbns, ...b.isbns])], isbn: libris?.isbn ?? null,
    url: open?.url ?? first.url, cover: a.cover ?? b.cover,
    names: [...new Set([...a.names, ...b.names])], editions: a.editions + b.editions, sources: [...new Set([...a.sources, ...b.sources])],
  };
}

// Merges by ISBN first, otherwise by title and author.
export function mergeBooks(hits) {
  let out = [];
  for (const h of hits) {
    const isbns = new Set(h.isbns), names = new Set(h.names.map(normalizeText));
    const same = o => o.isbns.some(i => isbns.has(i)) || (o.people.some(p => h.people.includes(p)) && o.names.some(n => names.has(normalizeText(n))));
    // One match can tie several earlier ones together.
    const matches = out.filter(same);
    if (!matches.length) { out.push(h); continue; }
    const made = [...matches, h].reduce(join);
    out = out.filter(o => o === matches[0] || !matches.includes(o)).map(o => o === matches[0] ? made : o);
  }
  return out;
}

// What was typed should match title and author. After that, known works with many editions go first.
export function rankBooks(hits, q) {
  const want = normalizeText(q), words = want.split(' '), isbn = isbn13(q);
  const score = h => {
    if (isbn) return h.isbns.includes(isbn) ? 3 : 0;
    const names = h.names.map(normalizeText), text = `${names.join(' ')} ${normalizeText(h.creator)}`.split(' ');
    const exact = names.some(n => n === want || `${n} ${normalizeText(h.creator)}` === want || `${normalizeText(h.creator)} ${n}` === want);
    return exact ? 3 : words.every(w => text.includes(w)) ? 2 : words.every(w => text.some(t => t.startsWith(w))) ? 1 : 0;
  };
  return hits.map(h => ({ h, s: score(h) })).filter(x => x.s).sort((a, b) => b.s - a.s || b.h.editions - a.h.editions).map(x => x.h);
}

// If the search was for a translated title, such as the English one, that is the one wanted. The original is shown below.
// The Swedish one has a field of its own.
function wantedTitle(h, q) {
  const text = normalizeText(q), author = normalizeText(h.creator).split(' ');
  const asked = n => text === n || (text.startsWith(`${n} `) && text.slice(n.length + 1).split(' ').every(w => author.includes(w)));
  if (asked(normalizeText(h.title)) || (h.titleSv && asked(normalizeText(h.titleSv)))) return h;
  const title = h.names.find(n => asked(normalizeText(n)));
  return title ? { ...h, title, original: h.title } : h;
}

const showBook = h => ({
  type: 'book', title: h.title, original: h.original ?? null, titleSv: h.titleSv, creator: h.creator, released: h.released, isbn: h.isbn, url: h.url, cover: h.cover, home: h.home, yearless: h.yearless, printed: h.printed,
  thumb: h.cover ? `https://covers.openlibrary.org/b/id/${h.cover}-M.jpg` : null, sources: h.sources,
});

function showScreen(kind, r) {
  const title = r.title ?? r.name, from = r.original_title ?? r.original_name;
  return {
    type: kind === 'movie' ? 'film' : 'series', ref: `${kind}/${r.id}`, title, original: from && from !== title ? from : null,
    titleSv: r.original_language === 'sv' && from && normalizeText(from) !== normalizeText(title) ? from : null,
    released: year(r.release_date ?? r.first_air_date), creator: null,
    thumb: r.poster_path ? `https://image.tmdb.org/t/p/w185${r.poster_path}` : null,
  };
}

function showGame(r) {
  const { id, cover, ...g } = readGame(r);
  return { type: 'game', ref: `game/${id}`, ...g, original: null, titleSv: null, thumb: cover ? coverUrl(cover) : null };
}

export class Search {
  constructor({ posters, igdb = null, googleKey = null, fetch: f = fetch, timeout = 8000 }) {
    Object.assign(this, { posters, igdb, googleKey, fetch: f, timeout });
  }

  async find(type, q) {
    if (!TYPES.includes(type)) throw new InputError('error.value', { field: 'type' });
    const text = typeof q === 'string' ? q.trim().slice(0, 300) : '';
    if (!normalizeText(text)) throw new InputError('error.query');
    return type === 'book' ? this.books(text) : type === 'game' ? this.games(text) : this.screen(type, text);
  }

  async screen(type, q) {
    if (!this.posters.token) throw new Problem('error.searchToken');
    const kind = type === 'film' ? 'movie' : 'tv', split = splitYear(q);
    const ask = params => this.posters.tmdb(`/search/${kind}`, params).then(d => d?.results ?? []);
    const [all, dated] = await Promise.all([ask({ query: q }),
      split ? ask({ query: split.title, [kind === 'movie' ? 'year' : 'first_air_date_year']: split.year }) : []]);
    // A title that itself ends in a year, such as "Class of 1984", goes first.
    const whole = split ? all.filter(r => normalizeText(r.title ?? r.name) === normalizeText(q)) : [];
    // TMDB also counts festival years. A film from this year can therefore belong to the year that was typed.
    const exact = split ? dated.filter(r => [r.title, r.original_title, r.name, r.original_name].some(t => t && normalizeText(t) === normalizeText(split.title))) : [];
    const hits = new Map([...whole, ...exact, ...dated, ...all].map(r => [r.id, r]));
    return { hits: [...hits.values()].slice(0, MAX_HITS).map(r => showScreen(kind, r)), failed: [] };
  }

  async games(q) {
    if (!this.igdb?.ready) throw new Problem('error.searchIgdb');
    const split = splitYear(q), ask = title => this.igdb.find(title, { editions: false });
    const [all, dated] = await Promise.all([ask(q), split ? ask(split.title) : []]);
    // Same order as for films: the whole title first, then title and year.
    const whole = split ? all.filter(r => normalizeText(r.name) === normalizeText(q)) : [], right = split ? dated.filter(r => readGame(r).released === split.year) : [];
    const exact = right.filter(r => normalizeText(r.name) === normalizeText(split.title));
    const hits = new Map([...whole, ...exact, ...right, ...all, ...dated].filter(r => r.name).map(r => [r.id, r]));
    return { hits: [...hits.values()].slice(0, MAX_HITS).map(showGame), failed: [] };
  }

  // The sources are asked at the same time. One that does not answer is mentioned, but does not stop the others.
  async books(q) {
    const isbn = isbn13(q);
    const jobs = {
      openLibrary: this.openLibrary(isbn ? { isbn } : { q }),
      libris: this.libris({ q: isbn ?? q, _limit: '60' }),
      ...(this.googleKey && { google: this.google(isbn ? `isbn:${isbn}` : q) }),
    };
    const names = Object.keys(jobs), done = await Promise.allSettled(Object.values(jobs)), found = {}, failed = [];
    for (const [n, r] of done.entries()) {
      if (r.status === 'fulfilled') { found[names[n]] = r.value; continue; }
      failed.push(names[n]);
      console.error(`${names[n]}: ${r.reason?.message}`);
    }
    if (failed.length === names.length) throw new Problem('error.searchBooks');
    const hits = rankBooks(mergeBooks([...groupLibris(found.libris ?? []), ...(found.openLibrary ?? []).map(readOpenLibrary)]), q);
    // Google does not allow the matches to be changed, reordered or mixed with those of others.
    return { hits: hits.slice(0, MAX_HITS).map(h => showBook(wantedTitle(h, q))), google: found.google ?? [], failed };
  }

  openLibrary(params) {
    return this.posters.books({ fields: 'key,title,author_name,cover_i,first_publish_year,isbn,edition_count', limit: '20', ...params }, { covers: false, timeout: this.timeout });
  }

  async json(url, headers = {}) {
    const res = await this.fetch(url, { headers, signal: AbortSignal.timeout(this.timeout) });
    if (!res.ok) throw new Error(`Status ${res.status}`);
    return res.json();
  }

  async libris(params) {
    return list((await this.json(`${LIBRIS}?${new URLSearchParams({ '@type': 'Instance', ...params })}`)).items);
  }

  async google(q) {
    // The key is sent as a header, so that it never ends up in a URL or a log.
    const data = await this.json(`${GOOGLE}?${new URLSearchParams({ q, printType: 'books', maxResults: '10' })}`, { 'X-Goog-Api-Key': this.googleKey });
    const link = v => /^https?:\/\/(books|play)\.google\.[a-z.]+\//.test(v ?? '') ? v.replace(/^http:/, 'https:') : null;
    return list(data.items).filter(b => b.volumeInfo?.title).map(({ volumeInfo: v }) => ({
      type: 'book', google: true, title: v.title, creator: list(v.authors).join(', ') || null,
      // The year is that of the edition, so it is shown but not filled in as the year of the work.
      released: null, edition: year(v.publishedDate),
      isbn: list(v.industryIdentifiers).map(i => isbn13(i.identifier)).find(Boolean) ?? null,
      url: link(v.canonicalVolumeLink) ?? link(v.infoLink), thumb: link(v.imageLinks?.thumbnail), cover: null, titleSv: null, home: false,
    }));
  }

  // What the search did not give, for the chosen match.
  async details(hit, { swedish = false } = {}) {
    if (hit?.type === 'film' || hit?.type === 'series') return this.screenDetails(hit.ref);
    // The match from IGDB already has everything.
    if (hit?.type === 'game') return { fields: {}, links: null, partial: false };
    const text = (v, max) => typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null;
    const title = text(hit?.title, 500), creator = text(hit?.creator, 300);
    if (hit?.type !== 'book' || !title) throw new InputError('error.value', { field: 'hit' });
    return this.bookDetails({ title, creator, isbn: isbn13(hit.isbn), titleSv: text(hit.titleSv, 500), home: hit.home === true, yearless: hit.yearless === true, printed: Number.isInteger(hit.printed) ? hit.printed : null,
      released: Number.isInteger(hit.released) ? hit.released : null, cover: Number.isInteger(hit.cover) ? hit.cover : null }, swedish);
  }

  async screenDetails(ref) {
    const [, kind, id] = /^(movie|tv)\/([1-9]\d{0,9})$/.exec(ref) ?? [];
    if (!kind) throw new InputError('error.value', { field: 'ref' });
    const d = await this.posters.tmdb(`/${kind}/${id}`, { append_to_response: kind === 'movie' ? 'credits,external_ids' : 'external_ids' });
    if (!d) throw new InputError('error.hitGone');
    const people = kind === 'movie' ? list(d.credits?.crew).filter(c => c.job === 'Director') : list(d.created_by);
    const creator = [...new Set(people.map(p => p.name).filter(Boolean))].join(', '), imdb = d.external_ids?.imdb_id;
    return { fields: { creator: creator && creator.length <= 300 ? creator : null },
      links: { tmdb: `https://www.themoviedb.org/${ref}`, imdb: /^tt\d+$/.test(imdb) ? `https://www.imdb.com/title/${imdb}/` : null }, partial: false };
  }

  async bookDetails(book, swedish) {
    const fields = {}, sameAuthor = h => book.creator && h.creator && normalizeText(h.creator).split(' ').some(w => w.length > 2 && normalizeText(book.creator).split(' ').includes(w));
    const open = async () => {
      if ((book.released != null || book.yearless) && book.cover) return;
      const wanted = h => normalizeText(h.title) === normalizeText(book.title) && sameAuthor(h);
      const byTitle = book.creator ? (await this.openLibrary({ title: book.title, author: book.creator })).map(readOpenLibrary).filter(wanted) : [];
      const found = byTitle.length || !book.isbn ? byTitle : (await this.openLibrary({ isbn: book.isbn })).map(readOpenLibrary).filter(wanted);
      const years = found.map(h => h.released).filter(v => v != null), best = found.sort((a, b) => b.editions - a.editions)[0];
      if (book.released == null) fields.released = safeYear(earliest(years), book);
      if (!book.cover) fields.cover = found.find(h => h.cover)?.cover ?? null;
      if (best && !book.home) fields.title = best.title;
      if (best?.url) fields.openUrl = best.url;
    };
    // The search may have given only a later edition of a Swedish book. Ask for the oldest.
    const oldest = async () => {
      if (!book.home || !book.creator) return;
      const records = await this.libris({ q: `${book.title} ${book.creator}`, 'instanceOf.language.@id': 'https://id.kb.se/language/swe', _sort: 'publication.year', _limit: '40' });
      const years = records.map(readLibris).filter(e => e && !e.translated && e.year && normalizeText(e.title) === normalizeText(book.title) && e.authors.some(a => book.creator.includes(a))).map(e => e.year);
      if (years.length) fields.first = Math.min(...years);
    };
    const translated = async () => {
      if (!swedish || book.titleSv || book.home || !book.creator) return;
      const titleSv = await swedishTitle({ title: book.title, creator: book.creator }, this.fetch);
      if (titleSv) fields.titleSv = titleSv;
    };
    const done = await Promise.allSettled([open(), oldest(), translated()]);
    for (const r of done) if (r.status === 'rejected') console.error('details:', r.reason?.message);
    const { first = null, openUrl, ...rest } = fields, known = book.released ?? rest.released ?? null;
    // A year either way is usually an advance excerpt or a wrong date, so what is already known applies.
    const released = known == null || (first != null && first < known - 1) ? first : known;
    return { fields: { ...rest, released, ...(openUrl && { url: openUrl }) }, links: null, partial: done.some(r => r.status === 'rejected') };
  }
}
