import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../lib/store.js';
import { createApp } from '../server.js';
import { parseCSV, detect, trakt, unzip } from '../public/admin/read-exports.js';
import { deflateRawSync } from 'node:zlib';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'anno-'));
const play = (season, number, watched_at, title = 'The Series') => ({ watched_at, episode: { season, number }, show: { title, year: 2020, ids: { trakt: 1, slug: 'the-series' } } });

test('CSV with quotes, commas and line breaks', () => {
  assert.deepEqual(parseCSV('\uFEFFa,b\r\n"x, ""y""","line\n2"\r\n'), [{ a: 'x, "y"', b: 'line\n2' }]);
});

test('Letterboxd: the diary is certain, ratings without a diary entry are uncertain, deleted ones are skipped', () => {
  const diary = 'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\n2025-01-03,Heat,1995,https://boxd.it/a,4.5,,,2024-12-31\n';
  const [r] = detect([
    { name: 'diary.csv', text: diary },
    { name: 'deleted/diary.csv', text: diary.replace('Heat', 'Deleted') },
    { name: 'ratings.csv', text: 'Date,Name,Year,Letterboxd URI,Rating\n2025-01-03,Heat,1995,https://boxd.it/b,4.5\n2023-05-05,Alien,1979,https://boxd.it/c,5\n' },
    { name: 'watched.csv', text: 'Date,Name,Year,Letterboxd URI\n2023-05-05,Alien,1979,https://boxd.it/c\n2023-05-06,Jaws,1975,https://boxd.it/d\n' },
  ]);
  assert.equal(r.full, true);
  assert.deepEqual(r.items.map(i => [i.title, i.date, i.rating, i.unsure]),
    [['Heat', '2024-12-31', 4.5, false], ['Alien', '2023-05-05', 5, true], ['Jaws', '2023-05-06', null, true]]);
});

test('Goodreads: only read books, 0 is no rating', () => {
  const [r] = detect([{ name: 'g.csv', text: 'Book Id,Title,Author,My Rating,Year Published,Original Publication Year,Date Read,Date Added,Exclusive Shelf\n1,"Dune (Dune, #1)",Frank  Herbert,0,1990,1965,2024/03/02,2024/01/01,read\n2,B,C,3,2000,,,2022/02/02,read\n3,D,E,0,2000,,,2022/02/02,to-read\n' }]);
  assert.deepEqual(r.items.map(i => [i.title, i.creator, i.released, i.date, i.rating, i.unsure]),
    [['Dune', 'Frank Herbert', 1965, '2024-03-02', null, false], ['B', 'C', 2000, '2022-02-02', 3, true]]);
});

test('Trakt: a season belongs to the year it was finished, in Swedish time', () => {
  const items = trakt([[play(1, 1, '2024-05-01T20:00:00Z'), play(2, 1, '2024-12-30T20:00:00Z'), play(2, 2, '2024-12-31T23:30:00Z')]], 'Europe/Stockholm');
  assert.deepEqual(items.map(i => [i.date, i.detail]), [['2024-05-01', '@seasons 1'], ['2025-01-01', '@seasons 2']]);
});

test('Trakt: a single rewatched episode moves nothing, a full rewatch gives a new row', () => {
  const first = [1, 2, 3, 4].map(n => play(1, n, `2022-01-0${n}T20:00:00Z`));
  assert.equal(trakt([[...first, play(1, 1, '2024-01-01T20:00:00Z')]]).length, 1);
  assert.equal(trakt([[...first, ...[1, 2, 3].map(n => play(1, n, `2024-01-0${n}T20:00:00Z`))]]).length, 2);
});

test('Trakt: series ratings are halved to a five-point scale', () => {
  const p = play(1, 1, '2024-05-01T20:00:00Z');
  assert.equal(trakt([[p], [{ rated_at: 'x', rating: 9, type: 'show', show: p.show }]])[0].rating, 4.5);
});

test('zip files are read, compressed ones too', async () => {
  const name = Buffer.from('a.csv'), data = Buffer.from('a,b\n1,2\n'.repeat(50)), z = deflateRawSync(data);
  const l = Buffer.alloc(30), c = Buffer.alloc(46), e = Buffer.alloc(22);
  l.writeUInt32LE(0x04034b50); l.writeUInt16LE(name.length, 26);
  c.writeUInt32LE(0x02014b50); c.writeUInt16LE(8, 10); c.writeUInt32LE(z.length, 20); c.writeUInt16LE(name.length, 28);
  e.writeUInt32LE(0x06054b50); e.writeUInt16LE(1, 10); e.writeUInt32LE(30 + name.length + z.length, 16);
  const all = Buffer.concat([l, name, z, c, name, e]);
  const [f] = await unzip(all.buffer.slice(all.byteOffset, all.byteOffset + all.length));
  assert.equal(f.text, data.toString());
});

