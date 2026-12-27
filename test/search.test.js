import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Posters } from '../lib/posters.js';
import { workKey } from '../public/works.js';
import { Search, isbn13, splitYear } from '../lib/search.js';
import { Store } from '../lib/store.js';
import { createApp } from '../server.js';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'search-'));
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1000)]);
const down = () => new Response('', { status: 503 });
const setup = (handler, { token = 't', googleKey } = {}) => {
  const calls = [], f = async (url, o) => { calls.push({ url: new URL(url), headers: o?.headers ?? {} }); return handler(new URL(url)); };
  const posters = new Posters(dir(), { token, bookDelay: 0, getItems: () => [], fetch: f });
  return { search: new Search({ posters, googleKey, fetch: f }), calls };
};
const agent = (full, role) => ({ '@type': role === 'author' ? 'PrimaryContribution' : 'Contribution', role: [{ '@id': `https://id.kb.se/relator/${role}` }],
  agent: { givenName: full.split(' ').slice(0, -1).join(' '), familyName: full.split(' ').at(-1) } });
const edition = (title, author, { isbn, year, language = 'swe', from, translator } = {}) => ({
  '@id': `https://libris.kb.se/${title.replace(/\W/g, '')}${year}#it`, hasTitle: [{ '@type': 'Title', mainTitle: title }],
  ...(isbn && { identifiedBy: [{ '@type': 'ISBN', value: isbn }] }), publication: [{ '@type': 'PrimaryPublication', year: String(year) }],
  instanceOf: { language: [{ '@id': `https://id.kb.se/language/${language}` }], contribution: [...(author ? [agent(author, 'author')] : []), ...(translator ? [agent(translator, 'translator')] : [])],
    ...(from && { translationOf: [{ hasTitle: [{ '@type': 'Title', mainTitle: from }] }] }) } });
const books = (docs, items, google) => u => u.host === 'openlibrary.org' ? docs === down ? down() : Response.json({ docs })
  : u.host === 'libris.kb.se' ? items === down ? down() : Response.json({ items })
  : u.host === 'www.googleapis.com' ? google === down ? down() : Response.json({ items: google }) : down();
const osebol = { key: '/works/OL27091400W', title: 'Osebol', author_name: ['Marit Kapla'], cover_i: 12587785, first_publish_year: 2019, edition_count: 6, isbn: ['9789188035301'] };

test('ten-digit ISBNs are converted, and years are separated from the title', () => {
  assert.equal(isbn13('91-1301408-0'), '9789113014081');
  assert.equal(isbn13('080442957X'), '9780804429573');
  assert.equal(isbn13('Osebol'), null);
  assert.deepEqual(splitYear('Coma (2019)'), { title: 'Coma', year: 2019 });
  assert.deepEqual([splitYear('1984'), splitYear('Blade Runner 2049'), splitYear('Heat')], [null, null, null]);
});

test('films: several with the same name and year can be told apart', async () => {
  const r = (id, year, extra) => ({ id, title: 'Coma', original_title: 'Coma', release_date: `${year}-05-01`, ...extra });
  const { search, calls } = setup(u => Response.json({ results: u.searchParams.has('year') ? [r(1409360, 2019, { poster_path: '/a.jpg' }), r(1197934, 2019)] : [{ ...r(5, 1978), title: 'Coma 2019 and more' }] }));
  const { hits } = await search.find('film', 'Coma 2019');
  assert.deepEqual(hits.map(h => [h.ref, h.released]), [['movie/1409360', 2019], ['movie/1197934', 2019], ['movie/5', 1978]]);
  assert.equal(hits[0].thumb, 'https://image.tmdb.org/t/p/w185/a.jpg');
  assert.deepEqual(calls.map(c => c.url.searchParams.get('query')).sort(), ['Coma', 'Coma 2019']);
});

