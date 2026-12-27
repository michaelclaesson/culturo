import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../lib/store.js';
import { Igdb, Games, pickGame, readGame } from '../lib/igdb.js';
import { Posters } from '../lib/posters.js';
import { chosenMatch, workKey } from '../public/works.js';
import { Links } from '../lib/links.js';
import { createApp } from '../server.js';
import { detect } from '../public/admin/read-exports.js';

// All games here are made up, and IGDB never answers for real.
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'games-'));
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1000)]);
const HEAD = 'Title,Platform,Completed,Retired,Start Date,Completion Date,Playthrough,Progress,Main Story,Main + Sides,Completionist,Co-Op,Multi-Player,Review,Review Notes,Added';
const line = (title, o = {}) => [title, o.platform ?? 'PC', o.completed ?? 'X', o.retired ?? '', '', o.date ?? '2024-03-02', o.play ?? 'First-Play',
  ...['progress', 'main', 'sides', 'all', 'coop', 'multi'].map(k => o[k] ?? '--'), o.review ?? '80', o.notes ?? '', o.added ?? '2024-01-01 10:00:00'].join(',');
const read = (...lines) => detect([{ name: 'HLTB_Games.csv', text: [HEAD, ...lines].join('\n') }]);

test('HowLongToBeat: only completed games, and rating, date, platform and replay are read correctly', () => {
  const [{ source, full, items }] = read(line('Moss Realm', { review: '90', notes: 'Lovely', platform: 'PlayStation 5' }), line('Waiting', { completed: '' }), line('Abandoned', { retired: 'X' }),
    line('No date', { date: '', review: '0', play: 'Replay' }), line('Broken date', { date: '2024-02-31', review: '' }), line('Odd rating', { review: '73' }));
  assert.deepEqual([source, full], ['howlongtobeat', true]);
  assert.deepEqual(items.map(i => [i.title, i.date, i.rating, i.detail, i.platform]), [['Moss Realm', '2024-03-02', 4.5, null, 'PlayStation 5'],
    ['No date', null, null, '@rewatch', 'PC'], ['Broken date', null, null, null, 'PC'], ['Odd rating', '2024-03-02', 3.75, null, 'PC']]);
  assert.ok(items.every(i => i.type === 'game'));
  assert.deepEqual(items.map(i => i.comment), ['Lovely', undefined, undefined, undefined]);
  assert.deepEqual(read(line('Waiting', { completed: '' })), []);
});

test('HowLongToBeat: the longest time applies, in minutes, and Progress does not count', () => {
  const [{ items }] = read(line('A', { sides: '11:04:15' }), line('B', { main: '1:13:00', all: '30:00:31', coop: '2:00:00' }), line('C'), line('D', { progress: '5:00:00' }), line('E', { main: '0:00:10' }), line('F', { main: '0:00:00' }));
  assert.deepEqual(items.map(i => i.minutes), [664, 1801, null, null, 1, null]);
});

test('HowLongToBeat: the key stays the same when the row changes, and two playthroughs become two entries', () => {
  const first = line('Moss Realm', { added: '2023-01-01 10:00:00' }), again = o => line('Moss Realm', { added: '2024-06-01 10:00:00', play: 'Replay', ...o });
  const keys = (...l) => read(...l)[0].items.map(i => i.key);
  assert.deepEqual(keys(first), ['Moss Realm|PC']);
  assert.deepEqual(keys(line('Moss Realm', { added: '2023-01-01 10:00:00', date: '2020-01-01', review: '20', main: '9:00:00' })), ['Moss Realm|PC']);
  // The order in the file does not matter, nor whether the new playthrough is completed.
  assert.deepEqual(keys(again(), first), ['Moss Realm|PC|2', 'Moss Realm|PC']);
  assert.deepEqual(keys(again({ completed: '' }), first), ['Moss Realm|PC']);
  assert.deepEqual(keys(first, line('Moss Realm', { platform: 'Xbox 360' })), ['Moss Realm|PC', 'Moss Realm|Xbox 360']);
});

