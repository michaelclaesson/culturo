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

test('väljer rätt årgång och hellre ingen bild än fel', () => {
  const r = (title, y, p) => ({ title, release_date: `${y}-01-01`, poster_path: p });
  assert.equal(pickMatch([r('Heat', 2013, '/a.jpg'), r('Heat', 1995, '/b.jpg')], film).poster_path, '/b.jpg');
  assert.equal(pickMatch([r('Heat', 2013, '/a.jpg')], film), null);
  assert.equal(pickMatch([r('Heat', 1997, '/a.jpg')], film).poster_path, '/a.jpg');
  assert.equal(pickMatch([r('Något annat', 1996, '/a.jpg')], film), null);
});

test('omtittar delar bild och slås bara upp en gång', async () => {
  const { p, calls } = setup([film, { ...film, date: '2024' }], tmdb);
  await p.sync();
  assert.ok(p.fileFor(film));
  assert.equal(calls.length, 2);
  await p.sync();
  assert.equal(calls.length, 2);
});

test('gamla TMDB-bilder hämtas om, eget val ligger kvar', async () => {
  const { p, calls } = setup([film], tmdb);
  await p.choose(film, 'tmdb:/egen.jpg');
  [...p.entries.values()][0].at -= 151 * 864e5;
  calls.length = 0;
  await p.sync();
  assert.deepEqual(calls, ['https://image.tmdb.org/t/p/w185/egen.jpg']);
  assert.equal([...p.entries.values()][0].manual, true);
});

test('tillfälliga fel sparas inte som att bild saknas', async () => {
  const { p } = setup([film], () => new Response('', { status: 503 }));
  await p.sync();
  assert.equal(p.entries.size, 0);
});

test('bok: ISBN först, sedan titel med rätt författare', async () => {
  const book = { type: 'book', title: 'Osebol: en by', creator: 'Marit Kapla', isbn: '123' };
  const { p } = setup([book], u => u.host.startsWith('covers') ? new Response(jpg)
    : Response.json({ docs: u.searchParams.has('isbn') ? [] : u.searchParams.get('title') === 'Osebol'
      ? [{ cover_i: 1, author_name: ['Någon Annan'] }, { cover_i: 2, author_name: ['Marit Kapla'] }] : [] }));
  await p.sync();
  assert.equal([...p.entries.values()][0].ref, 'ol:2');
});

test('bildlänkar får inte peka in i hemmanätet', async () => {
  const { p, calls } = setup([film], tmdb);
  for (const url of ['https://127.0.0.1/a.jpg', 'https://192.168.1.200/a.jpg', 'https://[::1]/a.jpg', 'http://example.com/a.jpg', 'https://localhost/a.jpg'])
    await assert.rejects(p.choose(film, 'url:' + url));
  assert.equal(calls.length, 0);
  assert.ok(privateAddress('::ffff:10.0.0.1') && privateAddress('fd00::1') && !privateAddress('1.1.1.1') && !privateAddress('2606:4700::1'));
});

test('dolda år lämnar aldrig servern och kan inte vara standard', () => {
  const d = dir(), s = new Store(d);
  s.create({ ...film, date: '2024-01-01' });
  s.create({ ...film, title: 'Alien', date: '2025' });
  s.configure({ defaultYear: '2025', hiddenYears: ['2024'] });
  const again = new Store(d);
  assert.deepEqual(again.public().map(i => i.title), ['Alien']);
  assert.deepEqual(again.publicSettings(), { defaultYear: '2025', titleColor: true, titleSize: true, compact: false, swedishTitles: false });
  s.configure({ defaultYear: '2025', hiddenYears: ['2024'], titleColor: false, titleSize: false, compact: true, swedishTitles: true });
  s.configure({ defaultYear: '2025', hiddenYears: ['2024'] });
  assert.deepEqual(new Store(d).publicSettings(), { defaultYear: '2025', titleColor: false, titleSize: false, compact: true, swedishTitles: true });
  assert.throws(() => s.configure({ defaultYear: '2025', hiddenYears: [], compact: 'ja' }));
  assert.throws(() => s.configure({ defaultYear: '2025', hiddenYears: [], titleColor: 'nej' }));
  assert.throws(() => s.configure({ defaultYear: '2025', hiddenYears: [], swedishTitles: 'ja' }));
  assert.throws(() => s.configure({ defaultYear: '2024', hiddenYears: ['2024'] }));
});

test('böcker som läses in medan filmer hämtas behöver inte vänta', async () => {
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

test('återställda bildval hämtas om, och valet att inte ha någon bild ligger kvar', async () => {
  const other = { type: 'film', title: 'Alien', released: 1979 };
  const a = setup([film, other], tmdb);
  await a.p.choose(film, 'tmdb:/egen.jpg');
  await a.p.choose(other, null);
  const b = setup([film, other], tmdb), copy = a.p.backup();
  b.p.check(copy);
  b.p.restore(copy);
  await b.p.sync();
  assert.deepEqual(b.calls, ['https://image.tmdb.org/t/p/w185/egen.jpg']);
  assert.ok(b.p.fileFor(film) && !b.p.fileFor(other));
  assert.deepEqual(b.p.backup(), copy);
});

test('bilder från egna länkar följer med i kopian, även när länken har slutat fungera', async () => {
  const a = setup([film], tmdb), ref = 'url:https://example.com/a.jpg', key = 'film|heat|1995|';
  a.p.put(key, { ref, file: a.p.store(ref, jpg), manual: true, at: Date.now() });
  assert.ok(!('image' in a.p.backup()[key]));
  const { image, ...entry } = a.p.backup({ images: true })[key];
  const b = setup([film], () => new Response('', { status: 404 }));
  b.p.restore({ [key]: entry });
  await b.p.sync();
  assert.equal(b.p.fileFor(film), null, 'länken är död');
  b.p.restoreImage(key, { ref, data: image });
  await b.p.sync();
  assert.deepEqual(fs.readFileSync(path.join(b.p.dir, b.p.fileFor(film))), jpg);
  assert.deepEqual(b.p.backup({ images: true }), a.p.backup({ images: true }));
  for (const bad of [['finns inte', { ref, data: image }], [key, { ref: 'tmdb:/a.jpg', data: image }], [key, { ref, data: 'PHN2Zz4=' }]]) assert.throws(() => b.p.restoreImage(...bad));
});
