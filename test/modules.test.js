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

test('index.html asks for exactly the modules that the public page needs', () => {
  const needed = new Set();
  const follow = file => {
    if (needed.has(file)) return;
    needed.add(file);
    const code = fs.readFileSync(path.join(publicDir, file), 'utf8');
    for (const [, imported] of code.matchAll(/^import .*'\.\/([^']+)';/gm)) follow(imported);
  };
  follow('app.js');
  needed.delete('app.js');
  const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  const preloaded = [...html.matchAll(/rel="modulepreload" href="\{\{assets\}\}\/([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(preloaded.sort(), [...needed].sort());
});
