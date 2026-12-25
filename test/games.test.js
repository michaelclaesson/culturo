import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../lib/store.js';
import { Igdb, Games, pickGame, readGame } from '../lib/igdb.js';
import { Posters, refOf, workKey } from '../lib/posters.js';
import { Links } from '../lib/links.js';
import { createApp } from '../server.js';
import { detect } from '../public/import.js';

// Alla spel här är påhittade, och IGDB svarar aldrig på riktigt.
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'games-'));
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1000)]);
const HEAD = 'Title,Platform,Completed,Retired,Start Date,Completion Date,Playthrough,Progress,Main Story,Main + Sides,Completionist,Co-Op,Multi-Player,Review,Review Notes,Added';
const line = (title, o = {}) => [title, o.platform ?? 'PC', o.completed ?? 'X', o.retired ?? '', '', o.date ?? '2024-03-02', o.play ?? 'First-Play',
  ...['progress', 'main', 'sides', 'all', 'coop', 'multi'].map(k => o[k] ?? '--'), o.review ?? '80', o.notes ?? '', o.added ?? '2024-01-01 10:00:00'].join(',');
const read = (...lines) => detect([{ name: 'HLTB_Games.csv', text: [HEAD, ...lines].join('\n') }]);

test('HowLongToBeat: bara klara spel, och betyg, datum, plattform och omspelning läses rätt', () => {
  const [{ source, full, items }] = read(line('Mossriket', { review: '90', notes: 'hemligt', platform: 'PlayStation 5' }), line('Väntar', { completed: '' }), line('Avbrutet', { retired: 'X' }),
    line('Utan datum', { date: '', review: '0', play: 'Replay' }), line('Trasigt datum', { date: '2024-02-31', review: '' }), line('Udda betyg', { review: '73' }));
  assert.deepEqual([source, full], ['howlongtobeat', true]);
  assert.deepEqual(items.map(i => [i.title, i.date, i.rating, i.detail, i.platform]), [['Mossriket', '2024-03-02', 4.5, null, 'PlayStation 5'],
    ['Utan datum', null, null, '@rewatch', 'PC'], ['Trasigt datum', null, null, null, 'PC'], ['Udda betyg', '2024-03-02', 3.75, null, 'PC']]);
  assert.ok(items.every(i => i.type === 'game') && !JSON.stringify(items).includes('hemligt'));
  assert.deepEqual(read(line('Väntar', { completed: '' })), []);
});

test('HowLongToBeat: den längsta tiden gäller, i minuter, och Progress räknas inte', () => {
  const [{ items }] = read(line('A', { sides: '11:04:15' }), line('B', { main: '1:13:00', all: '30:00:31', coop: '2:00:00' }), line('C'), line('D', { progress: '5:00:00' }), line('E', { main: '0:00:10' }), line('F', { main: '0:00:00' }));
  assert.deepEqual(items.map(i => i.minutes), [664, 1801, null, null, 1, null]);
});

test('HowLongToBeat: nyckeln ligger fast när raden ändras, och två omgångar blir två poster', () => {
  const first = line('Mossriket', { added: '2023-01-01 10:00:00' }), again = o => line('Mossriket', { added: '2024-06-01 10:00:00', play: 'Replay', ...o });
  const keys = (...l) => read(...l)[0].items.map(i => i.key);
  assert.deepEqual(keys(first), ['Mossriket|PC']);
  assert.deepEqual(keys(line('Mossriket', { added: '2023-01-01 10:00:00', date: '2020-01-01', review: '20', main: '9:00:00' })), ['Mossriket|PC']);
  // Ordningen i filen spelar ingen roll, och inte heller om den nya omgången är klar.
  assert.deepEqual(keys(again(), first), ['Mossriket|PC|2', 'Mossriket|PC']);
  assert.deepEqual(keys(again({ completed: '' }), first), ['Mossriket|PC']);
  assert.deepEqual(keys(first, line('Mossriket', { platform: 'Xbox 360' })), ['Mossriket|PC', 'Mossriket|Xbox 360']);
});