test('games: changes and deletions are kept after a new import, and after a backup', () => {
  const s = new Store(dir()), [{ source, items }] = read(line('A', { main: '2:00:00' }), line('B'), line('C'));
  s.import(source, items, { full: true });
  s.update(['howlongtobeat:A|PC'], { set: { rating: 1, platform: 'Mac', minutes: 90 } });
  s.update(['howlongtobeat:B|PC'], { action: 'delete' });
  const b = new Store(dir());
  b.restore(JSON.parse(JSON.stringify(s.backup())));
  for (const x of [s, b]) {
    assert.deepEqual(x.import(source, items, { full: true }), { added: 0, updated: 0, unchanged: 2, removed: 0, keptDeleted: 1 });
    assert.deepEqual(x.public().map(i => [i.title, i.rating, i.platform, i.minutes]), [['A', 1, 'Mac', 90], ['C', 4, 'PC', null]]);
  }
  for (const bad of [{ minutes: 1.5 }, { minutes: 0 }, { minutes: '90' }, { platform: 5 }, { platform: 'x'.repeat(101) }, { ref: 'game/0' }, { ref: 'game/1;' }])
    assert.throws(() => s.update(['howlongtobeat:A|PC'], { set: bad }), undefined, JSON.stringify(bad));
});

test('other types get no new fields, so that a new import of them stays unchanged', () => {
  const s = new Store(dir()), film = s.create({ type: 'film', title: 'Heat', date: '2024' });
  assert.ok(!('minutes' in s.items[film.id].src) && !('platform' in s.items[film.id].src));
  assert.ok(!('minutes' in s.public()[0]) && !('platform' in s.public()[0]));
});

test('a game is never looked up on TMDB, even if a film has the same title', async () => {
  const calls = [], game = { type: 'game', title: 'Heat', released: 1995 }, stale = { ...game, title: 'Changed type', ref: 'movie/949' };
  const items = [game, stale], d = dir();
  const posters = new Posters(d, { token: 't', bookDelay: 0, getItems: () => items, fetch: async u => { calls.push(u); return Response.json({ results: [] }); } });
  const links = new Links(d, { posters, getItems: () => items });
  await Promise.all([posters.sync(), links.sync(), links.fetch(items)]);
  for (const i of items) {
    await assert.rejects(posters.find(i), { key: 'error.igdbMissing' });
    await assert.rejects(posters.candidates(i, 'Heat'), { key: 'error.igdbMissing' });
    assert.equal(links.for(i), null);
  }
  assert.deepEqual(calls, []);
  assert.deepEqual([chosenMatch(stale), chosenMatch({ type: 'film', ref: 'game/1' }), chosenMatch({ type: 'game', ref: 'game/1' })], [null, null, 'game/1']);
  assert.notEqual(workKey(stale), workKey({ type: 'film', title: 'Heat', ref: 'movie/949' }));
  assert.notEqual(workKey({ ...game, platform: 'PC' }), workKey({ ...game, platform: 'PlayStation 5' }));
});

const at = y => Date.UTC(y, 5, 1) / 1000;
const hit = (id, name, y, o = {}) => ({ id, name, first_release_date: at(y), platforms: [{ name: 'PC (Microsoft Windows)' }], cover: { image_id: `co${id}` }, url: `https://www.igdb.com/games/g-${id}`, ...o });

