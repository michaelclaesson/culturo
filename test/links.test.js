import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Posters } from '../lib/posters.js';
import { workKey } from '../public/works.js';
import { Links, pickExact } from '../lib/links.js';
import { Store } from '../lib/store.js';
import { createApp } from '../server.js';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'links-'));
const heat = { type: 'film', title: 'Heat', released: 1995 };
const r = (id, title, year, extra) => ({ id, title, release_date: `${year}-01-01`, ...extra });
const setup = (items, handler, d = dir()) => {
  const calls = [];
  const posters = new Posters(d, { token: 't', getItems: () => items, fetch: async url => { calls.push(new URL(url).pathname); return handler(new URL(url)); } });
  return { links: new Links(d, { posters, getItems: () => items }), posters, calls, d };
};
const tmdb = u => Response.json(u.pathname.endsWith('/external_ids') ? { imdb_id: 'tt0113277' } : { results: [r(949, 'Heat', 1995)] });
const urls = { tmdb: 'https://www.themoviedb.org/movie/949', imdb: 'https://www.imdb.com/title/tt0113277/' };

test('better no link than the wrong one', () => {
  const pick = (list, item = heat) => pickExact(list, item)?.id;
  assert.equal(pick([r(1, 'Heat', 2013), r(2, 'Heat', 1995)]), 2);
  assert.equal(pick([r(1, 'Heat', 1996), r(2, 'Heat', 1995)]), 2);
  assert.equal(pick([r(1, 'Heat', 1997)]), undefined);
  assert.equal(pick([r(1, 'Dead Heat', 1995)]), undefined);
  assert.equal(pick([{ id: 1, title: 'Heat' }]), undefined);
  assert.equal(pick([r(1, 'Heat', 1995, { vote_count: 50 }), r(2, 'Heat', 1995, { vote_count: 40 })]), undefined);
  assert.equal(pick([r(1, 'Heat', 1995, { vote_count: 3 }), r(2, 'Heat', 1995, { vote_count: 7000 })]), 2);
  // One year off but known goes before the right year and almost unknown, but not before a film that people have seen.
  assert.equal(pick([r(1, 'Heat', 1995, { vote_count: 1 }), r(2, 'Heat', 1996, { vote_count: 7000 })]), 2);
  assert.equal(pick([r(1, 'Heat', 1995, { vote_count: 60 }), r(2, 'Heat', 1996, { vote_count: 7000 })]), 1);
  const onion = { title: 'Glass Onion', released: 2022 }, full = 'Glass Onion: A Knives Out Mystery';
  assert.equal(pick([r(1, full, 2022, { vote_count: 7000 })], onion), 1);
  assert.equal(pick([r(1, full, 2023, { vote_count: 7000 })], onion), undefined);
  assert.equal(pick([r(1, 'Making of Glass Onion', 2022, { vote_count: 3 })], onion), undefined);
  assert.equal(pick([r(1, 'Dead Heat', 1995, { vote_count: 7000 })]), undefined);
});

test('rewatches share a link, books are skipped, and the response is saved', async () => {
  const { links, calls, d, posters } = setup([heat, { ...heat, date: '2024' }, { type: 'book', title: 'Heat' }], tmdb);
  await links.sync();
  assert.deepEqual(links.for(heat), urls);
  assert.equal(links.for({ type: 'book', title: 'Heat' }), null);
  assert.equal(calls.length, 2);
  await links.sync();
  assert.equal(calls.length, 2);
  assert.deepEqual(new Links(d, { posters, getItems: () => [heat] }).for(heat), urls);
});

test('series from Trakt use the id directly', async () => {
  const show = { type: 'series', title: 'Star Wars: Andor', released: 2022, tmdb: 83867 };
  const { links, calls } = setup([show], tmdb);
  await links.sync();
  assert.deepEqual(calls, ['/3/tv/83867/external_ids']);
  assert.equal(links.for(show).tmdb, 'https://www.themoviedb.org/tv/83867');
});

test('temporary errors are not saved, and a missing match can be searched for again by hand', async () => {
  let answer = () => new Response('', { status: 503 });
  const { links, calls } = setup([heat], u => answer(u));
  await links.sync();
  assert.equal(links.entries.size, 0);
  await assert.rejects(links.fetch([heat]));
  answer = () => Response.json({ results: [] });
  await links.sync();
  assert.equal(links.entries.get(workKey(heat)).tmdb, undefined);
  calls.length = 0;
  await links.sync();
  assert.equal(calls.length, 0);
  answer = tmdb;
  assert.equal(await links.fetch([heat]), 1);
  assert.deepEqual(links.for(heat), urls);
});

test('visitors can choose another language than the site\'s, and unknown choices are ignored', async t => {
  const d = dir();
  new Store(d).configure({ defaultYear: 'latest', hiddenYears: [], language: 'sv' });
  const app = createApp({ dataDir: d, password: 'a-long-password' });
  await new Promise(ok => app.listen(0, '127.0.0.1', ok));
  t.after(() => { app.close(); app.closeAllConnections(); });
  const get = (u, cookie = '') => fetch(`http://127.0.0.1:${app.address().port}${u}`, { headers: { cookie } });
  const page = async cookie => /<html lang="([\w-]+)"/.exec(await (await get('/', cookie)).text())[1];
  assert.deepEqual([await page(), await page('a=b; language=en'), await page('language=xx'), await page('language=../en')], ['sv', 'en', 'sv', 'sv']);
  const html = await (await get('/', 'language=en')).text();
  assert.ok(html.includes('"siteLanguage":"sv"') && html.includes('"name":"Svenska"'));
  assert.equal((await (await get('/api/backup', 'language=en')).json()).error, 'You are not logged in');
  const res = await fetch(`http://127.0.0.1:${app.address().port}/api/links`, { method: 'POST' });
  assert.equal(res.status, 401);
});
