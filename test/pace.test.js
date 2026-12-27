import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Pace } from '../lib/pace.js';
import { Posters } from '../lib/posters.js';
import { createApp, readSwitch } from '../server.js';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pace-'));
const wait = ms => new Promise(r => setTimeout(r, ms));

test('requests are spaced out, even when many are made at once', async () => {
  const times = [], posters = new Posters(dir(), { token: 't', tmdbDelay: 30, getItems: () => [], fetch: async () => { times.push(performance.now()); return Response.json({}); } });
  await Promise.all([1, 2, 3, 4].map(n => posters.tmdb(`/movie/${n}`)));
  assert.ok(times.at(-1) - times[0] >= 80, String(times.at(-1) - times[0]));
});

test('after 429 everyone waits as long as the service asks for, but at most a minute', async () => {
  const pace = new Pace(0), left = () => pace.next - Date.now(), answer = after => new Response('', { status: 429, headers: after ? { 'retry-after': after } : {} });
  pace.check(new Response(''));
  assert.ok(left() <= 0);
  pace.check(answer('0.1'));
  const start = Date.now();
  await pace.turn();
  assert.ok(Date.now() - start >= 80);
  pace.check(answer());
  assert.ok(left() > 9000 && left() <= 10_000);
  pace.check(answer('9999'));
  assert.ok(left() > 59_000 && left() <= 60_000);
});

test('AUTO_FETCH is on unless it is false, and a typo stops the start', () => {
  assert.deepEqual([undefined, '', 'true', ' FALSE '].map(value => readSwitch('AUTO_FETCH', value, true)), [true, true, true, false]);
  for (const bad of ['no', '0', 'flase']) assert.throws(() => readSwitch('AUTO_FETCH', bad, true), /AUTO_FETCH/);
});

test('without automatic fetching, only what the user asks for is looked up', async t => {
  const asked = [], fetchFake = async u => {
    const url = new URL(u);
    asked.push(url.searchParams.get('query') ?? url.pathname);
    return Response.json({ results: [], runtime: 100 });
  };
  const app = createApp({ dataDir: dir(), password: 'a-long-password', autoFetch: false, posterOptions: { token: 't', bookDelay: 0, tmdbDelay: 0, fetch: fetchFake } });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  t.after(() => { app.close(); app.closeAllConnections(); });
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${app.address().port}${url}`, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
    cookie ||= res.headers.get('set-cookie')?.split(';')[0] ?? '';
    return res.json();
  };
  await call('POST', '/api/login', { password: 'a-long-password' });
  const film = (key, title) => ({ key, type: 'film', title, released: 2000, date: '2025-01-01' });
  await call('POST', '/api/import', { source: 'letterboxd', items: [film('a', 'Imported'), film('b', 'Other')] });
  await call('PATCH', '/api/items', { ids: ['letterboxd:a'], set: { rating: 4 } });
  await wait(50);
  assert.deepEqual(asked, []);
  await call('POST', '/api/items', { type: 'film', title: 'Added', released: 2000 });
  await wait(100);
  assert.deepEqual([...new Set(asked)], ['Added']);
  await call('POST', '/api/details', { ids: ['letterboxd:a'] });
  await wait(100);
  assert.deepEqual([...new Set(asked)], ['Added', 'Imported']);
});
