import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Posters } from '../lib/posters.js';
import { createApp } from '../server.js';

const film = { type: 'film', title: 'Heat', released: 1995 };
const image = letter => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1000, letter)]);
const tick = () => new Promise(r => setImmediate(r));

function converter(convert = async data => Buffer.from('small ' + data.toString('latin1', 3, 5))) {
  const calls = [];
  return { calls, ready: async () => true, convert: data => { calls.push(data); return convert(data); } };
}

function setup(t, { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'culturo-small-')), items = [film], auto = true, served = { image: image('a') }, ...options } = {}) {
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fetched = [];
  const posters = new Posters(dir, { token: 't', bookDelay: 0, tmdbDelay: 0, getItems: () => items, auto, converter: converter(), convertTmdb: true, ...options,
    fetch: async url => { fetched.push(url); return served.image ? new Response(served.image) : new Response('', { status: 503 }); } });
  const small = () => fs.readdirSync(posters.smallDir), originals = () => fs.readdirSync(posters.dir);
  return { dir, posters, served, fetched, small, originals };
}

test('a small image is made beside the original, once', async t => {
  const { posters, small, originals } = setup(t);
  await posters.choose(film, 'tmdb:/a.jpg');
  assert.equal(posters.shownFileFor(film), posters.fileFor(film), 'the original is shown meanwhile');
  await posters.makingSmall;
  assert.match(posters.shownFileFor(film), /^[a-f0-9]{24}-small\.webp$/);
  assert.deepEqual([small(), originals()], [[posters.shownFileFor(film)], [posters.fileFor(film)]]);
  await posters.makeSmall();
  assert.equal(posters.converter.calls.length, 1);
});

test('images already there are converted at start without being fetched, also without automatic fetching', async t => {
  const before = setup(t, { converter: null });
  await before.posters.choose(film, 'tmdb:/a.jpg');
  const after = setup(t, { dir: before.dir, auto: false });
  after.posters.start();
  await after.posters.makingSmall;
  assert.equal(after.fetched.length, 0);
  assert.notEqual(after.posters.shownFileFor(film), after.posters.fileFor(film));
  const again = setup(t, { dir: before.dir, auto: false });
  again.posters.start();
  await again.posters.makingSmall;
  assert.equal(again.posters.converter.calls.length, 0, 'remembered after a restart');
});

test('the original is used without the program, when converting fails and when it is the better choice', async t => {
  t.mock.method(console, 'error', () => {});
  for (const broken of [{ ready: async () => false, convert: () => assert.fail() }, converter(async () => { throw new Error('no'); }), converter(async () => null)]) {
    const { posters, small } = setup(t, { converter: broken });
    await posters.choose(film, 'tmdb:/a.jpg');
    await posters.makingSmall;
    await posters.makeSmall();
    assert.equal(posters.shownFileFor(film), posters.fileFor(film));
    assert.deepEqual(small(), []);
    assert.ok((broken.calls?.length ?? 0) <= 1, 'not tried over and over');
  }
});

test('a failure is not saved, but that the original is better is', async t => {
  t.mock.method(console, 'error', () => {});
  for (const [convert, triedAgain] of [[async () => { throw new Error('no'); }, 1], [async () => null, 0]]) {
    const first = setup(t, { converter: converter(convert) });
    await first.posters.choose(film, 'tmdb:/a.jpg');
    await first.posters.makingSmall;
    const second = setup(t, { dir: first.dir, auto: false });
    second.posters.start();
    await second.posters.makingSmall;
    assert.equal(second.posters.converter.calls.length, triedAgain);
  }
});

test('the small image goes away with its original', async t => {
  const { posters, small } = setup(t);
  await posters.choose(film, 'tmdb:/a.jpg');
  await posters.makingSmall;
  const [old] = small();
  posters.fetch = async () => new Response(image('b'));
  await posters.choose(film, 'tmdb:/b.jpg');
  assert.equal(posters.shownFileFor(film), posters.fileFor(film), 'never the small image of another cover');
  await posters.makingSmall;
  assert.equal(small().length, 1);
  assert.notEqual(small()[0], old);
  await posters.choose(film, null);
  assert.deepEqual(small(), []);
});

