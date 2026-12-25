import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Posters } from '../lib/posters.js';
import { Links } from '../lib/links.js';
import { Details, seasonsIn } from '../lib/details.js';
import { createApp } from '../server.js';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'details-'));
const heat = { type: 'film', title: 'Heat', released: 1995, ref: 'movie/949' };
const show = { type: 'series', title: 'The Series', released: 2020, tmdb: 7 };
const dune = { type: 'book', title: 'Dune: Part One', creator: 'Frank Herbert' };
const setup = (items, handler, d = dir()) => {
  const calls = [];
  const posters = new Posters(d, { token: 't', bookDelay: 0, getItems: () => items, fetch: async url => { calls.push(new URL(url)); return handler(new URL(url)); } });
  const links = new Links(d, { posters, getItems: () => items });
  return { details: new Details(d, { posters, links, getItems: () => items }), posters, links, calls, d };
};
const answer = u => {
  if (u.pathname.endsWith('/external_ids')) return Response.json({ imdb_id: 'tt1' });
  if (u.pathname === '/3/movie/949') return Response.json({ runtime: 170, credits: { crew: [{ job: 'Director', name: 'Michael Mann' }, { job: 'Writer', name: 'X' }] } });
  if (u.pathname === '/3/tv/7') return Response.json({ created_by: [{ name: 'A' }, { name: 'B' }], seasons: [{ season_number: 0 }, { season_number: 1 }, { season_number: 22 }],
    ...(u.search.includes('season%2F1%2C') && { 'season/1': { episodes: [{ runtime: 40 }, { runtime: 50 }, { runtime: null }] }, 'season/2': { episodes: [{ runtime: 30 }] }, 'season/3': { episodes: [{ runtime: null }] } }),
    ...(u.search.includes('season%2F22') && { 'season/22': { episodes: [{ runtime: 10 }] } }) });
  if (u.searchParams.has('title')) return Response.json({ docs: [
    { title: 'Dune Collection', author_name: ['Frank Herbert'], number_of_pages_median: 2000 }, { title: 'Dune', author_name: ['Someone Else'], number_of_pages_median: 90 },
    { title: 'Dune', author_name: ['Frank Herbert'], number_of_pages_median: 604 }] });
  return Response.json({ docs: [] });
};

test('seasons are read from both codes and free text', () => {
  assert.deepEqual(['@seasons 1–3, 5', 'Säsong 2', 'season 1-2', '@specials', 'Omtitt', null].map(seasonsIn), [[1, 2, 3, 5], [2], [1, 2], null, null, null]);
});

test('length, director and page count are fetched in the background and saved', async () => {
  const items = [heat, show, dune], { details, calls, d, posters, links } = setup(items, answer);
  await details.sync();
  assert.deepEqual(details.for(heat), { creator: 'Michael Mann', runtime: 170, pages: null });
  assert.equal(details.for({ ...heat, creator: 'Own' }).creator, 'Own');
  assert.deepEqual(details.for(dune), { creator: 'Frank Herbert', runtime: null, pages: 604 });
  assert.equal(details.for({ type: 'game', title: 'Heat' }), null);
  const time = detail => details.for({ ...show, detail }).runtime;
  // An episode without a length counts as the average. If the season or its length is unknown, nothing is guessed.
  assert.deepEqual([time('@seasons 1'), time('@seasons 1–2'), time('@seasons 22'), time('@seasons 3'), time('@seasons 2–3'), time(null), time('@specials')], [135, 165, 10, null, null, null, null]);
  const n = calls.length;
  await details.sync();
  assert.equal(calls.length, n);
  assert.equal(new Details(d, { posters, links, getItems: () => items }).for(heat).runtime, 170);
});

test('refetching replaces the details, but an error or an empty response does not remove them', async () => {
  let handler = answer;
  const { details } = setup([heat, dune], u => handler(u));
  assert.equal(await details.fetch([heat, { ...heat, date: '2024' }, dune]), 3);
  handler = () => new Response('', { status: 503 });
  await assert.rejects(details.fetch([dune]));
  handler = () => Response.json({ docs: [] });
  assert.equal(await details.fetch([dune]), 0);
  assert.equal(details.for(dune).pages, 604);
  handler = u => u.pathname === '/3/movie/949' ? Response.json({ runtime: 171 }) : answer(u);
  await details.fetch([heat]);
  assert.equal(details.for(heat).runtime, 171);
});

test('only someone logged in can refetch, and visitors see the details', async t => {
  const app = createApp({ dataDir: dir(), password: 'a-long-password', posterOptions: { token: 't', bookDelay: 0, fetch: async u => answer(new URL(u)) } });
  await new Promise(ok => app.listen(0, '127.0.0.1', ok));
  t.after(() => { app.close(); app.closeAllConnections(); });
  const call = (method, url, body, cookie = '') => fetch(`http://127.0.0.1:${app.address().port}${url}`, { method, headers: { cookie, 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) });
  assert.equal((await call('POST', '/api/details', { ids: ['x'] })).status, 401);
  const cookie = (await call('POST', '/api/login', { password: 'a-long-password' })).headers.get('set-cookie').split(';')[0];
  const { id } = await (await call('POST', '/api/items', { ...heat, date: '2026-01-01' }, cookie)).json();
  assert.deepEqual(await (await call('POST', '/api/details', { ids: [id] }, cookie)).json(), { found: 1 });
  assert.equal((await call('POST', '/api/details', { ids: [] }, cookie)).status, 400);
  const [seen] = (await (await call('GET', '/api/items')).json()).items;
  assert.deepEqual([seen.creator, seen.runtime, seen.ref], ['Michael Mann', 170, undefined]);
});
