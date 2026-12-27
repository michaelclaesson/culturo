import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../lib/store.js';
import { Posters, pickMatch, privateAddress } from '../lib/posters.js';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kb-'));
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1000)]);
const film = { type: 'film', title: 'Heat', released: 1995 };
const setup = (items, handler) => {
  const calls = [];
  const p = new Posters(dir(), { token: 't', bookDelay: 0, getItems: () => items,
    fetch: async url => { calls.push(String(url)); return handler(new URL(url)); } });
  return { p, calls };
};
const tmdb = u => u.host === 'image.tmdb.org' ? new Response(jpg)
  : Response.json({ results: [{ title: 'Heat', release_date: '1995-12-15', poster_path: '/heat.jpg' }] });

test('picks the right year, and better no image than the wrong one', () => {
  const r = (title, y, p) => ({ title, release_date: `${y}-01-01`, poster_path: p });
  assert.equal(pickMatch([r('Heat', 2013, '/a.jpg'), r('Heat', 1995, '/b.jpg')], film).poster_path, '/b.jpg');
  assert.equal(pickMatch([r('Heat', 2013, '/a.jpg')], film), null);
  assert.equal(pickMatch([r('Heat', 1997, '/a.jpg')], film).poster_path, '/a.jpg');
  assert.equal(pickMatch([r('Something else', 1996, '/a.jpg')], film), null);
});

test('rewatches share an image and are only looked up once', async () => {
  const { p, calls } = setup([film, { ...film, date: '2024' }], tmdb);
  await p.sync();
  assert.ok(p.fileFor(film));
  assert.equal(calls.length, 2);
  await p.sync();
  assert.equal(calls.length, 2);
});

test('old TMDB images are fetched again, a custom choice is kept', async () => {
  const { p, calls } = setup([film], tmdb);
  await p.choose(film, 'tmdb:/custom.jpg');
  [...p.entries.values()][0].at -= 151 * 864e5;
  calls.length = 0;
  await p.sync();
  assert.deepEqual(calls, ['https://image.tmdb.org/t/p/w185/custom.jpg']);
  assert.equal([...p.entries.values()][0].manual, true);
});

test('temporary errors are not saved as a missing image', async () => {
  const { p } = setup([film], () => new Response('', { status: 503 }));
  await p.sync();
  assert.equal(p.entries.size, 0);
});

test('books: ISBN first, then title with the right author', async () => {
  const book = { type: 'book', title: 'Osebol: en by', creator: 'Marit Kapla', isbn: '123' };
  const { p } = setup([book], u => u.host.startsWith('covers') ? new Response(jpg)
    : Response.json({ docs: u.searchParams.has('isbn') ? [] : u.searchParams.get('title') === 'Osebol'
      ? [{ cover_i: 1, author_name: ['Someone Else'] }, { cover_i: 2, author_name: ['Marit Kapla'] }] : [] }));
  await p.sync();
  assert.equal([...p.entries.values()][0].ref, 'ol:2');
});

test('image links must not point into the home network', async () => {
  const { p, calls } = setup([film], tmdb);
  for (const url of ['https://127.0.0.1/a.jpg', 'https://192.168.1.200/a.jpg', 'https://[::1]/a.jpg', 'http://example.com/a.jpg', 'https://localhost/a.jpg'])
    await assert.rejects(p.choose(film, 'url:' + url));
  assert.equal(calls.length, 0);
  assert.ok(privateAddress('::ffff:10.0.0.1') && privateAddress('fd00::1') && !privateAddress('1.1.1.1') && !privateAddress('2606:4700::1'));
});

