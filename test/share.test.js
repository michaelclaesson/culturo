import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Share } from '../lib/share.js';
import { createApp } from '../server.js';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'share-'));
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1000)]).toString('base64');

test('the posters are the top rated, without repeats and with each type included', () => {
  const film = (n, rating, poster = `film${n}`) => ({ type: 'film', date: `2025-01-0${n}`, rating, poster });
  const items = [...[1, 2, 3, 4, 5, 6, 7].map(n => film(n, 5)), film(8, 5, 'film7'), film(9, 5, null), { type: 'book', date: '2025-05-01', rating: 2, poster: 'book' }];
  const share = new Share(dir(), { getItems: () => items, getSettings: () => ({ palette: 'neutral' }), posterOf: i => i.poster });
  const { posters, counts, year } = share.get('2025');
  assert.deepEqual([year, counts], ['2025', { film: 9, book: 1 }]);
  assert.deepEqual(posters, ['film7', 'film6', 'film5', 'film4', 'film3', 'book']);
});

test('a shared year gets its own text and image, and nothing hidden is shown', async t => {
  const d = dir(), app = createApp({ dataDir: d, password: 'a-long-password' });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  t.after(() => { app.close(); app.closeAllConnections(); });
  const base = `http://127.0.0.1:${app.address().port}`;
  let cookie = '';
  const call = (method, url, body) => fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
  const meta = async (url, headers = {}) => {
    const html = await (await fetch(base + url, { headers })).text();
    assert.ok(!html.includes('{{') && !html.includes('undefined'));
    return Object.fromEntries([...html.matchAll(/<meta (?:property|name)="(?:og|twitter):([\w:]+)" content="([^"]*)">/g)].map(([, k, v]) => [k, v]));
  };
  for (const [m, u] of [['GET', '/api/share'], ['PUT', '/api/share']]) assert.equal((await call(m, u, m === 'PUT' ? {} : undefined)).status, 401);
  cookie = (await call('POST', '/api/login', { password: 'a-long-password' })).headers.get('set-cookie').split(';')[0];
  const add = async o => (await call('POST', '/api/items', { type: 'film', title: 'A', date: '2025-01-01', ...o })).json();
  const a = await add({});
  await add({ title: 'B' });
  await add({ type: 'book', title: 'C' });
  await add({ title: 'Old', date: '2020' });
  await call('PUT', '/api/settings', { defaultYear: 'latest', hiddenYears: ['2020'], siteName: 'My list' });

  let year = await meta('/?year=2025');
  assert.deepEqual([year.title, year.description, year.card, year.url], ['2025, My list', '2 films and 1 book.', 'summary', `${base}/?year=2025`]);
  assert.equal(year.image, `${base}/icons/neutral.png`);
  assert.ok((await meta('/?year=2025', { 'x-forwarded-proto': 'https' })).url.startsWith('https://'));
  assert.equal((await meta('/?year=2025', { cookie: 'language=sv' })).description, '2 filmer och 1 bok.');
  // A hidden, empty or invalid year reveals nothing.
  for (const y of ['2020', '1999', 'all', '%3Cb%3E']) assert.deepEqual([(await meta(`/?year=${y}`)).title, (await meta(`/?year=${y}`)).url], ['My list', `${base}/`]);
  // The same goes for the heading, which is sent with the page.
  const heading = async url => /<h1 id="heading">([^<]*)</.exec(await (await fetch(base + url)).text())[1];
  for (const y of ['2020', '1999', '%3Cb%3E']) assert.equal(await heading(`/?year=${y}`), '2025');
  assert.equal(await heading('/edit?year=2020'), '');

  const { images } = await (await call('GET', '/api/share')).json();
  assert.deepEqual(images.map(p => p.year), ['all', '2025']);
  const { key } = images[1];
  assert.equal((await call('PUT', '/api/share', { key, image: 'PHN2Zz4=' })).status, 400);
  assert.equal((await (await call('PUT', '/api/share', { key: '../secret', image: jpg })).json()).saved, false);
  assert.equal((await (await call('PUT', '/api/share', { key, image: jpg })).json()).saved, true);
  year = await meta('/?year=2025');
  assert.deepEqual([year.image, year.card], [`${base}/share/${key}.jpg`, 'summary_large_image']);
  assert.equal((await fetch(year.image)).headers.get('content-type'), 'image/jpeg');
  assert.deepEqual((await (await call('GET', '/api/share')).json()).images.map(p => p.year), ['all']);

  // The old image shows something that is now hidden.
  await call('PATCH', '/api/items', { ids: [a.id], action: 'hide' });
  assert.equal((await fetch(year.image)).status, 404);
  assert.equal((await meta('/?year=2025')).card, 'summary');
  const next = (await (await call('GET', '/api/share')).json()).images.find(p => p.year === '2025');
  await call('PUT', '/api/share', { key: next.key, image: jpg });
  assert.deepEqual(fs.readdirSync(path.join(d, 'share')), [`${next.key}.jpg`]);
});
