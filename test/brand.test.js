import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../lib/store.js';
import { readMatomo } from '../lib/matomo.js';
import { createApp } from '../server.js';
import { PALETTES, TOOL, fillPage } from '../lib/brand.js';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'anno-'));
const pub = f => path.join(import.meta.dirname, '../public', f);
const base = { defaultYear: 'latest', hiddenYears: [] };

test('name and theme are saved in data and survive changes that do not mention them', () => {
  const d = dir(), s = new Store(d);
  s.configure({ ...base, siteName: ' My list ', tagline: 'Hello', palette: 'pink' });
  s.configure(base);
  const { siteName, tagline, palette } = new Store(d).settings;
  assert.deepEqual({ siteName, tagline, palette }, { siteName: 'My list', tagline: 'Hello', palette: 'pink' });
  assert.equal(s.configure({ ...base, siteName: '' }).siteName, null);
  for (const bad of [{ palette: 'madeup' }, { palette: 'toString' }, { siteName: 'x'.repeat(61) }, { tagline: 5 }])
    assert.throws(() => s.configure({ ...base, ...bad }));
});

test('the page is filled in with escaped text and without leftover placeholders', async t => {
  const d = dir();
  new Store(d).configure({ ...base, siteName: '<b>"A" & $&</b>', palette: 'pink' });
  const app = createApp({ dataDir: d, password: 'a-long-password' });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  t.after(() => { app.close(); app.closeAllConnections(); });
  for (const url of ['/', '/edit', '/index.html']) {
    const html = await (await fetch(`http://127.0.0.1:${app.address().port}${url}`)).text();
    assert.ok(html.includes('<title>&#60;b&#62;&#34;A&#34; &#38; $&#38;&#60;/b&#62;</title>'));
    assert.ok(html.includes('data-palette="pink"') && !html.includes('{{') && !html.includes('undefined'));
  }
});

test('without settings, the name of the tool and the default theme are shown', () => {
  assert.equal(fillPage('{{name}} {{palette}}', { palette: 'removed' }), `${TOOL} neutral`);
});

test('custom logo: saved, shown, replaced and removed', async t => {
  const d = dir(), s = new Store(d), png = fs.readFileSync(pub('icons/pink.png')).toString('base64');
  for (const bad of ['PHN2Zz4=', 'x'.repeat(2_000_001), { file: '../secret' }]) assert.throws(() => s.configure({ ...base, logo: bad }));
  const { logo } = s.configure({ ...base, logo: png, showName: false });
  assert.deepEqual([logo.width, logo.height], [180, 180]);
  assert.deepEqual(s.configure(base).logo, logo);
  const app = createApp({ dataDir: d, password: 'a-long-password' });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  t.after(() => { app.close(); app.closeAllConnections(); });
  const get = u => fetch(`http://127.0.0.1:${app.address().port}${u}`);
  const html = await (await get('/')).text();
  assert.ok(html.includes(`<img src="/brand/${logo.file}"`) && html.includes(`rel="icon" href="/brand/${logo.file}"`) && html.includes('<span class="sr">'));
  assert.equal((await get(`/brand/${logo.file}`)).headers.get('content-type'), 'image/png');
  assert.equal((await get('/brand/secret')).status, 404);
  const file = path.join(d, 'brand', logo.file);
  s.configure({ ...base, logo: null });
  assert.equal(s.settings.logo, null);
  assert.ok(!fs.existsSync(file));
  // The file is missing but the setting is still in the server: the default logo is shown.
  assert.ok((await (await get('/')).text()).includes('<!--logo--><svg'));
});

test('each theme has colours, icons and an option in the settings', () => {
  const css = fs.readFileSync(pub('style.css'), 'utf8'), html = fs.readFileSync(pub('index.html'), 'utf8');
  for (const [key, { light, dark }] of Object.entries(PALETTES)) {
    assert.ok(css.includes(`--shell: light-dark(${light}, ${dark})`), key);
    assert.ok(html.includes(`<option value="${key}">`), key);
    for (const ext of ['svg', 'png']) assert.ok(fs.existsSync(pub(`icons/${key}.${ext}`)), key);
  }
});