test('hidden years never leave the server and cannot be the default', () => {
  const d = dir(), s = new Store(d);
  s.create({ ...film, date: '2024-01-01' });
  s.create({ ...film, title: 'Alien', date: '2025' });
  s.configure({ defaultYear: '2025', hiddenYears: ['2024'] });
  const again = new Store(d);
  assert.deepEqual(again.public().map(i => i.title), ['Alien']);
  assert.deepEqual(again.publicSettings(), { defaultYear: '2025', titleColor: true, titleSize: false, compact: false, swedishTitles: false, showSummary: true, showAdminLink: true, showPosters: true, defaultSort: 'rating', defaultOrder: 'desc', typeOrder: ['film', 'series', 'book', 'game'] });
  s.configure({ defaultYear: '2025', hiddenYears: ['2024'], titleColor: false, titleSize: true, compact: true, swedishTitles: true });
  s.configure({ defaultYear: '2025', hiddenYears: ['2024'] });
  assert.deepEqual(new Store(d).publicSettings(), { defaultYear: '2025', titleColor: false, titleSize: true, compact: true, swedishTitles: true, showSummary: true, showAdminLink: true, showPosters: true, defaultSort: 'rating', defaultOrder: 'desc', typeOrder: ['film', 'series', 'book', 'game'] });
  assert.throws(() => s.configure({ defaultYear: '2025', hiddenYears: [], compact: 'ja' }));
  assert.throws(() => s.configure({ defaultYear: '2025', hiddenYears: [], titleColor: 'no' }));
  assert.throws(() => s.configure({ defaultYear: '2025', hiddenYears: [], swedishTitles: 'ja' }));
  assert.throws(() => s.configure({ defaultYear: '2024', hiddenYears: ['2024'] }));
});

test('books imported while films are being fetched do not have to wait', async () => {
  const items = [film];
  let release;
  const hold = new Promise(r => { release = r; });
  const { p } = setup(items, async u => {
    if (u.host === 'api.themoviedb.org') await hold;
    return u.host === 'openlibrary.org' ? Response.json({ docs: [{ cover_i: 9 }] }) : u.host.startsWith('covers') ? new Response(jpg) : tmdb(u);
  });
  p.sync();
  const book = { type: 'book', title: 'B', creator: 'C D', isbn: '1' };
  items.push(book);
  p.sync();
  await p.lanes.book.running;
  assert.ok(p.fileFor(book));
  assert.equal(p.fileFor(film), null);
  release();
  await p.sync();
  assert.ok(p.fileFor(film));
  assert.equal(p.status().pending, 0);
});

test('restored image choices are fetched again, and the choice of no image is kept', async () => {
  const other = { type: 'film', title: 'Alien', released: 1979 };
  const a = setup([film, other], tmdb);
  await a.p.choose(film, 'tmdb:/custom.jpg');
  await a.p.choose(other, null);
  const b = setup([film, other], tmdb), copy = a.p.backup();
  b.p.check(copy);
  b.p.restore(copy);
  await b.p.sync();
  assert.deepEqual(b.calls, ['https://image.tmdb.org/t/p/w185/custom.jpg']);
  assert.ok(b.p.fileFor(film) && !b.p.fileFor(other));
  assert.deepEqual(b.p.backup(), copy);
});

test('images from custom links are included in the backup, even when the link has stopped working', async () => {
  const a = setup([film], tmdb), ref = 'url:https://example.com/a.jpg', key = 'film|heat|1995|';
  a.p.put(key, { ref, file: a.p.store(ref, jpg), manual: true, at: Date.now() });
  assert.ok(!('image' in a.p.backup()[key]));
  const { image, ...entry } = a.p.backup({ images: true })[key];
  const b = setup([film], () => new Response('', { status: 404 }));
  b.p.restore({ [key]: entry });
  await b.p.sync();
  assert.equal(b.p.fileFor(film), null, 'the link is dead');
  b.p.restoreImage(key, { ref, data: image });
  await b.p.sync();
  assert.deepEqual(fs.readFileSync(path.join(b.p.dir, b.p.fileFor(film))), jpg);
  assert.deepEqual(b.p.backup({ images: true }), a.p.backup({ images: true }));
  for (const bad of [['does not exist', { ref, data: image }], [key, { ref: 'tmdb:/a.jpg', data: image }], [key, { ref, data: 'PHN2Zz4=' }]]) assert.throws(() => b.p.restoreImage(...bad));
});
