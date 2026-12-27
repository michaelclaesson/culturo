import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Posters } from '../lib/posters.js';

const DAY = 864e5, KEY = 'film|heat|1995|';
const film = { type: 'film', title: 'Heat', released: 1995 };
const image = (letter, size = 1000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(size, letter)]);
const tooLarge = () => new Response(image('b', 2 * 1024 * 1024)), gone = () => new Response('', { status: 404 }), notAnImage = () => new Response('<p>'.repeat(500));

// With and without small images, since that also decides which size is fetched.
const modes = [true, false].map(convertTmdb => ({ convertTmdb, converter: { ready: async () => true, convert: async data => Buffer.from('small ' + data.toString('latin1', 3, 5)) } }));

// A site with a poster fetched 151 days ago. answers has what TMDB says for each address, and otherwise finds nothing.
async function setup(t, mode, { manual = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'culturo-refresh-')), calls = [], answers = {};
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const posters = new Posters(dir, { token: 't', bookDelay: 0, tmdbDelay: 0, getItems: () => [film], ...mode, fetch: async url => {
    const { host, pathname } = new URL(url);
    calls.push(host === 'image.tmdb.org' ? pathname.slice(5) : 'search');
    const answer = answers[calls.at(-1)] ?? answers[calls.at(-1).replace(/^w\d+/, '')];
    return answer ? answer() : host === 'image.tmdb.org' ? new Response(image('a')) : Response.json({ results: [] });
  } });
  await posters.choose(film, 'tmdb:/old.jpg');
  await posters.makingSmall;
  const entry = () => posters.entries.get(KEY);
  if (!manual) delete entry().manual;
  entry().at -= 151 * DAY;
  calls.length = 0;
  const files = () => [fs.readdirSync(posters.dir), fs.readdirSync(posters.smallDir)];
  const refresh = async () => { await posters.sync(); await posters.makingSmall; };
  return { posters, entry, files, refresh, calls, answers };
}

for (const [reason, answer] of Object.entries({ 'too large': tooLarge, gone, 'not an image': notAnImage, 'not answering': () => new Response('', { status: 503 }) })) {
  test(`a poster that is ${reason} when it is fetched again keeps the image, the small image and the choice`, async t => {
    for (const mode of modes) {
      const { posters, entry, files, refresh, answers } = await setup(t, mode);
      const before = files(), shown = posters.shownFileFor(film);
      answers['/old.jpg'] = answer;
      await refresh();
      assert.deepEqual([files(), posters.shownFileFor(film)], [before, shown]);
      assert.deepEqual([entry().ref, entry().manual], ['tmdb:/old.jpg', true]);
      assert.deepEqual(new Posters(path.dirname(posters.dir), { getItems: () => [film] }).backup()[KEY], { ref: 'tmdb:/old.jpg', manual: true }, 'also after a restart');
    }
  });
}

test('a poster that could not be fetched again is tried now and then, not at every change', async t => {
  const { entry, refresh, calls, answers } = await setup(t, modes[1]);
  answers['/old.jpg'] = gone;
  await refresh();
  assert.equal(calls.length, 1);
  await refresh();
  assert.equal(calls.length, 1);
  entry().failedAt -= 8 * DAY;
  delete answers['/old.jpg'];
  await refresh();
  assert.equal(calls.length, 2);
  assert.ok(!('failedAt' in entry()) && Date.now() - entry().at < DAY);
});

test('the smaller size is used when the larger one is too large', async t => {
  const { posters, entry, refresh, calls, answers } = await setup(t, modes[0]);
  answers['w342/old.jpg'] = tooLarge;
  answers['w185/old.jpg'] = () => new Response(image('c'));
  await refresh();
  assert.deepEqual(calls, ['w342/old.jpg', 'w185/old.jpg']);
  assert.deepEqual(fs.readFileSync(path.join(posters.dir, posters.fileFor(film))), image('c'));
  assert.ok(entry().manual && !entry().failedAt);
});

test('a poster found by itself is replaced when it is gone, but only by one that can be fetched', async t => {
  const found = () => Response.json({ results: [{ title: 'Heat', release_date: '1995-01-01', poster_path: '/new.jpg' }] });
  for (const mode of modes) for (const works of [true, false]) {
    const { posters, entry, refresh, files, answers } = await setup(t, mode, { manual: false });
    Object.assign(answers, { '/old.jpg': gone, search: found, '/new.jpg': works ? () => new Response(image('n')) : gone });
    await refresh();
    assert.equal(entry().ref, works ? 'tmdb:/new.jpg' : 'tmdb:/old.jpg');
    assert.ok(posters.fileFor(film));
    assert.equal(files()[0].length, 1);
  }
});

test('a restored choice whose image cannot be fetched is remembered', async t => {
  const { posters, entry, refresh, calls, answers } = await setup(t, modes[0]);
  answers['/other.jpg'] = gone;
  posters.restore({ [KEY]: { ref: 'tmdb:/other.jpg', manual: true } });
  await refresh();
  const tries = calls.length;
  await refresh();
  assert.equal(calls.length, tries);
  assert.deepEqual([entry().ref, entry().manual, posters.fileFor(film)], ['tmdb:/other.jpg', true, null]);
});
