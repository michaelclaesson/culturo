import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../public/summary.js';

const item = (date, rating = null, more = {}) => ({ type: 'film', title: `${date}${rating}`, date, rating, ...more });

test('årssummeringen räknar antal, betyg och speltid', () => {
  const s = summarize([
    item('2025-01-01', 5), item('2025-02-01', 1), item('2026-01-01', 4.75), item('2026-01-02', 3), item('2026-02-01'),
    item('2026-03-01', .25, { type: 'game', minutes: 90 }), item('2026-03-02', 5, { type: 'game', minutes: 30 }), item('2024-01-01', 5),
  ], '2026');
  assert.deepEqual(s.kinds, [{ type: 'film', n: 3, before: 2 }, { type: 'game', n: 2, before: 0 }]);
  assert.deepEqual([s.compared, s.totals, s.average, s.top], ['2025', [{ name: 'playTime', sum: 120, known: 2, n: 2 }], 3.25, 5]);
  assert.deepEqual(s.ratings, [1, 0, 0, 0, 0, 1, 0, 0, 1, 1]);
  assert.deepEqual(s.favourites.map(i => i.date), ['2026-03-02']);
  assert.deepEqual(s.busiest, [0, 2]);
});

test('osäkra datum är inte med alls, och datum utan månad räknas inte till någon månad', () => {
  const s = summarize([item('2026'), item('2026-12-02', 1, { unsure: true }), item('2026-12-02', 2, { unsure: true }), item('2026-05-01'), item('2026-05-02')], '2026');
  assert.deepEqual(s.months, [0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(s.busiest, [4]);
  assert.deepEqual([s.kinds[0].n, s.average], [3, null]);
});

test('omtittar ger en favorit, och namn räknas per typ', () => {
  const by = (n, type, creator) => item(`2026-01-0${n}`, 5, { type, creator, title: 'Samma', released: 2000 });
  const s = summarize([by(1, 'book', 'A'), by(2, 'book', 'A'), by(3, 'film', 'A'), by(4, 'film', 'B'), { ...by(5, 'book', 'A, C'), title: 'Annan' }], '2026');
  assert.equal(s.favourites.length, 3);
  assert.deepEqual(s.names, [{ type: 'book', name: 'A', n: 2 }]);
  assert.equal(s.compared, null);
});

test('ett filter på typ gäller hela summeringen, och för få titlar ger ingen', () => {
  const list = [1, 2, 3].map(n => item(`2026-01-0${n}`)).concat(item('2026-01-01', 5, { type: 'book' }), item('2025-01-01', 5, { type: 'book' }));
  const s = summarize(list, '2026', 'film');
  assert.deepEqual([s.kinds.length, s.compared, s.average, s.top, s.favourites], [1, null, null, null, []]);
  assert.equal(summarize(list, '2026', 'book'), null);
});

test('tid, sidor och längst räknar bara det som är känt', () => {
  const film = (n, runtime) => item(`2026-01-0${n}`, null, { runtime }), book = (n, pages) => item(`2026-02-0${n}`, null, { type: 'book', pages });
  const s = summarize([film(1, 90), film(2, 201), film(3), book(1, 300), item('2026-03-01', null, { type: 'series', runtime: 500 })], '2026');
  assert.deepEqual(s.totals, [{ name: 'watched', sum: 791, known: 3, n: 4 }, { name: 'pages', sum: 300, known: 1, n: 1 }]);
  assert.deepEqual(s.longest.map(l => [l.item.type, l.value]), [['film', 201]]);
});
