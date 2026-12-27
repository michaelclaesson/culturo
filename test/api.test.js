import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PUBLIC_ROUTES, createRoutes } from '../lib/api.js';
import { createApp } from '../server.js';

const routes = Object.keys(createRoutes({ catalog: {}, sessions: {} }));

test('only these routes are open to visitors', () => {
  assert.deepEqual([...PUBLIC_ROUTES].sort(), ['GET /api/items', 'POST /api/login', 'POST /api/logout']);
  for (const route of PUBLIC_ROUTES) assert.ok(routes.includes(route), route);
});

test('all other routes require login, also those that do not exist', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anno-'));
  const app = createApp({ dataDir, password: 'a-long-password' });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());

  const protectedRoutes = routes.filter(route => !PUBLIC_ROUTES.has(route));
  assert.ok(protectedRoutes.length > 10);
  for (const route of [...protectedRoutes, 'GET /api/missing', 'DELETE /api/items', 'GET /api/toString']) {
    const [method, pathname] = route.split(' ');
    const response = await fetch(`http://127.0.0.1:${app.address().port}${pathname}`, {
      method, ...(method !== 'GET' && { headers: { 'Content-Type': 'application/json' }, body: '{}' }),
    });
    assert.equal(response.status, 401, route);
    assert.deepEqual(Object.keys(await response.json()), ['error'], route);
  }
  assert.ok(!fs.existsSync(path.join(dataDir, 'anno.json')));
});