test('films and series: director, creator and links are fetched when the match is chosen', async () => {
  const { search } = setup(u => Response.json(u.pathname === '/3/search/tv' ? { results: [{ id: 45016, name: 'The Bridge', original_name: 'Bron/Broen', original_language: 'sv', first_air_date: '2011-09-21' }] }
    : u.pathname === '/3/tv/45016' ? { created_by: [{ name: 'Hans Rosenfeldt' }], external_ids: { imdb_id: 'tt1733785' } }
    : { credits: { crew: [{ job: 'Producer', name: 'P' }, { job: 'Director', name: 'A' }, { job: 'Director', name: 'B' }] }, external_ids: { imdb_id: null } }));
  const [bron] = (await search.find('series', 'Bron')).hits;
  assert.deepEqual([bron.title, bron.titleSv, bron.released, bron.ref], ['The Bridge', 'Bron/Broen', 2011, 'tv/45016']);
  assert.deepEqual(await search.details(bron), { fields: { creator: 'Hans Rosenfeldt' }, links: { tmdb: 'https://www.themoviedb.org/tv/45016', imdb: 'https://www.imdb.com/title/tt1733785/' }, partial: false });
  const film = await search.details({ type: 'film', ref: 'movie/1' });
  assert.deepEqual([film.fields.creator, film.links.imdb], ['A, B', null]);
  for (const ref of ['movie/1/../../account', 'person/1', null]) await assert.rejects(search.details({ type: 'film', ref }));
});

test('books: the same work from both sources becomes one match', async () => {
  const { search } = setup(books([osebol], [
    edition('Osebol', 'Marit Kapla', { isbn: '9789188035318', year: 2019 }), edition('Osebol', 'Marit Kapla', { isbn: '9788366257160', year: 2024, language: 'pol', from: 'Osebol', translator: 'J C' }),
    edition('Rec. Marit Kaplas Osebol', null, { year: 2023 })]));
  const { hits, failed } = await search.find('book', 'Osebol');
  assert.equal(hits.length, 1);
  assert.deepEqual([hits[0].title, hits[0].titleSv, hits[0].creator, hits[0].released, hits[0].cover, hits[0].url], ['Osebol', null, 'Marit Kapla', 2019, 12587785, 'https://openlibrary.org/works/OL27091400W']);
  assert.deepEqual([hits[0].sources, failed], [['libris', 'openLibrary'], []]);
});

test('books: ISBN goes before title, and one match can tie several together', async () => {
  const { search } = setup(books([
    { key: '/works/OL1W', title: 'Good Omens', author_name: ['Neil Gaiman'], first_publish_year: 1990, isbn: ['9780061735813', '9780552171892'], edition_count: 90 },
    { key: '/works/OL2W', title: 'Good Omens', author_name: ['Dirk Maggs'], first_publish_year: 2015, isbn: [], edition_count: 1 }],
  [edition('Good omens', 'Neil Gaiman', { isbn: '9780061735813', year: 2006, language: 'eng' }), edition('Good omens', 'Terry Pratchett', { isbn: '9780552171892', year: 2014, language: 'eng' })]));
  const { hits } = await search.find('book', 'Good Omens');
  assert.deepEqual(hits.map(h => [h.title, h.released]), [['Good Omens', 1990], ['Good Omens', 2015]]);
});

test('books: Swedish title from Libris, and the original as title', async () => {
  const { search } = setup(books([], [edition('Läraren', 'Freida McFadden', { year: 2025, from: 'The teacher', translator: 'S S' }),
    // Not every edition states the original.
    edition('Läraren', 'Freida McFadden', { year: 2026, translator: 'S S' })]));
  const { hits } = await search.find('book', 'Läraren McFadden');
  assert.deepEqual(hits.map(h => [h.title, h.titleSv, h.released]), [['The teacher', 'Läraren', null]]);
});

test('books: the English title applies when that was searched for, otherwise the original', async () => {
  const { search } = setup(books([{ key: '/works/OL1W', title: 'The Three-Body Problem', author_name: ['Cixin Liu'], first_publish_year: 2008, isbn: ['9780765377067'], edition_count: 30 }],
    [edition('Trekropparsproblemet', 'Cixin Liu', { isbn: '9789189516373', year: 2017, from: 'San ti', translator: 'X Y' }), edition('The three-body problem', 'Cixin Liu', { isbn: '9780765377067', year: 2014, language: 'eng', from: 'San ti', translator: 'X Y' })]));
  const names = async q => (await search.find('book', q)).hits.map(h => [h.title, h.original, h.titleSv, h.released]);
  assert.deepEqual(await names('The Three-Body Problem Liu'), [['The three-body problem', 'San ti', 'Trekropparsproblemet', 2008]]);
  assert.deepEqual(await names('Trekropparsproblemet'), [['San ti', null, 'Trekropparsproblemet', 2008]]);
});

