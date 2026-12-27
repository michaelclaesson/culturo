import test from 'node:test';
import assert from 'node:assert/strict';
import { chosenMatch, findSameWork } from '../public/works.js';
import { changedFields, formatPlayTime, parsePlayTime } from '../public/admin/entry-form.js';

const heat = { type: 'film', title: 'Heat', released: 1995 };
const finds = (entry, work) => findSameWork([entry], { ...entry, ...work }).length === 1;

test('the same work is recognised by title and year, whatever the accents and capitals', () => {
  assert.ok(finds(heat, { title: 'HEAT!' }));
  assert.ok(finds({ ...heat, titleSv: 'Hetta' }, { title: 'hetta', titleSv: null }));
  assert.ok(finds(heat, { title: 'Hetta', original: 'Heat' }));
  assert.ok(finds(heat, { released: 1996 }));
  assert.ok(finds(heat, { released: null }));
  assert.ok(!finds(heat, { released: 1986 }));
  assert.ok(!finds(heat, { type: 'series' }));
  assert.ok(!finds({ ...heat, deleted: true }, { deleted: false }));
  assert.deepEqual(findSameWork([heat], { type: 'film', title: '' }), []);
});

test('the id on TMDB or IGDB decides when both have one', () => {
  const linked = { ...heat, links: { tmdb: 'https://www.themoviedb.org/movie/949' } };
  assert.ok(finds(linked, { ref: 'movie/949', title: 'Something else' }));
  assert.ok(!finds(linked, { ref: 'movie/9' }));
  const game = { type: 'game', title: 'Portal', ref: 'game/71' };
  assert.ok(finds(game, { title: 'Something else' }));
  assert.ok(!finds(game, { ref: 'game/72' }));
});

test('two books with the same title need an author in common', () => {
  const book = { type: 'book', title: 'It', creator: 'Stephen King' };
  assert.ok(finds(book, { creator: 'King, S.' }));
  assert.ok(finds(book, { creator: null }));
  assert.ok(!finds(book, { creator: 'Alexa Chung' }));
});

test('a chosen match only applies while the entry keeps its type', () => {
  assert.equal(chosenMatch({ type: 'film', ref: 'movie/949' }), 'movie/949');
  assert.equal(chosenMatch({ type: 'game', ref: 'game/71' }), 'game/71');
  for (const wrong of [{ type: 'book', ref: 'movie/949' }, { type: 'film', ref: 'game/71' }, { type: 'game', ref: 'movie/949' }, { type: 'film' }]) assert.equal(chosenMatch(wrong), null);
});

test('only what has been changed in the form is saved', () => {
  const before = { title: 'Heat', rating: 5, creator: undefined, comment: null };
  assert.deepEqual(changedFields(before, { title: 'Heat', rating: 5, creator: null, comment: null }), {});
  assert.deepEqual(changedFields(before, { title: 'Heat 2', rating: null, creator: 'Michael Mann', comment: null }), { title: 'Heat 2', rating: null, creator: 'Michael Mann' });
});

test('playing time is written as hours, or hours and minutes', () => {
  assert.deepEqual(['11:04', '11', ' 0:30 ', '', '0'].map(parsePlayTime), [664, 660, 30, null, null]);
  assert.deepEqual([664, 660, 30, null].map(formatPlayTime), ['11:04', '11:00', '0:30', '']);
});
