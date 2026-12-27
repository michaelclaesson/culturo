import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Languages } from '../lib/languages.js';
import { Store } from '../lib/store.js';
import { createApp } from '../server.js';

const root = path.join(import.meta.dirname, '..');
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lang-'));
const load = f => JSON.parse(fs.readFileSync(path.join(root, 'lang', f), 'utf8'));
const english = load('en.json');
const holes = s => [...s.matchAll(/\{\w+\}/g)].map(m => m[0]).sort().join();

test('each included language has all texts and the same placeholders', () => {
  for (const f of fs.readdirSync(path.join(root, 'lang'))) {
    const own = load(f), missing = Object.keys(english).filter(k => !own[k]);
    assert.deepEqual(missing, [], `${f} lacks texts`);
    for (const [k, v] of Object.entries(own)) {
      // Languages with more forms than one and other may have their own, such as "few".
      const like = english[k] ?? english[k.replace(/\.\w+$/, '.other')];
      assert.ok(like, `${f}: unknown text ${k}`);
      assert.equal(holes(v), holes(like), `${f}: ${k}`);
    }
  }
});

test('all texts used in the code exist', () => {
  const read = f => fs.readFileSync(path.join(root, f), 'utf8'), used = new Set();
  for (const [, k] of read('public/index.html').matchAll(/\{\{t\.([\w.]+)\}\}/g)) used.add(k);
  for (const f of ['server.js', ...['lib', 'public'].flatMap(d => fs.readdirSync(path.join(root, d), { recursive: true }).filter(n => n.endsWith('.js')).map(n => `${d}/${n}`))])
    for (const [, k] of read(f).matchAll(/(?:\bt|\w*Error|Problem|Fatal|fail)\('([a-z]\w*(?:\.\w+)*)'|'(?=error\.)([\w.]+)'/g)) if (k) used.add(k);
  // Keys may also be kept in a table, such as { film: 'images.pickFilm' }.
  const groups = [...new Set(Object.keys(english).filter(k => k.includes('.')).map(k => k.split('.')[0]))].join('|');
  for (const f of fs.readdirSync(path.join(root, 'public'), { recursive: true }).filter(n => n.endsWith('.js')))
    for (const [, k] of read(`public/${f}`).matchAll(new RegExp(`'((?:${groups})\\.\\w+(?:\\.\\w+)*)'`, 'g'))) used.add(k);
  assert.ok(used.size > 150);
  assert.deepEqual([...used].filter(k => !english[k] && !english[`${k}.other`]), []);
});

test('custom language files in data/lang can be chosen, and gaps are filled with English', async t => {
  const d = dir();
  fs.mkdirSync(path.join(d, 'lang'));
  const put = (f, text) => fs.writeFileSync(path.join(d, 'lang', f), text);
  put('pl.json', JSON.stringify({ language: 'Polski', 'action.close': 'Zamknij', 'bulk.count.few': '{n} zaznaczone', 'action.save': '</script><b>' }));
  put('sv.json', JSON.stringify({ 'action.close': 'Slå igen' }));
  put('de.json', '{ broken');
  put('../lang/x y.json', '{}');
  const all = new Languages(d), pl = all.get('pl');
  t.mock.method(console, 'error', () => {});
  assert.deepEqual(all.list(), [{ code: 'en', name: 'English' }, { code: 'pl', name: 'Polski' }, { code: 'sv', name: 'Svenska' }]);
  assert.deepEqual([pl.t('action.close'), pl.t('action.cancel'), pl.t('bulk.count', { n: 3 }), pl.t('bulk.count', { n: 5 })], ['Zamknij', 'Cancel', '3 zaznaczone', '5 selected']);
  assert.deepEqual([all.get('sv').t('action.close'), all.get('sv').t('action.cancel')], ['Slå igen', 'Avbryt']);
  for (const code of ['de', 'fi', '../en', undefined]) assert.equal(all.get(code).code, 'en');

  new Store(d).configure({ defaultYear: 'latest', hiddenYears: [], language: 'pl' });
  const app = createApp({ dataDir: d, password: 'a-long-password' });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  t.after(() => { app.close(); app.closeAllConnections(); });
  const base = `http://127.0.0.1:${app.address().port}`, html = await (await fetch(base)).text();
  assert.ok(html.includes('<html lang="pl"') && html.includes('>Zamknij<') && !html.includes('</script><b>') && !html.includes('{{'));
  assert.equal((await (await fetch(base + '/api/backup')).json()).error, 'You are not logged in');
  assert.throws(() => new Store(d).configure({ defaultYear: 'latest', hiddenYears: [], language: '../en' }));
});

test('new installations are in English, older ones stay in Swedish', () => {
  assert.equal(new Store(dir()).settings.language, 'en');
  const d = dir(), src = { type: 'series', title: 'A', date: '2024' };
  const item = (source, detail) => ({ source, src: { ...src, detail }, edit: {} });
  fs.writeFileSync(path.join(d, 'anno.json'), JSON.stringify({ version: 1, settings: { defaultYear: 'latest', hiddenYears: [], palette: 'rosa' }, items: {
    'trakt:1': item('trakt', 'Säsong 1–3, 5'), 'trakt:2': item('trakt', 'Specialavsnitt'), 'letterboxd:film|a': item('letterboxd', 'Omtitt'), 'manual:1': item('manual', 'Säsong 1') } }));
  const s = new Store(d);
  assert.deepEqual([s.settings.language, s.settings.palette], ['sv', 'pink']);
  assert.deepEqual(s.all().map(i => i.detail), ['@seasons 1–3, 5', '@specials', '@rewatch', 'Säsong 1']);
});