test('the user\'s changes and deletions survive a new import', () => {
  const d = dir(), s = new Store(d);
  const item = (key, o) => ({ key, type: 'film', title: key, date: '2024-01-01', rating: 3, ...o });
  s.import('letterboxd', [item('a'), item('b'), item('c')], { full: true });
  s.update(['letterboxd:a'], { set: { date: '2021' } });
  s.update(['letterboxd:b'], { action: 'delete' });
  const count = s.import('letterboxd', [item('a', { rating: 5 }), item('b')], { full: true });
  assert.deepEqual(count, { added: 0, updated: 1, unchanged: 0, removed: 1, keptDeleted: 1 });
  assert.deepEqual(new Store(d).public().map(i => [i.title, i.date, i.rating]), [['a', '2021', 5]]);
});

test('a certain date is not overwritten by an uncertain one', () => {
  const s = new Store(dir()), b = { key: '1', type: 'book', title: 'B', date: '2022-02-02' };
  s.import('goodreads', [b]);
  s.import('goodreads', [{ ...b, date: '2020-01-01', unsure: true }]);
  assert.equal(s.all()[0].date, '2022-02-02');
  assert.equal(s.all()[0].unsure, false);
});

test('the server: writing requires login, and public responses lack internal fields', async t => {
  assert.throws(() => createApp({ dataDir: dir(), password: 'short' }));
  const app = createApp({ dataDir: dir(), password: 'a-long-password' });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  t.after(() => { app.close(); app.closeAllConnections(); });
  const base = `http://127.0.0.1:${app.address().port}`;
  const call = (method, url, body, cookie = '') => fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
  const film = { type: 'film', title: 'Heat', date: '2024-01-01', rating: 4.5 };
  for (const [m, u] of [['POST', '/api/items'], ['PATCH', '/api/items'], ['POST', '/api/import'], ['GET', '/api/backup'], ['POST', '/api/restore']])
    assert.equal((await call(m, u, m === 'GET' ? undefined : film)).status, 401);
  assert.equal((await call('POST', '/api/login', { password: 'wrong' })).status, 401);
  assert.equal((await call('POST', '/api/items', film, 'anno=99999999999999.fake')).status, 401);
  const login = await call('POST', '/api/login', { password: 'a-long-password' });
  assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const made = await (await call('POST', '/api/items', film, cookie)).json();
  await call('POST', '/api/items', { ...film, title: 'Undated', date: null }, cookie);
  assert.equal((await call('PATCH', '/api/items', { ids: [made.id], set: { url: 'javascript:alert(1)' } }, cookie)).status, 400);
  const pub = await (await call('GET', '/api/items')).json();
  assert.equal(pub.admin, false);
  assert.equal(pub.items.length, 1);
  assert.ok(!('source' in pub.items[0]) && !('deleted' in pub.items[0]));
  // The owner sees the same on the public page. Only /edit gets everything, and only when logged in.
  assert.deepEqual(await (await call('GET', '/api/items', undefined, cookie)).json(), { ...pub, admin: true });
  assert.deepEqual(await (await call('GET', '/api/items?edit')).json(), pub);
  assert.equal((await (await call('GET', '/api/items?edit', undefined, cookie)).json()).items.length, 2);
  assert.equal((await fetch(base + '/..%2fserver.js')).status, 404);
});

test('hidden titles are only visible to the owner, and stay hidden after a new import', () => {
  const d = dir(), s = new Store(d), a = { key: 'a', type: 'film', title: 'A', date: '2024-01-01' }, b = { ...a, key: 'b', title: 'B' };
  s.import('letterboxd', [a, b], { full: true });
  s.update(['letterboxd:a'], { action: 'hide', set: { rating: 2 } });
  assert.deepEqual(s.public().map(i => i.title), ['B']);
  s.import('letterboxd', [b], { full: true });
  s.import('letterboxd', [a, b], { full: true });
  const again = new Store(d);
  assert.deepEqual(again.public().map(i => i.title), ['B']);
  assert.equal(again.all().find(i => i.title === 'A').hidden, true);
  again.update(['letterboxd:a'], { action: 'show' });
  assert.equal(again.public().length, 2);
  assert.throws(() => again.update(['letterboxd:a'], { action: 'madeup', set: { rating: 1 } }));
});