test('an image fetched again is only converted if it has changed, and the old one is shown meanwhile', async t => {
  const { posters, served, small } = setup(t);
  await posters.choose(film, 'tmdb:/a.jpg');
  await posters.makingSmall;
  const refresh = async () => { [...posters.entries.values()][0].at = 0; await posters.sync(); };
  const first = posters.shownFileFor(film);

  await refresh();
  await posters.makingSmall;
  assert.deepEqual([posters.shownFileFor(film), posters.converter.calls.length], [first, 1]);

  served.image = null;
  await refresh();
  assert.equal(posters.shownFileFor(film), first, 'kept when the service does not answer');

  served.image = image('b');
  let release;
  const { convert } = posters.converter;
  posters.converter.convert = data => new Promise(r => { release = () => r(convert(data)); });
  await refresh();
  while (!release) await tick();
  assert.equal(posters.shownFileFor(film), first);
  release();
  await posters.makingSmall;
  assert.notEqual(posters.shownFileFor(film), first, 'a new address, since the old one is kept by browsers');
  assert.deepEqual(small(), [posters.shownFileFor(film)]);
  assert.equal([...posters.entries.values()][0].manual, true);
});

test('an image replaced while it is converted does not get the old small one', async t => {
  let release;
  const slow = converter();
  const { convert } = slow;
  slow.convert = data => new Promise(r => { release = () => r(convert(data)); });
  const { posters, small } = setup(t, { converter: slow });
  await posters.choose(film, 'tmdb:/a.jpg');
  while (!release) await tick();
  const releaseFirst = release;
  slow.convert = convert;
  posters.store('tmdb:/a.jpg', image('b'));
  releaseFirst();
  await posters.makingSmall;
  assert.equal(fs.readFileSync(path.join(posters.smallDir, small()[0]), 'latin1'), 'small bb');
  assert.equal(small().length, 1);
});

test('entries that share an image share the small one too', async t => {
  const other = { ...film, title: 'Heat again' };
  const { posters, small } = setup(t, { items: [film, other] });
  await posters.choose(film, 'tmdb:/a.jpg');
  await posters.choose(other, 'tmdb:/a.jpg');
  await posters.makingSmall;
  assert.equal(posters.shownFileFor(film), posters.shownFileFor(other));
  await posters.choose(film, null);
  assert.deepEqual(small(), [posters.shownFileFor(other)]);
});

test('small images left out of a backup are made again, and leftovers are removed', async t => {
  const first = setup(t);
  await first.posters.choose(film, 'tmdb:/a.jpg');
  await first.posters.makingSmall;
  for (const file of first.small()) fs.renameSync(path.join(first.posters.smallDir, file), path.join(first.posters.smallDir, 'left-over.webp'));
  const second = setup(t, { dir: first.dir, auto: false });
  second.posters.start();
  assert.equal(second.posters.shownFileFor(film), second.posters.fileFor(film));
  await second.posters.makingSmall;
  assert.deepEqual(second.small(), [second.posters.shownFileFor(film)]);
  assert.ok(!('small' in Object.values(second.posters.backup())[0]));
});