test('better no cover than the wrong one', () => {
  const on = (...names) => ({ platforms: names.map(name => ({ name })) }), pc = { title: 'Moss Realm', platform: 'PC' };
  const pick = (hits, item = pc) => pickGame(hits, item)?.id;
  assert.equal(pick([hit(1, 'Moss Realm II', 2020), hit(2, 'Moss Realm', 2010)]), 2);
  assert.equal(pick([hit(1, 'Moss Realm: Gold Edition', 2020)]), undefined);
  // An original and a remake on the same platform cannot be told apart, unless one is clearly the best known or the year is known.
  const both = [hit(1, 'Moss Realm', 2005, { total_rating_count: 300 }), hit(2, 'Moss Realm', 2023, { total_rating_count: 200 })];
  assert.equal(pick(both), undefined);
  assert.equal(pick(both, { ...pc, released: 2022 }), 2);
  assert.equal(pick([both[0], { ...both[1], total_rating_count: 20 }]), 1);
  assert.equal(pick([hit(1, 'Moss Realm', 2005, on('PlayStation 2')), hit(2, 'Moss Realm', 2023, on('PlayStation 5'))], { ...pc, platform: 'PlayStation 5' }), 2);
  // A PS4 game can be played on PS5, but an Xbox one cannot.
  assert.equal(pick([hit(1, 'Moss Realm', 2016, on('PlayStation 4'))], { ...pc, platform: 'PlayStation 5' }), 1);
  assert.equal(pick([hit(1, 'Moss Realm', 2016, on('Xbox One'))], { ...pc, platform: 'PlayStation 5' }), undefined);
  assert.equal(pick([hit(1, 'Moss Realm', 2016, on('Xbox Series X|S'))], { ...pc, platform: 'Xbox Series X/S' }), 1);
  assert.equal(pick([hit(1, 'Moss Realm', 2016, { game_type: { type: 'Mod' } })]), undefined);
  assert.equal(pick([hit(1, 'Moss Realm', 2016, { version_parent: 2 }), hit(2, 'Moss Realm', 2016)]), 2);
  assert.equal(pick([hit(1, 'Moss Kingdom', 2016, { alternative_names: [{ name: 'Moss Realm' }] })]), 1);
  // Known on console, but on PC there is only an unknown namesake: then nothing at all. A new release of the known one is fine.
  const known = hit(1, 'Moss Realm', 2011, { ...on('PlayStation 3'), total_rating_count: 195 });
  assert.equal(pick([known, hit(2, 'Moss Realm', 2018)]), undefined);
  assert.equal(pick([known, hit(2, 'Moss Realm', 2018, { game_type: { type: 'Port' } })]), 2);
  assert.equal(pick([], pc), undefined);
  assert.deepEqual(readGame({ id: 1, name: 'A', url: 'javascript:alert(1)', cover: { image_id: '../x' } }), { id: 1, title: 'A', released: null, creator: null, url: null, cover: null });
});

const fake = (answer, { login = () => Response.json({ access_token: 'secret-token', expires_in: 5000 }) } = {}) => {
  const calls = [];
  const f = async (url, o = {}) => {
    calls.push({ url: String(url), body: String(o.body ?? ''), headers: o.headers ?? {} });
    const u = new URL(url);
    return u.host === 'id.twitch.tv' ? login(calls) : u.host === 'images.igdb.com' ? new Response(Buffer.concat([jpg, Buffer.from(u.pathname)])) : u.host === 'api.igdb.com' ? answer(String(o.body), calls) : new Response('', { status: 500 });
  };
  return { f, calls, igdb: new Igdb({ id: 'secret-id', secret: 'secret-key', fetch: f, delay: 0 }) };
};

test('IGDB: one login is enough, it is renewed when it stops working, and the key is never in a URL', async () => {
  let refuse = false;
  const { igdb, calls } = fake(() => { if (refuse) { refuse = false; return new Response('', { status: 401 }); } return Response.json([]); });
  await Promise.all([igdb.find('A "quote" \\ B'), igdb.find('C')]);
  const logins = () => calls.filter(c => c.url.includes('twitch')).length;
  assert.equal(logins(), 1);
  assert.ok(calls.some(c => c.body.startsWith('search "A quote B"; fields ')));
  assert.equal(calls.at(-1).headers.Authorization, 'Bearer secret-token');
  refuse = true;
  assert.deepEqual(await igdb.find('D'), []);
  assert.equal(logins(), 2);
  assert.ok(calls.every(c => !c.url.includes('secret')));
  await assert.rejects(fake(() => new Response('', { status: 401 })).igdb.find('A'), { key: 'error.igdbKeys' });
  await assert.rejects(fake(null, { login: () => new Response('', { status: 403 }) }).igdb.find('A'), { key: 'error.igdbKeys' });
  await assert.rejects(new Igdb({ id: 'x' }).find('A'), { key: 'error.igdbMissing' });
});

