import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseYear, findEntries, isPublic, sortEntries, typesIn, yearsIn } from '../public/selection.js';

const heat = { type: 'film', title: 'Heat', creator: 'Michael Mann', date: '2024-03-01', rating: 5 };
const dune = { type: 'book', title: 'Dune', creator: 'Frank Herbert', date: '2024-01-01', rating: 4 };
const alien = { type: 'film', title: 'Alien', creator: 'Ridley Scott', date: '2023', rating: 4 };
const undated = { type: 'game', title: 'Portal', creator: 'Valve', date: null, rating: null };
const all = [heat, dune, alien, undated];
const titles = entries => entries.map(entry => entry.title);

test('the year: what was asked for, then the setting, then the latest that is not hidden', () => {
  const years = yearsIn(all), latest = { defaultYear: 'latest' };
  assert.deepEqual(years, { dated: ['2024', '2023'], hasUndated: true });
  assert.equal(chooseYear('2023', years, latest), '2023');
  assert.equal(chooseYear('all', years, latest), 'all');
  assert.equal(chooseYear('none', years, latest), 'none');
  assert.equal(chooseYear('none', yearsIn([heat]), latest), '2024');
  for (const wrong of [null, '1999', 'abc']) {
    assert.equal(chooseYear(wrong, years, latest), '2024');
    assert.equal(chooseYear(wrong, years, { defaultYear: '2023' }), '2023');
    assert.equal(chooseYear(wrong, years, { defaultYear: '1999' }), '2024');
  }
});

test('the year when the latest is hidden, when all are, and when the list is empty', () => {
  const years = yearsIn(all);
  assert.equal(chooseYear(null, years, { defaultYear: 'latest', hiddenYears: ['2024'] }), '2023');
  assert.equal(chooseYear(null, years, { defaultYear: 'latest', hiddenYears: ['2024', '2023'] }), '2024');
  assert.equal(chooseYear('2024', yearsIn([]), { defaultYear: 'latest' }), 'all');
  assert.equal(chooseYear(null, yearsIn([undated]), { defaultYear: 'latest' }), 'all');
});

test('only types that exist in the year can be chosen, in the order from the settings', () => {
  assert.deepEqual(typesIn(all, '2024'), ['film', 'book']);
  assert.deepEqual(typesIn(all, '2024', ['game', 'book', 'series', 'film']), ['book', 'film']);
  assert.deepEqual(typesIn(all, 'all'), ['film', 'book', 'game']);
});

test('visitors never see what is deleted, hidden, without a date or from a hidden year', () => {
  assert.equal(isPublic(heat, []), true);
  assert.equal(isPublic(heat, ['2024']), false);
  assert.equal(isPublic(alien, ['2023']), false);
  assert.equal(isPublic(undated, []), false);
  assert.equal(isPublic({ ...heat, hidden: true }, []), false);
  assert.equal(isPublic({ ...heat, deleted: true }, []), false);
});

test('a search finds entries with all the words, whatever the order', () => {
  const find = (choice, entries = all) => titles(findEntries(entries, { year: 'all', status: '', search: '', ...choice },
    { language: 'en', searchText: entry => `${entry.title} ${entry.creator}` }));
  assert.deepEqual(find({ search: ' MANN heat ' }), ['Heat']);
  assert.deepEqual(find({ search: 'heat scott' }), []);
  assert.deepEqual(find({ year: '2024' }), ['Heat', 'Dune']);
  assert.deepEqual(find({ year: 'none' }), ['Portal']);
  assert.deepEqual(find({ status: 'unrated' }), ['Portal']);
  const deleted = { ...dune, title: 'Deleted', deleted: true };
  assert.deepEqual(find({}, [heat, deleted]), ['Heat']);
  assert.deepEqual(find({ status: 'deleted' }, [heat, deleted]), ['Deleted']);
});

test('the order: ties are settled by the other value and then the title, and what is missing comes last', () => {
  const order = (sort, asc, entries = all) => titles(sortEntries(entries, { sort, asc }, (a, b) => a.title.localeCompare(b.title)));
  assert.deepEqual(order('rating', false), ['Heat', 'Dune', 'Alien', 'Portal']);
  assert.deepEqual(order('rating', true), ['Dune', 'Alien', 'Heat', 'Portal']);
  assert.deepEqual(order('date', false), ['Heat', 'Dune', 'Alien', 'Portal']);
  assert.deepEqual(order('date', true), ['Alien', 'Dune', 'Heat', 'Portal']);
  assert.deepEqual(order('rating', true, [{ ...heat, title: 'B' }, { ...heat, title: 'A' }]), ['A', 'B']);
  assert.deepEqual(titles(all), ['Heat', 'Dune', 'Alien', 'Portal'], 'the list itself is not changed');
});
