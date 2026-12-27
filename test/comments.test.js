import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../lib/store.js';
import { detect } from '../public/admin/read-exports.js';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'comments-'));
const base = { defaultYear: 'latest', hiddenYears: [] };

test('comments only reach visitors when the setting is on', () => {
  const d = dir(), s = new Store(d), { id } = s.create({ type: 'film', title: 'A', date: '2025', comment: ' One\r\nTwo ' });
  assert.equal(s.view(id).comment, 'One\nTwo');
  assert.ok(!('comment' in s.public()[0]));
  s.configure({ ...base, showComments: true });
  assert.equal(new Store(d).public()[0].comment, 'One\nTwo');
  assert.equal(s.configure(base).showComments, true, 'unchanged when not mentioned');
  assert.throws(() => s.configure({ ...base, showComments: 'yes' }));
  assert.throws(() => s.update([id], { set: { comment: 'x'.repeat(20001) } }));
  const other = new Store(dir());
  other.restore(JSON.parse(JSON.stringify(s.backup())));
  assert.equal(other.public()[0].comment, 'One\nTwo');
});

test('your own comment survives an import and Restore original, and an imported one can be restored', () => {
  const s = new Store(dir()), a = { key: 'a', type: 'film', title: 'A', date: '2025-01-01' }, b = { ...a, key: 'b', comment: 'Imported' };
  s.import('letterboxd', [a, b], { full: true });
  s.update(['letterboxd:a', 'letterboxd:b'], { set: { comment: 'Mine' } });
  assert.deepEqual(s.all().map(i => i.edited), [false, true]);
  s.import('letterboxd', [b], { full: true });
  s.update(['letterboxd:a', 'letterboxd:b'], { action: 'reset' });
  assert.deepEqual(s.all().map(i => i.comment), ['Mine', 'Imported']);
  s.update(['letterboxd:a'], { set: { comment: null } });
  assert.deepEqual(s.items['letterboxd:a'].edit, {});
});

test('Letterboxd: reviews end up on the right entry, as plain text', () => {
  const [{ items }] = detect([
    { name: 'diary.csv', text: 'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\n2025-01-03,Heat,1995,https://boxd.it/a,4,,,2025-01-01\n2025-02-03,Heat,1995,https://boxd.it/b,5,Yes,,2025-02-01\n' },
    { name: 'watched.csv', text: 'Date,Name,Year,Letterboxd URI\n2023-05-05,Alien,1979,https://boxd.it/c\n2023-05-05,Jaws,1975,https://boxd.it/d\n' },
    { name: 'reviews.csv', text: 'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Review,Tags,Watched Date\n2025-02-03,Heat,1995,https://boxd.it/b,5,Yes,"Still <i>""great""</i> &amp; I <3 it.\r\n\r\nTwice.",,2025-02-01\n2023-05-05,Alien,1979,https://boxd.it/e,,,Scary,,\n' },
    { name: 'likes/reviews.csv', text: 'Date,Name,Year,Letterboxd URI,Review\n2023-05-05,Jaws,1975,https://boxd.it/d,By someone else\n' },
  ]);
  assert.deepEqual(items.map(i => [i.title, i.comment]), [['Heat', undefined], ['Heat', 'Still "great" & I <3 it.\n\nTwice.'], ['Alien', 'Scary'], ['Jaws', undefined]]);
  assert.ok(!('comment' in items[0]), 'so that a new import leaves entries without a review unchanged');
});

test('Goodreads: reviews are imported, private notes are not', () => {
  const [{ items }] = detect([{ name: 'g.csv', text: 'Book Id,Title,Author,My Rating,Date Read,Exclusive Shelf,My Review,Private Notes\n1,A,X,4,2024/01/01,read,One<br/>Two,secret\n' }]);
  assert.equal(items[0].comment, 'One\nTwo');
  assert.ok(!JSON.stringify(items).includes('secret'));
});