test('IGDB: at most four requests per second', async () => {
  const times = [], igdb = new Igdb({ id: 'a', secret: 'b', delay: 30, fetch: async u => String(u).includes('twitch') ? Response.json({ access_token: 't', expires_in: 5000 }) : (times.push(performance.now()), Response.json([])) });
  assert.ok(new Igdb({}).pace.delay >= 250);
  await igdb.find('0');
  times.length = 0;
  await Promise.all(['1', '2', '3', '4'].map(q => igdb.find(q)));
  assert.ok(times.at(-1) - times[0] >= 80, String(times.at(-1) - times[0]));
});

test('temporary errors are not saved as a missing game', async t => {
  t.mock.method(console, 'error', () => {});
  const item = { type: 'game', title: 'Moss Realm', platform: 'PC' };
  let down = true;
  const { igdb } = fake(() => down ? new Response('', { status: 429 }) : Response.json([hit(7, 'Moss Realm', 2016)])), games = new Games(dir(), { igdb, getItems: () => [item] });
  await games.sync();
  assert.equal(games.entries.size, 0);
  down = false;
  await games.sync();
  assert.equal(games.for(item).released, 2016);
  assert.deepEqual(games.for({ ...item, creator: 'Me', url: 'https://example.com/' }), { released: 2016, creator: 'Me', url: 'https://example.com/' });
});

const start = async (t, options) => {
  const app = createApp({ dataDir: dir(), password: 'a-long-password', ...options });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  t.after(() => { app.close(); app.closeAllConnections(); });
  let cookie = '';
  const call = async (method, url, body, { visitor = false } = {}) => {
    const res = await fetch(`http://127.0.0.1:${app.address().port}${url}`, { method, headers: { 'Content-Type': 'application/json', ...(!visitor && { cookie }) }, body: body && JSON.stringify(body) });
    if (!visitor) cookie ||= res.headers.get('set-cookie')?.split(';')[0] ?? '';
    const text = await res.text();
    assert.ok(!text.includes('secret'));
    return { status: res.status, csp: res.headers.get('content-security-policy'), data: url.startsWith('/api') ? JSON.parse(text) : text };
  };
  await call('POST', '/api/login', { password: 'a-long-password' });
  return call;
};