test('visitors get the small image, shared links the original, and nobody waits for the conversion', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'culturo-small-'));
  let release;
  const hold = new Promise(r => { release = r; }), slow = converter(async () => { await hold; return Buffer.from('small'); });
  const app = createApp({ dataDir, password: 'a long password', posterOptions: { token: 't', bookDelay: 0, tmdbDelay: 0, converter: slow, convertTmdb: true, fetch: async url => new URL(url).host === 'image.tmdb.org'
    ? new Response(image('a')) : Response.json({ results: [{ title: 'Heat', release_date: '1995-01-01', poster_path: '/a.jpg' }] }) } });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  t.after(() => { app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${app.address().port}`, headers = { 'Content-Type': 'application/json', Origin: base };
  const login = await fetch(base + '/api/login', { method: 'POST', headers, body: JSON.stringify({ password: 'a long password' }) });
  headers.Cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, route, body) => (await fetch(base + route, { method, headers, body: body && JSON.stringify(body) })).json();
  await call('POST', '/api/items', { type: 'film', title: 'Heat', released: 1995, date: '2025-01-01' });
  const shown = async () => (await (await fetch(base + '/api/items')).json()).items[0].poster;
  for (let n = 0; !await shown() || !slow.calls.length; n++) { assert.ok(n < 500); await tick(); }
  assert.match(await shown(), /^[a-f0-9]{24}\.jpg$/);
  release();
  for (let n = 0; !/small/.test(await shown()); n++) { assert.ok(n < 500); await tick(); }
  const answer = await fetch(`${base}/posters/${await shown()}`);
  assert.deepEqual([answer.status, answer.headers.get('content-type'), answer.headers.get('cache-control'), await answer.text()], [200, 'image/webp', 'public, max-age=2592000', 'small']);
  const { images } = await call('GET', '/api/share');
  assert.match(images[0].posters[0], /^[a-f0-9]{24}\.jpg$/);
  assert.equal((await fetch(`${base}/posters/${'0'.repeat(24)}-small.webp`)).status, 404);
});

test('images from TMDB are only converted when that has been turned on', async t => {
  const book = { type: 'book', title: 'B', creator: 'C D', isbn: '1' }, items = [film, book];
  const on = setup(t, { items });
  await on.posters.choose(film, 'tmdb:/a.jpg');
  await on.posters.choose(book, 'ol:1');
  await on.posters.makingSmall;
  assert.equal(on.small().length, 1, 'the same picture');
  const isSmall = (posters, item) => posters.shownFileFor(item) !== posters.fileFor(item);
  assert.deepEqual([isSmall(on.posters, film), isSmall(on.posters, book)], [true, true]);

  const off = setup(t, { dir: on.dir, items, auto: false, convertTmdb: false });
  off.posters.start();
  await off.posters.makingSmall;
  assert.deepEqual([isSmall(off.posters, film), isSmall(off.posters, book)], [false, true]);
  assert.equal(off.posters.converter.calls.length, 0);
});

test('larger originals are only fetched when there will be a small image to show', async t => {
  const items = [film, { type: 'book', title: 'B', creator: 'C D' }, { type: 'game', title: 'G' }], refs = ['tmdb:/a.jpg', 'ol:1', 'igdb:co1'];
  const sizes = async options => {
    const { posters, fetched } = setup(t, { items, ...options });
    for (const [n, item] of items.entries()) await posters.choose(item, refs[n]);
    await posters.makingSmall;
    return fetched.map(url => /w\d+|-[ML](?=\.jpg)|t_\w+/.exec(url)[0]);
  };
  const small = ['w185', '-M', 't_cover_big'], large = ['w342', '-L', 't_cover_big_2x'];
  assert.deepEqual(await sizes({}), large);
  assert.deepEqual(await sizes({ convertTmdb: false }), ['w185', ...large.slice(1)]);
  assert.deepEqual(await sizes({ converter: null }), small);
  assert.deepEqual(await sizes({ converter: { ready: async () => false } }), small);
});

test('posters already there become larger when they are due, not before, and other covers are left alone', async t => {
  const book = { type: 'book', title: 'B', creator: 'C D' }, items = [film, book];
  const before = setup(t, { items, converter: null });
  await before.posters.choose(film, 'tmdb:/a.jpg');
  await before.posters.choose(book, 'ol:1');
  const after = setup(t, { dir: before.dir, items, served: { image: image('b') } });
  after.posters.start();
  await after.posters.sync();
  assert.deepEqual(after.fetched, []);
  for (const entry of after.posters.entries.values()) entry.at -= 151 * 864e5;
  await after.posters.sync();
  assert.deepEqual(after.fetched, ['https://image.tmdb.org/t/p/w342/a.jpg']);
  assert.equal(after.posters.entries.get('film|heat|1995|').manual, true);
});
