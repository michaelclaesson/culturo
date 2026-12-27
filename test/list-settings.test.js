import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../lib/store.js';
import { readSort, writeSort } from '../public/sort.js';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'list-')), base = { defaultYear: 'latest', hiddenYears: [] };
const pick = s => (({ showPosters, defaultSort, defaultOrder, typeOrder }) => ({ showPosters, defaultSort, defaultOrder, typeOrder }))(s.publicSettings());
const usual = { showPosters: true, defaultSort: 'rating', defaultOrder: 'desc', typeOrder: ['film', 'series', 'book', 'game'] };
const own = { showPosters: false, defaultSort: 'date', defaultOrder: 'asc', typeOrder: ['game', 'book', 'film', 'series'] };

test('the settings for the list are saved, kept when left out, and follow a backup', () => {
  const d = dir(), s = new Store(d);
  assert.deepEqual(pick(s), usual);
  s.configure({ ...base, ...own });
  s.configure(base);
  assert.deepEqual(pick(new Store(d)), own);
  const copy = JSON.parse(JSON.stringify(s.backup())), other = new Store(dir());
  other.restore(copy);
  assert.deepEqual(pick(other), own);
  for (const k of Object.keys(own)) delete copy.settings[k];
  other.restore(copy);
  assert.deepEqual(pick(other), usual);
});

test('wrong values for the list are refused and change nothing', () => {
  const s = new Store(dir());
  for (const wrong of [{ showPosters: 1 }, { defaultSort: 'title' }, { defaultSort: null }, { defaultOrder: 'up' }, { typeOrder: 'film' }, { typeOrder: null },
    { typeOrder: ['film', 'film', 'series', 'book', 'game'] }, { typeOrder: ['film', 'series', 'book', 'opera'] }]) assert.throws(() => s.configure({ ...base, ...wrong }), JSON.stringify(wrong));
  assert.deepEqual(pick(s), usual);
});

test('a type that is missing from the saved order comes last', () => {
  const d = dir(), s = new Store(d);
  s.configure({ ...base, ...own });
  const file = path.join(d, 'anno.json'), saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  saved.settings.typeOrder = ['book', 'film', 'series'];
  fs.writeFileSync(file, JSON.stringify(saved));
  assert.deepEqual(new Store(d).publicSettings().typeOrder, ['book', 'film', 'series', 'game']);
  s.restore(saved);
  assert.deepEqual(s.publicSettings().typeOrder, ['book', 'film', 'series', 'game']);
});

test('the order in the address wins over the setting, also in older links', () => {
  const read = (q, settings) => { const { sort, asc } = readSort(new URLSearchParams(q), settings); return `${sort} ${asc ? 'asc' : 'desc'}`; };
  const oldest = { defaultSort: 'date', defaultOrder: 'asc' };
  assert.equal(read(''), 'rating desc');
  assert.equal(read('', oldest), 'date asc');
  assert.equal(read('sort=date', oldest), 'date desc');
  assert.equal(read('order=asc', oldest), 'rating asc');
  assert.equal(read('sort=title&order=up', oldest), 'date asc');
});

test('only an order that differs from the setting is written, and reads back the same', () => {
  for (const settings of [undefined, { defaultSort: 'date', defaultOrder: 'desc' }, { defaultSort: 'rating', defaultOrder: 'asc' }]) {
    for (const sort of ['rating', 'date']) for (const asc of [true, false]) {
      const q = new URLSearchParams();
      writeSort(q, { sort, asc }, settings);
      assert.deepEqual(readSort(q, settings), { sort, asc });
    }
    const q = new URLSearchParams();
    writeSort(q, readSort(q, settings), settings);
    assert.equal(String(q), '');
  }
});