test('the server: search, covers and details from IGDB reach the visitor without loading anything from elsewhere', async t => {
  const maker = { involved_companies: [{ developer: true, company: { name: 'Studio Lav' } }, { developer: false, company: { name: 'The Publisher' } }] };
  const { f, calls } = fake(body => Response.json(/where id = 8;/.test(body) ? [hit(8, 'Moss Realm', 2023, maker)] : /search "Moss Realm"/.test(body) ? [hit(7, 'Moss Realm', 2005, maker), hit(8, 'Moss Realm', 2023, maker)]
    : /search "Lava Valley"/.test(body) ? [hit(9, 'Lava Valley', 2011, maker)] : []));
  const call = await start(t, { twitch: { id: 'secret-id', secret: 'secret-key' }, posterOptions: { token: 'secret-tmdb', bookDelay: 0, fetch: f } });
  const found = (await call('POST', '/api/search', { type: 'game', q: 'Moss Realm 2023' })).data.hits;
  assert.deepEqual(found.map(h => [h.ref, h.released, h.creator]), [['game/8', 2023, 'Studio Lav'], ['game/7', 2005, 'Studio Lav']]);
  assert.equal(found[0].thumb, 'https://images.igdb.com/igdb/image/upload/t_cover_big/co8.jpg');
  assert.ok(calls.filter(c => c.body.includes('search')).every(c => c.body.includes('where version_parent = null;')));
  assert.deepEqual((await call('POST', '/api/search/details', { hit: found[0] })).data, { fields: {}, links: null, partial: false });

  await call('POST', '/api/items', { type: 'game', title: 'Moss Realm', date: '2024-01-01', ref: 'game/8' });
  await call('POST', '/api/import', { source: 'howlongtobeat', items: [{ key: 'Lava Valley|PC', type: 'game', title: 'Lava Valley', platform: 'PC', date: '2024-02-01', minutes: 90 }, { key: 'Moss Realm|PC', type: 'game', title: 'Moss Realm', platform: 'PC', date: '2024-02-02' }] });
  for (let n = 0; ; n++) { if (!(await call('GET', '/api/posters')).data.pending) break; assert.ok(n < 200); await new Promise(r => setTimeout(r, 5)); }
  const { items } = (await call('GET', '/api/items', undefined, { visitor: true })).data;
  assert.deepEqual(items.map(i => [i.title, i.released, i.creator, i.url, !!i.poster]), [['Moss Realm', 2023, 'Studio Lav', 'https://www.igdb.com/games/g-8', true],
    ['Lava Valley', 2011, 'Studio Lav', 'https://www.igdb.com/games/g-9', true], ['Moss Realm', null, null, null, false]]);
  assert.ok(items.every(i => !('ref' in i)));
  assert.ok(!calls.some(c => c.url.includes('themoviedb')));
  // What was fetched is not part of the entry, so a new import sees it as unchanged.
  assert.equal((await call('GET', '/api/backup')).data.items['howlongtobeat:Lava Valley|PC'].src.released, null);

  const open = await call('GET', '/', undefined, { visitor: true }), edit = await call('GET', '/edit');
  assert.ok(open.csp.includes("img-src 'self';") && open.data.includes('https://www.igdb.com/') && edit.csp.includes(' https://images.igdb.com'));
});

test('the server without keys: games can be added by hand, and IGDB is not mentioned', async t => {
  const call = await start(t, {});
  const search = await call('POST', '/api/search', { type: 'game', q: 'Moss Realm' });
  assert.equal(search.status, 502);
  assert.match(search.data.error, /TWITCH_CLIENT_ID/);
  assert.equal((await call('POST', '/api/items', { type: 'game', title: 'Moss Realm', date: '2024-01-01', platform: 'PC', minutes: 60 })).status, 201);
  const edit = await call('GET', '/edit');
  assert.ok(!edit.csp.includes('igdb') && !edit.data.includes('href="https://www.igdb.com/"'));
});

test('visitors see the image and link of a film chosen in the search', async t => {
  const f = async url => { const u = new URL(url); return u.host === 'image.tmdb.org' ? new Response(jpg) : Response.json(u.pathname.endsWith('/external_ids') ? { imdb_id: 'tt1' } : { poster_path: '/a.jpg' }); };
  const call = await start(t, { posterOptions: { token: 't', bookDelay: 0, fetch: f } });
  await call('POST', '/api/items', { type: 'film', title: 'Made Up', date: '2024-01-01', ref: 'movie/5' });
  for (let n = 0; ; n++) { const { data } = await call('GET', '/api/posters'); if (!data.pending && !data.links) break; assert.ok(n < 200); await new Promise(r => setTimeout(r, 5)); }
  const [item] = (await call('GET', '/api/items', undefined, { visitor: true })).data.items;
  assert.ok(item.poster && item.links?.tmdb && !('ref' in item));
});

