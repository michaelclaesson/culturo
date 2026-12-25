import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../lib/store.js';
import { pickSwedish } from '../lib/libris.js';

const rec = (sv, original, familyName = 'McFadden') => ({ hasTitle: [{ '@type': 'Title', mainTitle: sv }],
  instanceOf: { contribution: [{ agent: { familyName } }], ...(original && { translationOf: [{ hasTitle: [{ '@type': 'Title', mainTitle: original }] }] }) } });
const book = { title: 'The Teacher', creator: 'Freida McFadden' };

test('a Swedish title requires the right original and author, the most common wins', () => {
  assert.equal(pickSwedish([rec('Magistern', 'The teacher'), rec('Läraren', 'The teacher.'), rec('Läraren', 'The Teacher')], book), 'Läraren');
  assert.equal(pickSwedish([rec('Other', 'The teacher', 'Someone'), rec('Pojkvännen', 'The boyfriend'), rec('Unknown')], book), null);
  assert.equal(pickSwedish([rec('The Teacher (svensk utgåva)', 'The teacher')], book), null);
  assert.equal(pickSwedish([rec('Trekropparsproblemet', '三体/Three body (The Three-Body Problem)', 'Cixin')], { title: 'The Three-Body Problem', creator: 'Liu Cixin' }), 'Trekropparsproblemet');
});

test('a Swedish title is kept on import and restore, and does not count as a change', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-')), s = new Store(d), id = 'goodreads:1';
  const src = { ...book, key: '1', type: 'book', date: '2026-01-01' };
  s.import('goodreads', [src]);
  s.update([id], { set: { titleSv: 'Läraren' } });
  assert.equal(s.import('goodreads', [src]).unchanged, 1);
  s.update([id], { action: 'reset' });
  const again = new Store(d);
  assert.equal(again.public()[0].titleSv, 'Läraren');
  assert.equal(again.view(id).edited, false);
  again.update([id], { set: { titleSv: null } });
  assert.equal(again.view(id).titleSv, null);
});