test('books: better no year than that of the translation', async () => {
  const doc = (title, author, year, isbn) => ({ key: '/works/OL1W', title, author_name: [author], first_publish_year: year, isbn: [isbn], edition_count: 2 });
  let { search } = setup(books([doc('Brott och straff', 'Fjodor Dostojevskij', 1980, '9789100808020')],
    [edition('Brott och straff', 'Fjodor Dostojevskij', { isbn: '9789100808020', year: 1946, from: 'Prestuplenie i nakazanie', translator: 'X Y' })]));
  assert.equal((await search.find('book', 'Brott och straff')).hits[0].released, null);
  ({ search } = setup(books([doc('The Three-Body Problem', 'Cixin Liu', 2016, '1')],
    [edition('Trekropparsproblemet', 'Cixin Liu', { year: 2017, from: '三体/Three body (The Three-Body Problem)', translator: 'X Y' })])));
  const [hit] = (await search.find('book', 'Trekropparsproblemet')).hits;
  assert.deepEqual([hit.title, hit.released, (await search.details(hit)).fields.released], ['The Three-Body Problem', null, null]);
});

test('a source that is down does not stop the others', async t => {
  t.mock.method(console, 'error', () => {});
  const libris = [edition('Osebol', 'Marit Kapla', { year: 2019 })];
  for (const [docs, items, failed] of [[down, libris, ['openLibrary']], [[osebol], down, ['libris']]]) {
    const r = await setup(books(docs, items)).search.find('book', 'Osebol');
    assert.deepEqual([r.hits.length, r.failed], [1, failed]);
  }
  await assert.rejects(setup(books(down, down)).search.find('book', 'Osebol'), { key: 'error.searchBooks' });
  const { search } = setup(books(down, down));
  assert.equal((await search.details({ type: 'book', title: 'Osebol', creator: 'Marit Kapla' })).partial, true);
  await assert.rejects(setup(down, { token: '' }).search.find('film', 'Heat'), { key: 'error.searchToken' });
  await assert.rejects(search.find('book', ' ?! '), { key: 'error.query' });
});

test('Google Books: only with a key, separately, in its own order, and the key is never in a URL', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const g = (title, extra) => ({ volumeInfo: { title, authors: ['Marit Kapla'], publishedDate: '2021-10-07', infoLink: 'http://books.google.com/books?id=1', imageLinks: { thumbnail: 'http://books.google.com/content?id=1' }, ...extra } });
  const without = setup(books([osebol], []));
  await without.search.find('book', 'Osebol');
  assert.ok(!without.calls.some(c => c.url.host.includes('google')));
  const { search, calls } = setup(books([osebol], [], [g('Zebra'), g('Osebol', { imageLinks: { thumbnail: 'https://evil.example/a.png' }, infoLink: 'javascript:alert(1)' })]), { googleKey: 'secret' });
  const r = await search.find('book', 'Osebol');
  assert.deepEqual([r.hits.length, r.google.map(h => h.title)], [1, ['Zebra', 'Osebol']]);
  assert.deepEqual([r.google[0].url, r.google[0].thumb, r.google[0].released, r.google[0].edition], ['https://books.google.com/books?id=1', 'https://books.google.com/content?id=1', null, 2021]);
  assert.deepEqual([r.google[1].url, r.google[1].thumb], [null, null]);
  assert.ok(calls.some(c => c.headers['X-Goog-Api-Key'] === 'secret') && !calls.some(c => c.url.href.includes('secret')) && !JSON.stringify(r).includes('secret'));
  const bad = await setup(books([osebol], [], down), { googleKey: 'secret' }).search.find('book', 'Osebol');
  assert.deepEqual([bad.hits.length, bad.failed], [1, ['google']]);
  assert.ok(!JSON.stringify(log.mock.calls.map(c => c.arguments)).includes('secret'));
});

test('the chosen match decides the key, but older entries keep theirs', () => {
  const coma = { type: 'film', title: 'Coma', released: 2019 };
  assert.equal(workKey(coma), 'film|coma|2019|');
  assert.equal(workKey({ ...coma, type: 'series', tmdb: 5 }), 'series|coma|2019|');
  assert.notEqual(workKey({ ...coma, ref: 'movie/1409360' }), workKey({ ...coma, ref: 'movie/1197934' }));
  assert.equal(workKey({ type: 'book', title: 'A', ref: 'movie/1' }), 'book|a||');
});