test('the chosen match gives the game its details, for replays too, but the user\'s own are kept', async t => {
  const by = name => ({ involved_companies: [{ developer: true, company: { name } }] });
  const all = [hit(7, 'Moss Realm', 2005, by('Studio Lav')), hit(8, 'Moss Realm', 2023, by('Studio Mossa'))];
  const { f } = fake(body => Response.json(/search/.test(body) ? all : all.filter(g => body.includes(`where id = ${g.id};`))));
  const call = await start(t, { twitch: { id: 'secret-id', secret: 'secret-key' }, posterOptions: { bookDelay: 0, fetch: f } });
  const game = (key, o) => ({ key, type: 'game', title: 'Moss Realm', platform: 'PC', date: '2024-01-01', ...o });
  const rows = [game('a'), game('b', { date: '2024-02-01' }), game('c', { platform: 'Xbox One' })];
  const load = async items => (await call('POST', '/api/import', { source: 'howlongtobeat', items, full: true })).data;
  const seen = async () => (await call('GET', '/api/items?edit')).data.items.map(i => [i.released, i.creator, i.ref ?? null, !!i.poster]);
  const pick = (n, work) => call('PUT', '/api/posters', { id: 'howlongtobeat:a', ref: `igdb:co${n}`, work });
  await load(rows);
  const { results } = (await call('POST', '/api/posters/search', { id: 'howlongtobeat:a', q: 'Moss Realm' })).data;
  assert.deepEqual(results.map(r => [r.work, r.label]), [['game/7', 'Moss Realm, 2005, Studio Lav'], ['game/8', 'Moss Realm, 2023, Studio Mossa']]);

  assert.equal((await pick(7, null)).status, 200);
  assert.deepEqual((await seen())[0], [null, null, null, true], 'only the image');
  assert.equal((await pick(7, 'game/7')).status, 200);
  const old = [2005, 'Studio Lav', 'game/7', true], other = [null, null, null, false];
  assert.deepEqual((await seen()).slice(0, 2), [old, old]);
  assert.deepEqual((await seen())[2].slice(0, 3), other.slice(0, 3), 'another platform can be another release');

  await call('PATCH', '/api/items', { ids: ['howlongtobeat:b'], set: { creator: 'Me' } });
  await pick(8, 'game/8');
  assert.deepEqual((await seen()).slice(0, 2), [[2023, 'Studio Mossa', 'game/8', true], [2023, 'Me', 'game/8', true]]);

  assert.equal((await load([...rows, game('d', { date: '2024-03-01' })])).unchanged, 3);
  assert.deepEqual((await seen())[3], [2023, 'Studio Mossa', 'game/8', true], 'a later replay follows along');
  for (const bad of ['movie/5', 'game/x', 5]) assert.equal((await pick(7, bad)).status, 400);
  assert.equal((await seen())[0][2], 'game/8');
});

test('a film gets the right links when another match is chosen', async t => {
  const f = async url => { const u = new URL(url), id = /\/movie\/(\d+)/.exec(u.pathname)?.[1]; return u.host === 'image.tmdb.org' ? new Response(jpg) : Response.json(u.pathname.endsWith('/external_ids') ? { imdb_id: `tt${id}` }
    : u.pathname.endsWith('/multi') ? { results: [{ id: 6, media_type: 'movie', title: 'Made Up', release_date: '1999-01-01', poster_path: '/b.jpg' }] } : { results: [], poster_path: '/b.jpg' }); };
  const call = await start(t, { posterOptions: { token: 't', bookDelay: 0, fetch: f } });
  const { id } = (await call('POST', '/api/items', { type: 'film', title: 'Made Up', date: '2024-01-01', ref: 'movie/5' })).data;
  const [r] = (await call('POST', '/api/posters/search', { id, q: 'Made Up' })).data.results;
  assert.equal((await call('PUT', '/api/posters', { id, ref: r.ref, work: r.work })).status, 200);
  const [item] = (await call('GET', '/api/items?edit')).data.items;
  assert.deepEqual([item.links, !!item.poster], [{ tmdb: 'https://www.themoviedb.org/movie/6', imdb: 'https://www.imdb.com/title/tt6/' }, true]);
});