test('spel: egna ändringar och borttagningar ligger kvar efter ny import, även efter säkerhetskopia', () => {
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

test('andra typer får inga nya fält, så att en ny import av dem förblir oförändrad', () => {
  const s = new Store(dir()), film = s.create({ type: 'film', title: 'Heat', date: '2024' });
  assert.ok(!('minutes' in s.items[film.id].src) && !('platform' in s.items[film.id].src));
  assert.ok(!('minutes' in s.public()[0]) && !('platform' in s.public()[0]));
});

test('ett spel slås aldrig upp på TMDB, även om en film har samma titel', async () => {
  const calls = [], game = { type: 'game', title: 'Heat', released: 1995 }, stale = { ...game, title: 'Bytt typ', ref: 'movie/949' };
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
  assert.deepEqual([refOf(stale), refOf({ type: 'film', ref: 'game/1' }), refOf({ type: 'game', ref: 'game/1' })], [null, null, 'game/1']);
  assert.notEqual(workKey(stale), workKey({ type: 'film', title: 'Heat', ref: 'movie/949' }));
  assert.notEqual(workKey({ ...game, platform: 'PC' }), workKey({ ...game, platform: 'PlayStation 5' }));
});

const at = y => Date.UTC(y, 5, 1) / 1000;
const hit = (id, name, y, o = {}) => ({ id, name, first_release_date: at(y), platforms: [{ name: 'PC (Microsoft Windows)' }], cover: { image_id: `co${id}` }, url: `https://www.igdb.com/games/g-${id}`, ...o });

test('hellre inget omslag än fel omslag', () => {
  const on = (...names) => ({ platforms: names.map(name => ({ name })) }), pc = { title: 'Mossriket', platform: 'PC' };
  const pick = (hits, item = pc) => pickGame(hits, item)?.id;
  assert.equal(pick([hit(1, 'Mossriket II', 2020), hit(2, 'Mossriket', 2010)]), 2);
  assert.equal(pick([hit(1, 'Mossriket: Guldutgåvan', 2020)]), undefined);
  // Original och nyversion på samma plattform går inte att skilja åt, om inte en är klart mest känd eller året är känt.
  const both = [hit(1, 'Mossriket', 2005, { total_rating_count: 300 }), hit(2, 'Mossriket', 2023, { total_rating_count: 200 })];
  assert.equal(pick(both), undefined);
  assert.equal(pick(both, { ...pc, released: 2022 }), 2);
  assert.equal(pick([both[0], { ...both[1], total_rating_count: 20 }]), 1);
  assert.equal(pick([hit(1, 'Mossriket', 2005, on('PlayStation 2')), hit(2, 'Mossriket', 2023, on('PlayStation 5'))], { ...pc, platform: 'PlayStation 5' }), 2);
  // Ett spel till PS4 går att spela på PS5, men inte ett till Xbox.
  assert.equal(pick([hit(1, 'Mossriket', 2016, on('PlayStation 4'))], { ...pc, platform: 'PlayStation 5' }), 1);
  assert.equal(pick([hit(1, 'Mossriket', 2016, on('Xbox One'))], { ...pc, platform: 'PlayStation 5' }), undefined);
  assert.equal(pick([hit(1, 'Mossriket', 2016, on('Xbox Series X|S'))], { ...pc, platform: 'Xbox Series X/S' }), 1);
  assert.equal(pick([hit(1, 'Mossriket', 2016, { game_type: { type: 'Mod' } })]), undefined);
  assert.equal(pick([hit(1, 'Mossriket', 2016, { version_parent: 2 }), hit(2, 'Mossriket', 2016)]), 2);
  assert.equal(pick([hit(1, 'Moss Kingdom', 2016, { alternative_names: [{ name: 'Mossriket' }] })]), 1);
  // Känt på konsol, men på PC finns bara en okänd namne: då inget alls. En ny utgåva av det kända går bra.
  const known = hit(1, 'Mossriket', 2011, { ...on('PlayStation 3'), total_rating_count: 195 });
  assert.equal(pick([known, hit(2, 'Mossriket', 2018)]), undefined);
  assert.equal(pick([known, hit(2, 'Mossriket', 2018, { game_type: { type: 'Port' } })]), 2);
  assert.equal(pick([], pc), undefined);
  assert.deepEqual(readGame({ id: 1, name: 'A', url: 'javascript:alert(1)', cover: { image_id: '../x' } }), { id: 1, title: 'A', released: null, creator: null, url: null, cover: null });
});

const fake = (answer, { login = () => Response.json({ access_token: 'hemlig-token', expires_in: 5000 }) } = {}) => {
  const calls = [];
  const f = async (url, o = {}) => {
    calls.push({ url: String(url), body: String(o.body ?? ''), headers: o.headers ?? {} });
    const u = new URL(url);
    return u.host === 'id.twitch.tv' ? login(calls) : u.host === 'images.igdb.com' ? new Response(Buffer.concat([jpg, Buffer.from(u.pathname)])) : u.host === 'api.igdb.com' ? answer(String(o.body), calls) : new Response('', { status: 500 });
  };
  return { f, calls, igdb: new Igdb({ id: 'hemligt-id', secret: 'hemlig-nyckel', fetch: f, delay: 0 }) };
};

test('IGDB: en inloggning räcker, den förnyas när den slutar gälla, och nyckeln syns aldrig i en adress', async () => {
  let refuse = false;
  const { igdb, calls } = fake(() => { if (refuse) { refuse = false; return new Response('', { status: 401 }); } return Response.json([]); });
  await Promise.all([igdb.find('A "citat" \\ B'), igdb.find('C')]);
  const logins = () => calls.filter(c => c.url.includes('twitch')).length;
  assert.equal(logins(), 1);
  assert.ok(calls.some(c => c.body.startsWith('search "A citat B"; fields ')));
  assert.equal(calls.at(-1).headers.Authorization, 'Bearer hemlig-token');
  refuse = true;
  assert.deepEqual(await igdb.find('D'), []);
  assert.equal(logins(), 2);
  assert.ok(calls.every(c => !c.url.includes('hemlig')));
  await assert.rejects(fake(() => new Response('', { status: 401 })).igdb.find('A'), { key: 'error.igdbKeys' });
  await assert.rejects(fake(null, { login: () => new Response('', { status: 403 }) }).igdb.find('A'), { key: 'error.igdbKeys' });
  await assert.rejects(new Igdb({ id: 'x' }).find('A'), { key: 'error.igdbMissing' });
});

test('IGDB: högst fyra anrop i sekunden', async () => {
  const times = [], igdb = new Igdb({ id: 'a', secret: 'b', delay: 30, fetch: async u => String(u).includes('twitch') ? Response.json({ access_token: 't', expires_in: 5000 }) : (times.push(performance.now()), Response.json([])) });
  assert.ok(new Igdb({}).delay >= 250);
  await igdb.find('0');
  times.length = 0;
  await Promise.all(['1', '2', '3', '4'].map(q => igdb.find(q)));
  assert.ok(times.at(-1) - times[0] >= 80, String(times.at(-1) - times[0]));
});

test('tillfälliga fel sparas inte som att spelet saknas', async t => {
  t.mock.method(console, 'error', () => {});
  const item = { type: 'game', title: 'Mossriket', platform: 'PC' };
  let down = true;
  const { igdb } = fake(() => down ? new Response('', { status: 429 }) : Response.json([hit(7, 'Mossriket', 2016)])), games = new Games(dir(), { igdb, getItems: () => [item] });
  await games.sync();
  assert.equal(games.entries.size, 0);
  down = false;
  await games.sync();
  assert.equal(games.for(item).released, 2016);
  assert.deepEqual(games.for({ ...item, creator: 'Jag', url: 'https://example.com/' }), { released: 2016, creator: 'Jag', url: 'https://example.com/' });
});

const start = async (t, options) => {
  const app = createApp({ dataDir: dir(), password: 'ett-langt-losenord', ...options });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  t.after(() => { app.close(); app.closeAllConnections(); });
  let cookie = '';
  const call = async (method, url, body, { visitor = false } = {}) => {
    const res = await fetch(`http://127.0.0.1:${app.address().port}${url}`, { method, headers: { 'Content-Type': 'application/json', ...(!visitor && { cookie }) }, body: body && JSON.stringify(body) });
    if (!visitor) cookie ||= res.headers.get('set-cookie')?.split(';')[0] ?? '';
    const text = await res.text();
    assert.ok(!text.includes('hemlig'));
    return { status: res.status, csp: res.headers.get('content-security-policy'), data: url.startsWith('/api') ? JSON.parse(text) : text };
  };
  await call('POST', '/api/login', { password: 'ett-langt-losenord' });
  return call;
};

test('servern: sökning, omslag och uppgifter från IGDB når besökaren utan att något laddas utifrån', async t => {
  const maker = { involved_companies: [{ developer: true, company: { name: 'Studio Lav' } }, { developer: false, company: { name: 'Förlaget' } }] };
  const { f, calls } = fake(body => Response.json(/where id = 8;/.test(body) ? [hit(8, 'Mossriket', 2023, maker)] : /search "Mossriket"/.test(body) ? [hit(7, 'Mossriket', 2005, maker), hit(8, 'Mossriket', 2023, maker)]
    : /search "Lavadalen"/.test(body) ? [hit(9, 'Lavadalen', 2011, maker)] : []));
  const call = await start(t, { twitch: { id: 'hemligt-id', secret: 'hemlig-nyckel' }, posterOptions: { token: 'hemlig-tmdb', bookDelay: 0, fetch: f } });
  const found = (await call('POST', '/api/search', { type: 'game', q: 'Mossriket 2023' })).data.hits;
  assert.deepEqual(found.map(h => [h.ref, h.released, h.creator]), [['game/8', 2023, 'Studio Lav'], ['game/7', 2005, 'Studio Lav']]);
  assert.equal(found[0].thumb, 'https://images.igdb.com/igdb/image/upload/t_cover_big/co8.jpg');
  assert.ok(calls.filter(c => c.body.includes('search')).every(c => c.body.includes('where version_parent = null;')));
  assert.deepEqual((await call('POST', '/api/search/details', { hit: found[0] })).data, { fields: {}, links: null, partial: false });

  await call('POST', '/api/items', { type: 'game', title: 'Mossriket', date: '2024-01-01', ref: 'game/8' });
  await call('POST', '/api/import', { source: 'howlongtobeat', items: [{ key: 'Lavadalen|PC', type: 'game', title: 'Lavadalen', platform: 'PC', date: '2024-02-01', minutes: 90 }, { key: 'Mossriket|PC', type: 'game', title: 'Mossriket', platform: 'PC', date: '2024-02-02' }] });
  for (let n = 0; ; n++) { if (!(await call('GET', '/api/posters')).data.pending) break; assert.ok(n < 200); await new Promise(r => setTimeout(r, 5)); }
  const { items } = (await call('GET', '/api/items', undefined, { visitor: true })).data;
  assert.deepEqual(items.map(i => [i.title, i.released, i.creator, i.url, !!i.poster]), [['Mossriket', 2023, 'Studio Lav', 'https://www.igdb.com/games/g-8', true],
    ['Lavadalen', 2011, 'Studio Lav', 'https://www.igdb.com/games/g-9', true], ['Mossriket', null, null, null, false]]);
  assert.ok(items.every(i => !('ref' in i)));
  assert.ok(!calls.some(c => c.url.includes('themoviedb')));
  // Det som är hämtat hör inte till posten, så en ny import ser den som oförändrad.
  assert.equal((await call('GET', '/api/backup')).data.items['howlongtobeat:Lavadalen|PC'].src.released, null);

  const open = await call('GET', '/', undefined, { visitor: true }), edit = await call('GET', '/edit');
  assert.ok(open.csp.includes("img-src 'self';") && open.data.includes('https://www.igdb.com/') && edit.csp.includes(' https://images.igdb.com'));
});

test('servern utan nycklar: spel går att lägga till för hand, och IGDB nämns inte', async t => {
  const call = await start(t, {});
  const search = await call('POST', '/api/search', { type: 'game', q: 'Mossriket' });
  assert.equal(search.status, 502);
  assert.match(search.data.error, /TWITCH_CLIENT_ID/);
  assert.equal((await call('POST', '/api/items', { type: 'game', title: 'Mossriket', date: '2024-01-01', platform: 'PC', minutes: 60 })).status, 201);
  const edit = await call('GET', '/edit');
  assert.ok(!edit.csp.includes('igdb') && !edit.data.includes('href="https://www.igdb.com/"'));
});

test('besökare ser bilden och länken till en film som valts i sökningen', async t => {
  const f = async url => { const u = new URL(url); return u.host === 'image.tmdb.org' ? new Response(jpg) : Response.json(u.pathname.endsWith('/external_ids') ? { imdb_id: 'tt1' } : { poster_path: '/a.jpg' }); };
  const call = await start(t, { posterOptions: { token: 't', bookDelay: 0, fetch: f } });
  await call('POST', '/api/items', { type: 'film', title: 'Påhittad', date: '2024-01-01', ref: 'movie/5' });
  for (let n = 0; ; n++) { const { data } = await call('GET', '/api/posters'); if (!data.pending && !data.links) break; assert.ok(n < 200); await new Promise(r => setTimeout(r, 5)); }
  const [item] = (await call('GET', '/api/items', undefined, { visitor: true })).data.items;
  assert.ok(item.poster && item.links?.tmdb && !('ref' in item));
});

test('den valda träffen ger spelet uppgifter, även för omspelningar, men egna uppgifter ligger kvar', async t => {
  const by = name => ({ involved_companies: [{ developer: true, company: { name } }] });
  const all = [hit(7, 'Mossriket', 2005, by('Studio Lav')), hit(8, 'Mossriket', 2023, by('Studio Mossa'))];
  const { f } = fake(body => Response.json(/search/.test(body) ? all : all.filter(g => body.includes(`where id = ${g.id};`))));
  const call = await start(t, { twitch: { id: 'hemligt-id', secret: 'hemlig-nyckel' }, posterOptions: { bookDelay: 0, fetch: f } });
  const game = (key, o) => ({ key, type: 'game', title: 'Mossriket', platform: 'PC', date: '2024-01-01', ...o });
  const rows = [game('a'), game('b', { date: '2024-02-01' }), game('c', { platform: 'Xbox One' })];
  const load = async items => (await call('POST', '/api/import', { source: 'howlongtobeat', items, full: true })).data;
  const seen = async () => (await call('GET', '/api/items')).data.items.map(i => [i.released, i.creator, i.ref ?? null, !!i.poster]);
  const pick = (n, work) => call('PUT', '/api/posters', { id: 'howlongtobeat:a', ref: `igdb:co${n}`, work });
  await load(rows);
  const { results } = (await call('POST', '/api/posters/search', { id: 'howlongtobeat:a', q: 'Mossriket' })).data;
  assert.deepEqual(results.map(r => [r.work, r.label]), [['game/7', 'Mossriket, 2005, Studio Lav'], ['game/8', 'Mossriket, 2023, Studio Mossa']]);

  assert.equal((await pick(7, null)).status, 200);
  assert.deepEqual((await seen())[0], [null, null, null, true], 'bara bilden');
  assert.equal((await pick(7, 'game/7')).status, 200);
  const old = [2005, 'Studio Lav', 'game/7', true], other = [null, null, null, false];
  assert.deepEqual((await seen()).slice(0, 2), [old, old]);
  assert.deepEqual((await seen())[2].slice(0, 3), other.slice(0, 3), 'en annan plattform kan vara en annan utgåva');

  await call('PATCH', '/api/items', { ids: ['howlongtobeat:b'], set: { creator: 'Jag' } });
  await pick(8, 'game/8');
  assert.deepEqual((await seen()).slice(0, 2), [[2023, 'Studio Mossa', 'game/8', true], [2023, 'Jag', 'game/8', true]]);

  assert.equal((await load([...rows, game('d', { date: '2024-03-01' })])).unchanged, 3);
  assert.deepEqual((await seen())[3], [2023, 'Studio Mossa', 'game/8', true], 'en senare omspelning följer med');
  for (const bad of ['movie/5', 'game/x', 5]) assert.equal((await pick(7, bad)).status, 400);
  assert.equal((await seen())[0][2], 'game/8');
});

test('en film får rätt länkar när man väljer en annan träff', async t => {
  const f = async url => { const u = new URL(url), id = /\/movie\/(\d+)/.exec(u.pathname)?.[1]; return u.host === 'image.tmdb.org' ? new Response(jpg) : Response.json(u.pathname.endsWith('/external_ids') ? { imdb_id: `tt${id}` }
    : u.pathname.endsWith('/multi') ? { results: [{ id: 6, media_type: 'movie', title: 'Påhittad', release_date: '1999-01-01', poster_path: '/b.jpg' }] } : { results: [], poster_path: '/b.jpg' }); };
  const call = await start(t, { posterOptions: { token: 't', bookDelay: 0, fetch: f } });
  const { id } = (await call('POST', '/api/items', { type: 'film', title: 'Påhittad', date: '2024-01-01', ref: 'movie/5' })).data;
  const [r] = (await call('POST', '/api/posters/search', { id, q: 'Påhittad' })).data.results;
  assert.equal((await call('PUT', '/api/posters', { id, ref: r.ref, work: r.work })).status, 200);
  const [item] = (await call('GET', '/api/items')).data.items;
  assert.deepEqual([item.links, !!item.poster], [{ tmdb: 'https://www.themoviedb.org/movie/6', imdb: 'https://www.imdb.com/title/tt6/' }, true]);
});