test('Matomo: off without settings, only on the public page, and invalid values stop the start', async t => {
  assert.equal(readMatomo({}), null);
  assert.equal(readMatomo({ MATOMO_URL: '', MATOMO_SITE_ID: ' ' }), null);
  const matomo = readMatomo({ MATOMO_URL: 'https://stats.example.com/matomo', MATOMO_SITE_ID: '12' });
  assert.deepEqual(matomo, { url: 'https://stats.example.com/matomo/', origin: 'https://stats.example.com', host: 'stats.example.com', site: '12' });
  for (const bad of [{ MATOMO_SITE_ID: '1' }, { MATOMO_URL: 'https://a.se' }, { MATOMO_URL: 'javascript:alert(1)', MATOMO_SITE_ID: '1' }, { MATOMO_URL: 'a.se', MATOMO_SITE_ID: '1' }, { MATOMO_URL: 'https://a.se', MATOMO_SITE_ID: 'x' }])
    assert.throws(() => readMatomo(bad));
  const open = async options => {
    const app = createApp({ dataDir: dir(), password: 'a-long-password', ...options });
    await new Promise(r => app.listen(0, '127.0.0.1', r));
    t.after(() => { app.close(); app.closeAllConnections(); });
    return async u => { const r = await fetch(`http://127.0.0.1:${app.address().port}${u}`); return { csp: r.headers.get('content-security-policy'), html: await r.text() }; };
  };
  const off = await open({}), on = await open({ matomo });
  for (const { csp, html } of [await off('/'), await off('/edit'), await on('/edit')])
    assert.ok(!csp.includes('stats.example.com') && !/name="matomo"|id="consent"|consent\.js/.test(html));
  const { csp, html } = await on('/');
  for (const k of ['script', 'img', 'connect']) assert.ok(csp.includes(`${k}-src 'self' https://stats.example.com;`));
  assert.ok(html.includes('content="https://stats.example.com/matomo/" data-site="12"') && html.includes('id="consent"') && !html.includes('{{'));
});

test('CSS and JavaScript have a URL that changes with the content', async t => {
  const app = createApp({ dataDir: dir(), password: 'a-long-password' });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  t.after(() => { app.close(); app.closeAllConnections(); });
  const get = u => fetch(`http://127.0.0.1:${app.address().port}${u}`);
  const html = await (await get('/')).text(), [, version] = /\/v-([a-f0-9]{12})\/style\.css/.exec(html);
  assert.ok(!/(src|href)="\/\w+\.(js|css)"/.test(html));
  for (const f of ['style.css', 'app.js', 'i18n.js', 'admin/read-exports.js']) {
    const res = await get(`/v-${version}/${f}`);
    assert.match(res.headers.get('cache-control'), /immutable/);
    assert.equal(await res.text(), fs.readFileSync(pub(f), 'utf8'));
  }
  assert.equal((await get('/v-000000000000/app.js')).headers.get('cache-control'), 'no-store');
  assert.equal((await get(`/v-${version}/does-not-exist.js`)).status, 404);
});

test('/edit answers 403 without login and lets in someone who is logged in', async t => {
  const app = createApp({ dataDir: dir(), password: 'a-long-password' });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  t.after(() => { app.close(); app.closeAllConnections(); });
  const base = `http://127.0.0.1:${app.address().port}`;
  const get = (u, cookie = '') => fetch(base + u, { headers: { cookie } });
  const out = await get('/edit');
  assert.equal(out.status, 403);
  assert.ok((await out.text()).includes('id="login"') && !out.headers.get('content-security-policy').includes('image.tmdb.org'));
  assert.equal((await get('/edit', 'anno=9999999999999.wrong')).status, 403);
  assert.equal((await get('/')).status, 200);
  // The tools are only sent to the owner, and only on /edit.
  const hasTools = html => /id="(settings|editor|bulk|admin-tools)"|admin\.css/.test(html);
  assert.ok(!hasTools(await (await get('/edit')).text()));
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'a-long-password' }) });
  const ok = await get('/edit', login.headers.get('set-cookie').split(';')[0]);
  assert.equal(ok.status, 200);
  assert.ok(ok.headers.get('content-security-policy').includes('image.tmdb.org'));
  assert.ok(hasTools(await ok.text()));
  assert.ok(!hasTools(await (await get('/', login.headers.get('set-cookie').split(';')[0])).text()));
});
