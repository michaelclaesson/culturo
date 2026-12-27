import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../lib/store.js';
import { highlights, summarize } from '../public/summary.js';

const item = (date, rating = null, more = {}) => ({ type: 'film', title: `${date}${rating}`, date, rating, ...more });

test('the year in review counts titles, ratings and playing time', () => {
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

test('uncertain dates are left out entirely, and dates without a month do not count towards any month', () => {
  const s = summarize([item('2026'), item('2026-12-02', 1, { unsure: true }), item('2026-12-02', 2, { unsure: true }), item('2026-05-01'), item('2026-05-02')], '2026');
  assert.deepEqual(s.months, [0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(s.busiest, [4]);
  assert.deepEqual([s.kinds[0].n, s.average], [3, null]);
  // The number left out is shown, for the year before only when it is compared.
  assert.deepEqual(s.unsure, { now: 2, before: 0 });
  const list = [1, 2, 3].map(n => item(`2026-01-0${n}`)).concat(item('2025-01-01', 1, { unsure: true }), item('2025-01-01', 1, { unsure: true, type: 'book' }));
  assert.deepEqual(summarize(list, '2026').unsure, { now: 0, before: 0 });
  assert.deepEqual(summarize([...list, item('2025-02-01')], '2026', 'film').unsure, { now: 0, before: 1 });
});

test('rewatches give one favourite, and names are counted per type', () => {
  const by = (n, type, creator) => item(`2026-01-0${n}`, 5, { type, creator, title: 'Same', released: 2000 });
  const s = summarize([by(1, 'book', 'A'), by(2, 'book', 'A'), by(3, 'film', 'A'), by(4, 'film', 'B'), { ...by(5, 'book', 'A, C'), title: 'Other' }], '2026');
  assert.equal(s.favourites.length, 3);
  assert.deepEqual(s.names, [{ type: 'book', name: 'A', n: 2 }]);
  assert.equal(s.compared, null);
});

test('a type filter applies to the whole summary, and too few titles give none', () => {
  const list = [1, 2, 3].map(n => item(`2026-01-0${n}`)).concat(item('2026-01-01', 5, { type: 'book' }), item('2025-01-01', 5, { type: 'book' }));
  const s = summarize(list, '2026', 'film');
  assert.deepEqual([s.kinds.length, s.compared, s.average, s.top, s.favourites], [1, null, null, null, []]);
  assert.equal(summarize(list, '2026', 'book'), null);
});

test('the highlights count fives like the chart, and what is missing is replaced', () => {
  const names = list => highlights(summarize(list, '2026')).map(h => h.name);
  const again = [1, 2, 3].map(n => item(`2026-01-0${n}`, 5, { title: 'Same', released: 2000 })), s = summarize(again, '2026');
  assert.equal(s.favourites.length, 1);
  assert.deepEqual(highlights(s), [{ name: 'fives', n: 3 }, { name: 'average', value: 5 }]);
  const films = [1, 2, 3].map(n => item(`2026-01-0${n}`));
  assert.deepEqual(names([...films, item('2026-02-01', 4.75)]), ['average', 'month']);
  assert.deepEqual(names(films.map(i => ({ ...i, runtime: 90 }))), ['month', 'total']);
  // Two months that share the first place are not one busiest month.
  assert.deepEqual(names([...films.slice(1), item('2026-02-01'), item('2026-02-02')]), []);
  assert.deepEqual(names([1, 2, 3].map(() => item('2026'))), []);
});

test('time, pages and longest only count what is known', () => {
  const film = (n, runtime) => item(`2026-01-0${n}`, null, { runtime }), book = (n, pages) => item(`2026-02-0${n}`, null, { type: 'book', pages });
  const s = summarize([film(1, 90), film(2, 201), film(3), book(1, 300), item('2026-03-01', null, { type: 'series', runtime: 500 })], '2026');
  assert.deepEqual(s.totals, [{ name: 'watched', sum: 791, known: 3, n: 4 }, { name: 'pages', sum: 300, known: 1, n: 1 }]);
  assert.deepEqual(s.longest.map(l => [l.item.type, l.value]), [['film', 201]]);
});

test('the year in review is shown until it is turned off, and visitors get the setting', () => {
  const s = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'summary-'))), base = { defaultYear: 'latest', hiddenYears: [] };
  assert.equal(s.publicSettings().showSummary, true);
  s.configure({ ...base, showSummary: false });
  s.configure(base);
  assert.equal(s.publicSettings().showSummary, false);
  assert.throws(() => s.configure({ ...base, showSummary: 1 }));
});

test('the link for managing the site is shown until it is turned off, also after an older backup is restored', () => {
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'link-')), s = new Store(dir()), base = { defaultYear: 'latest', hiddenYears: [] };
  assert.equal(s.publicSettings().showAdminLink, true);
  s.configure({ ...base, showAdminLink: false });
  s.configure(base);
  assert.equal(s.publicSettings().showAdminLink, false);
  for (const wrong of ['', 0, null, 'false']) assert.throws(() => s.configure({ ...base, showAdminLink: wrong }));
  const copy = JSON.parse(JSON.stringify(s.backup())), other = new Store(dir());
  other.restore(copy);
  assert.equal(other.publicSettings().showAdminLink, false);
  delete copy.settings.showAdminLink;
  other.restore(copy);
  assert.equal(other.publicSettings().showAdminLink, true);
});