test('an entry added as hidden is never visible to visitors', () => {
  const s = new Store(dir()), film = { type: 'film', title: 'A', date: '2024-01-01' };
  assert.equal(s.create({ ...film, hidden: true }).hidden, true);
  assert.deepEqual(s.public(), []);
  assert.equal(s.create({ ...film, hidden: 'yes' }).hidden, false);
  assert.equal(s.public().length, 1);
});

test('a removed date: not visible to visitors, kept on import until the source has a real one', () => {
  const s = new Store(dir()), b = { key: '1', type: 'book', title: 'B', date: '2021-04-10', unsure: true }, id = 'goodreads:1';
  s.import('goodreads', [b]);
  s.update([id], { set: { date: null } });
  assert.equal(s.public().length, 0);
  s.import('goodreads', [b]);
  assert.equal(s.view(id).date, null);
  s.update([id], { action: 'resetDate' });
  assert.deepEqual([s.view(id).date, s.view(id).unsure], ['2021-04-10', true]);
  s.update([id], { set: { date: null } });
  s.import('goodreads', [{ ...b, date: '2019-07-01', unsure: false }]);
  assert.equal(s.view(id).date, '2019-07-01');
});

test('quarter ratings from Goodreads are read and saved exactly', () => {
  const csv = 'Book Id,Title,Author,My Rating,Date Read,Exclusive Shelf\n1,A,X,3.75,2024/01/01,read\n2,B,X,4.25,2024/01/02,read\n3,C,X,0,2024/01/03,read\n';
  const [{ source, items }] = detect([{ name: 'g.csv', text: csv }]);
  assert.deepEqual(items.map(i => i.rating), [3.75, 4.25, null]);
  const s = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'anno-')));
  s.import(source, items);
  assert.deepEqual(s.all().map(i => i.rating), [3.75, 4.25, null]);
  assert.equal(s.update(['goodreads:1'], { set: { rating: 0.25 } })[0].rating, 0.25);
  assert.throws(() => s.update(['goodreads:1'], { set: { rating: 3.8 } }));
});

test('Letterboxd: the user\'s choices follow along when a film is added to the diary', () => {
  const row = (key, o) => ({ key, type: 'film', title: 'Heat', released: 1995, date: '2024-05-01', rating: 3, ...o });
  const old = row('film|Heat|1995', { date: '2020-01-01', unsure: true });
  const start = (...changes) => {
    const s = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'anno-')));
    s.import('letterboxd', [old], { full: true });
    for (const c of changes) s.update(['letterboxd:film|Heat|1995'], c);
    return s;
  };
  const a = row('diary|a'), b = row('diary|b', { date: '2024-06-01' }), again = row('diary|c', { detail: '@rewatch' });

  let s = start({ set: { rating: 4.5 } }, { action: 'hide' });
  assert.equal(s.import('letterboxd', [b, a], { full: true, dry: true }).added, 1);
  assert.deepEqual(Object.keys(s.items), ['letterboxd:film|Heat|1995'], 'a dry run changes nothing');
  s.import('letterboxd', [b, a], { full: true });
  assert.equal(s.all().length, 2);
  let first = s.view('letterboxd:diary|a');
  assert.deepEqual([first.rating, first.hidden, first.date, first.unsure], [4.5, true, '2024-05-01', false]);
  assert.equal(s.view('letterboxd:diary|b').rating, 3);

  s = start({ set: { date: '2019' } });
  s.import('letterboxd', [a], { full: true });
  assert.deepEqual(s.all().map(i => i.date), ['2019'], 'the user\'s own date applies');

  s = start({ action: 'delete' });
  s.import('letterboxd', [a], { full: true });
  assert.deepEqual(s.all().map(i => i.deleted), [true]);

  s = start({ set: { rating: 4.5 } });
  s.import('letterboxd', [again], { full: true });
  assert.deepEqual(s.all().map(i => i.rating).sort(), [3, 4.5], 'a rewatch keeps both');

  s = start({ set: { rating: 4.5 } });
  s.import('letterboxd', [{ ...a, released: 1986 }], { full: true });
  assert.equal(s.all().length, 2, 'another film with the same name');
});

