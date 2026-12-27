import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';
import { Sessions } from '../lib/session.js';

const PASSWORD = 'a-long-password', DAY = 864e5;
const newDataDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'session-'));

async function startSite(t, dataDir = newDataDir(), password = PASSWORD) {
  const app = createApp({ dataDir, password });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => { app.close(); app.closeAllConnections(); });
  const call = (method, url, { cookie = '', body, headers } = {}) => fetch(`http://127.0.0.1:${app.address().port}${url}`,
    { method, headers: { 'Content-Type': 'application/json', cookie, ...headers }, body: body && JSON.stringify(body) });
  return {
    dataDir, call,
    async login(headers) {
      const setCookie = (await call('POST', '/api/login', { body: { password }, headers })).headers.get('set-cookie');
      return { setCookie, cookie: setCookie.split(';')[0] };
    },
    isLoggedIn: async cookie => (await call('GET', '/api/backup', { cookie })).status === 200,
  };
}

test('the cookie is only readable by the server, and only sent over HTTPS behind a proxy that uses it', async t => {
  const site = await startSite(t);
  const plain = await site.login(), secure = await site.login({ 'x-forwarded-proto': 'https' });
  assert.match(plain.setCookie, /; HttpOnly; SameSite=Strict; Max-Age=7776000$/);
  assert.match(secure.setCookie, /; HttpOnly; SameSite=Strict; Max-Age=7776000; Secure$/);
  assert.notEqual(plain.cookie, secure.cookie);
});

test('logging out ends the session on the server, but not on other devices', async t => {
  const site = await startSite(t);
  const phone = await site.login(), computer = await site.login();
  assert.match((await site.call('POST', '/api/logout', { cookie: phone.cookie })).headers.get('set-cookie'), /^anno=;.*Max-Age=0/);
  assert.equal(await site.isLoggedIn(phone.cookie), false);
  assert.equal((await site.call('POST', '/api/items', { cookie: phone.cookie, body: { type: 'film', title: 'A' } })).status, 401);
  assert.equal((await (await site.call('GET', '/api/items', { cookie: phone.cookie })).json()).admin, false);
  assert.equal(await site.isLoggedIn(computer.cookie), true);
});

test('all devices can be logged out at once, but only by someone who is logged in', async t => {
  const site = await startSite(t);
  const phone = await site.login(), computer = await site.login();
  assert.equal((await site.call('POST', '/api/logout-all')).status, 401);
  assert.equal(await site.isLoggedIn(phone.cookie), true);
  await site.call('POST', '/api/logout-all', { cookie: computer.cookie });
  assert.equal(await site.isLoggedIn(phone.cookie), false);
  assert.equal(await site.isLoggedIn(computer.cookie), false);
});

test('a login survives a restart, but not a new password, and the file cannot be used to log in', async t => {
  const first = await startSite(t), { cookie } = await first.login();
  assert.equal(await (await startSite(t, first.dataDir)).isLoggedIn(cookie), true);
  assert.equal(await (await startSite(t, first.dataDir, 'another-long-password')).isLoggedIn(cookie), false);
  const file = path.join(first.dataDir, 'sessions.json'), [saved] = Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')));
  assert.equal(await first.isLoggedIn(`anno=${saved}`), false);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('a session expires on the server too, and expired ones are cleared away', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const sessions = new Sessions(newDataDir(), PASSWORD), request = { headers: {} };
  request.headers.cookie = sessions.start(request).split(';')[0];
  t.mock.timers.setTime(89 * DAY);
  assert.equal(sessions.isLoggedIn(request), true);
  t.mock.timers.setTime(90 * DAY);
  assert.equal(sessions.isLoggedIn(request), false);
  sessions.start(request);
  assert.equal(sessions.expiryTimes.size, 1);
});

test('after ten wrong passwords, logging in is paused for a minute', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const sessions = new Sessions(newDataDir(), PASSWORD);
  for (let attempt = 1; attempt <= 10; attempt++) {
    assert.equal(sessions.tooManyFailures(), false);
    assert.equal(sessions.passwordIsCorrect('wrong'), false);
  }
  assert.equal(sessions.tooManyFailures(), true);
  t.mock.timers.setTime(60_000);
  assert.equal(sessions.tooManyFailures(), false);
  assert.equal(sessions.passwordIsCorrect(PASSWORD), true);
});