test('the server: a chosen match gives the right image and link, also after a backup, and keys never reach the browser', async t => {
  const calls = [], work = { 1409360: ['/su.jpg', 'tt7399742'], 1197934: ['/danya.jpg', 'tt29674516'] };
  const answer = async url => {
    const u = new URL(url), id = /\/movie\/(\d+)/.exec(u.pathname)?.[1];
    calls.push(u.pathname);
    if (u.host === 'image.tmdb.org' || u.host === 'covers.openlibrary.org') return new Response(Buffer.concat([jpg, Buffer.from(u.pathname)]));
    if (u.pathname.endsWith('/external_ids')) return Response.json({ imdb_id: work[id][1] });
    if (id) return Response.json({ poster_path: work[id][0] });
    return Response.json({ results: [] });
  };
  const start = async () => {
    const app = createApp({ dataDir: dir(), password: 'a-long-password', googleKey: 'secret-google', posterOptions: { token: 'secret-tmdb', bookDelay: 0, fetch: answer } });
    await new Promise(r => app.listen(0, '127.0.0.1', r));
    t.after(() => { app.close(); app.closeAllConnections(); });
    let cookie = '';
    const call = async (method, url, body) => {
      const res = await fetch(`http://127.0.0.1:${app.address().port}${url}`, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
      cookie ||= res.headers.get('set-cookie')?.split(';')[0] ?? '';
      const text = await res.text();
      assert.ok(!text.includes('secret'));
      return { status: res.status, csp: res.headers.get('content-security-policy'), data: url.startsWith('/api') ? JSON.parse(text) : text };
    };
    const ready = async () => { for (let n = 0; n < 200; n++) { const { data } = await call('GET', '/api/posters'); if (!data.pending && !data.links) return; await new Promise(r => setTimeout(r, 5)); } assert.fail('never finished'); };
    return { call, ready };
  };
  const a = await start();
  for (const u of ['/api/search', '/api/search/details']) assert.equal((await a.call('POST', u, { type: 'film', q: 'Coma' })).status, 401);
  const open = await a.call('GET', '/');
  assert.ok(!open.data.includes('poweredby') && !open.csp.includes('google') && open.csp.includes("img-src 'self';"));
  await a.call('POST', '/api/login', { password: 'a-long-password' });
  assert.ok((await a.call('GET', '/edit')).csp.includes('https://books.google.com'));
  const coma = { type: 'film', title: 'Coma', released: 2019, date: '2024-01-01' };
  for (const id of [1409360, 1197934]) assert.equal((await a.call('POST', '/api/items', { ...coma, ref: `movie/${id}` })).status, 201);
  assert.equal((await a.call('POST', '/api/items', { ...coma, ref: 'movie/../x' })).status, 400);
  const book = { type: 'book', title: 'Osebol', creator: 'Marit Kapla', date: '2024-01-01' };
  await a.call('POST', '/api/items', { ...book, poster: 'ol:12587785' });
  await a.call('POST', '/api/items', { ...book, title: 'Other', poster: 'url:https://example.com/a.jpg' });
  await a.ready();
  assert.ok(calls.includes('/b/id/12587785-M.jpg') && !calls.includes('/3/search/movie'));
  const seen = async s => (await s.call('GET', '/api/items?edit')).data.items.map(i => [i.title, i.ref, i.links?.imdb, i.poster]);
  const before = await seen(a);
  assert.deepEqual(before.slice(0, 2).map(i => i[2]), ['https://www.imdb.com/title/tt7399742/', 'https://www.imdb.com/title/tt29674516/']);
  assert.equal(new Set(before.map(i => i[3])).size, 4, 'custom images, and none for the book without a cover');

  const b = await start();
  await b.call('POST', '/api/login', { password: 'a-long-password' });
  assert.equal((await b.call('POST', '/api/restore', { copy: (await a.call('GET', '/api/backup')).data })).status, 200);
  await b.ready();
  assert.deepEqual(await seen(b), before);
});

test('the link to a work can be removed, and entries without one look as before', () => {
  const d = dir(), s = new Store(d), plain = s.create({ type: 'film', title: 'Heat' }), made = s.create({ type: 'film', title: 'Coma', ref: 'movie/1' });
  assert.ok(!('ref' in plain));
  assert.equal(made.ref, 'movie/1');
  assert.equal(s.update([made.id], { set: { ref: null } })[0].ref, null);
  assert.equal(workKey(new Store(d).view(made.id)), 'film|coma||');
  assert.ok(s.public().every(i => !('ref' in i)));
});

test('a rewatch from the search gets the custom image already chosen', () => {
  const heat = { type: 'film', title: 'Heat', released: 1995 }, p = new Posters(dir(), { getItems: () => [] });
  p.put(workKey(heat), { ref: 'url:https://example.com/a.jpg', file: 'a.jpg', manual: true, at: 1 });
  p.inherit({ ...heat, ref: 'movie/949' });
  assert.equal(p.fileFor({ ...heat, ref: 'movie/949' }), 'a.jpg');
});