test('backup: everything moves to a new installation, and broken backups change nothing', async t => {
  const png = fs.readFileSync(new URL('../public/icons/pink.png', import.meta.url)).toString('base64');
  const start = async () => {
    const d = dir(), app = createApp({ dataDir: d, password: 'a-long-password' });
    await new Promise(r => app.listen(0, '127.0.0.1', r));
    t.after(() => { app.close(); app.closeAllConnections(); });
    const base = `http://127.0.0.1:${app.address().port}`;
    let cookie = '';
    const call = async (method, url, body) => {
      const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
      cookie ||= res.headers.get('set-cookie')?.split(';')[0] ?? '';
      return { status: res.status, data: await res.json() };
    };
    await call('POST', '/api/login', { password: 'a-long-password' });
    return { d, call };
  };
  const a = await start(), b = await start();
  await a.call('POST', '/api/import', { source: 'letterboxd', items: [
    { key: 'a', type: 'film', title: 'A', date: '2024-01-01', unsure: true }, { key: 'b', type: 'film', title: 'B', date: '2024-01-02' }, { key: 'c', type: 'film', title: 'C' }] });
  await a.call('PATCH', '/api/items', { ids: ['letterboxd:a'], set: { rating: 4.5, date: null, titleSv: 'Å' }, action: 'hide' });
  await a.call('PATCH', '/api/items', { ids: ['letterboxd:b'], action: 'delete' });
  await a.call('PUT', '/api/settings', { defaultYear: 'all', hiddenYears: ['2020'], siteName: 'My list', palette: 'pink', logo: png });
  const { data: copy } = await a.call('GET', '/api/backup');
  await b.call('POST', '/api/items', { type: 'film', title: 'Old', date: '2020' });
  const before = (await b.call('GET', '/api/items?edit')).data;

  const [id, item] = Object.entries(copy.items)[0];
  for (const bad of [null, [], { ...copy, version: 2 }, { ...copy, items: { 'madeup:1': item } }, { ...copy, posters: { x: { ref: 'file:/etc/passwd' } } },
    { ...copy, items: { ...copy.items, [id]: { ...item, src: { ...item.src, url: 'javascript:alert(1)' } } } }, { ...copy, settings: { ...copy.settings, palette: 'x' } }, { ...copy, logo: 'PHN2Zz4=' }])
    assert.equal((await b.call('POST', '/api/restore', { copy: bad })).status, 400);
  assert.deepEqual((await b.call('POST', '/api/restore', { copy, dry: true })).data, { items: 3, replaced: 1 });
  assert.deepEqual((await b.call('GET', '/api/items?edit')).data, before, 'nothing changed yet');

  assert.equal((await b.call('POST', '/api/restore', { copy })).status, 200);
  assert.deepEqual((await b.call('GET', '/api/backup')).data, copy);
  assert.deepEqual((await b.call('GET', '/api/items?edit')).data, (await a.call('GET', '/api/items?edit')).data);
  // What was there before can be restored from data/backup.
  const saved = fs.readdirSync(path.join(b.d, 'backup')).sort().at(-1);
  assert.equal((await b.call('POST', '/api/restore', { copy: JSON.parse(fs.readFileSync(path.join(b.d, 'backup', saved), 'utf8')) })).status, 200);
  assert.deepEqual((await b.call('GET', '/api/items?edit')).data.items, before.items);
});

test('older files and backups with Swedish values are translated, without duplicates on the next import', () => {
  const film = { type: 'film', title: 'Heat', date: '2024-05-01' };
  const old = { version: 1, settings: { defaultYear: 'alla', hiddenYears: [] }, items: { 'letterboxd:dagbok|a': { source: 'letterboxd', src: film, edit: { rating: 4 } } } };
  const d = dir();
  fs.writeFileSync(path.join(d, 'anno.json'), JSON.stringify(old));
  const loaded = new Store(d), restored = new Store(dir());
  restored.restore(old);
  for (const s of [loaded, restored]) {
    assert.equal(s.settings.defaultYear, 'all');
    s.import('letterboxd', [{ key: 'diary|a', ...film }], { full: true });
    assert.deepEqual(s.all().map(i => [i.id, i.rating]), [['letterboxd:diary|a', 4]]);
  }
});
