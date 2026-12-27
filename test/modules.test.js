import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const publicDir = path.join(import.meta.dirname, '..', 'public');

test('the public page only gets the tools for managing the site through the one import in page.js', () => {
  const importing = fs.readdirSync(publicDir).filter(file => file.endsWith('.js'))
    .flatMap(file => [...fs.readFileSync(path.join(publicDir, file), 'utf8').matchAll(/(?:from |import\(?\s*)'(\.\/admin\/[^']+)'/g)].map(match => `${file}: ${match[0]}`));
  assert.deepEqual(importing, ["page.js: import('./admin/admin.js'"]);
});
