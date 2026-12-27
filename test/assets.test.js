import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Assets } from '../lib/assets.js';

function folder(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anno-'));
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(root, name), content);
  return root;
}

test('the files are read once, however many are asked for', t => {
  const assets = new Assets(folder({ 'app.js': 'app', 'page.js': 'page', 'style.css': 'style' }));
  const readFile = t.mock.method(fs, 'readFileSync');
  for (let load = 0; load < 3; load++) {
    const version = assets.version();
    for (const name of ['/app.js', '/page.js', '/style.css']) {
      assert.ok(assets.read(name));
      assert.ok(assets.isCurrent(version));
    }
  }
  assert.equal(readFile.mock.callCount(), 3);
});

test('a changed or added file is seen at once, and gives a new version', () => {
  const root = folder({ 'app.js': 'before' }), assets = new Assets(root), first = assets.version();

  fs.writeFileSync(path.join(root, 'app.js'), 'after the change');
  // The page was loaded before the change, so the new content must not be saved under the old version.
  assert.equal(String(assets.read('/app.js')), 'after the change');
  assert.ok(!assets.isCurrent(first));
  const second = assets.version();
  assert.notEqual(second, first);

  assert.equal(assets.read('/new.js'), null);
  fs.writeFileSync(path.join(root, 'new.js'), 'new');
  assert.equal(String(assets.read('/new.js')), 'new');
  assert.ok(!assets.isCurrent(second));
});
