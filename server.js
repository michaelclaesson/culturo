import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash, createHmac, scryptSync, timingSafeEqual, randomBytes } from 'node:crypto';
import { Store, InputError, clean } from './lib/store.js';
import { Languages } from './lib/languages.js';
import { Posters, refOf, titleKey, workKey } from './lib/posters.js';
import { Links } from './lib/links.js';
import { Details } from './lib/details.js';
import { Games, Igdb } from './lib/igdb.js';
import { Share, SIZE } from './lib/share.js';
import { TOOL, fillPage } from './lib/brand.js';
import { readMatomo } from './lib/matomo.js';
import { Search } from './lib/search.js';
import { swedishTitle } from './lib/libris.js';

const ROOT = path.join(import.meta.dirname, 'public');
const MAX_BODY = 15 * 1024 * 1024;
const SESSION_DAYS = 90;
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

// Whether missing images, links and details are looked up by themselves. A typo must not start hundreds of lookups.
export function readAuto(value) {
  const v = (value ?? '').trim().toLowerCase();
  if (['', 'true'].includes(v)) return true;
  if (v === 'false') return false;
  throw new Error('AUTO_FETCH must be true or false.');
}

export function createApp({ dataDir, password, posterOptions, autoFetch: auto = true, googleKey = null, twitch = null, matomo = null }) {
  if (!password || password.length < 12) throw new Error('ADMIN_PASSWORD must be set and at least 12 characters long.');
  const store = new Store(dataDir), languages = new Languages(dataDir);
  // A visitor may have chosen another language than the site's under the cog.
  const languageFor = req => {
    const own = /(?:^|;\s*)language=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
    return languages.get(languages.has(own) ? own : store.settings.language);
  };

  const igdb = new Igdb({ ...twitch, ...(posterOptions?.fetch && { fetch: posterOptions.fetch }) });
  const games = new Games(dataDir, { igdb, auto, getItems: () => store.all() });
  const posters = new Posters(dataDir, { ...posterOptions, games, auto, getItems: () => store.all() });
  const links = new Links(dataDir, { posters, auto, getItems: () => store.all() });
  const details = new Details(dataDir, { posters, links, auto, getItems: () => store.all() });
  const search = new Search({ posters, igdb, googleKey, fetch: posterOptions?.fetch });
  if (posterOptions) { posters.start(); links.start(); games.start(); details.start(); }
  // ids are the entries to look up even when automatic fetching is off, since the user has asked for them.
  const syncWorks = ids => { if (posterOptions) { posters.sync(ids); links.sync(ids); games.sync(ids); details.sync(ids); } };
  const extras = i => ({ poster: posters.fileFor(i), links: links.for(i), ...games.for(i), ...details.for(i) });
  const withExtras = i => ({ ...i, ...extras(i) });
  // The chosen match never leaves the server, but is needed to find the image and links for visitors.
  const forVisitors = i => ({ ...i, ...extras(store.view(i.id)) });

  const share = new Share(dataDir, { getItems: () => store.public(), getSettings: () => store.settings, posterOf: i => posters.fileFor(store.view(i.id)) });

  // What is shown when a link to the page is shared. The services require full addresses.
  function preview(req, year, language) {
    const host = /^[\w.:[\]-]+$/.test(req.headers.host ?? '') ? req.headers.host : null;
    const base = host ? `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${host}` : '';
    const plan = share.get(year), own = plan.year !== 'all';
    return {
      url: base + (own ? `/?year=${plan.year}` : '/'),
      ...(own && { year: plan.year, description: new Intl.ListFormat(language.code).format(Object.entries(plan.counts).map(([type, n]) => language.t(`share.${type}`, { n }))) + '.' }),
      ...(plan.ready && { image: `${base}/share/${plan.key}.jpg`, ...SIZE }),
      base,
    };
  }

  // Ties the entry to the work the image belongs to, so that details and links follow along.
  // Rewatches and replays shared the image with the entry, so they are tied too.
  async function chooseWork(item, ref, work) {
    const linked = { ...item, ...clean({ ref: work }) };
    if (!refOf(linked)) throw new InputError('error.image');
    await posters.choose(linked, ref);
    if (!Object.hasOwn(store.items, item.id)) throw new InputError('error.gone');
    const same = store.all().filter(i => i.id === item.id || (workKey(i) === workKey(item) && titleKey(i) === titleKey(item)));
    store.update(same.map(i => i.id), { set: { ref: work } });
    // If the details cannot be fetched now, it is done in the background.
    try {
      if (item.type === 'game') await games.get(linked, { fresh: true });
      else await links.fetch([linked]);
    } catch (e) { console.error(e.message); }
    syncWorks(same.map(i => i.id));
  }

  // A rewatch imported later gets the work already chosen for the entry with the same title and year.
  function linkImported(before) {
    const chosen = new Map(), found = new Map();
    for (const i of store.all()) if (store.items[i.id].edit.ref && refOf(i)) chosen.set(titleKey(i), (chosen.get(titleKey(i)) ?? new Set()).add(i.ref));
    for (const i of store.all()) {
      const refs = !before.has(i.id) && !i.ref && chosen.get(titleKey(i));
      if (refs?.size === 1) { const [ref] = refs; found.set(ref, [...found.get(ref) ?? [], i.id]); }
    }
    for (const [ref, ids] of found) store.update(ids, { set: { ref } });
  }

  // The file is missing if only anno.json was moved. Show the default logo then.
  const logoFile = () => {
    const f = store.settings.logo && path.join(dataDir, 'brand', path.basename(store.settings.logo.file));
    return f && fs.existsSync(f) ? f : null;
  };

  const saltFile = path.join(dataDir, 'secret');
  if (!fs.existsSync(saltFile)) fs.writeFileSync(saltFile, randomBytes(32), { mode: 0o600 });
  const salt = fs.readFileSync(saltFile);
  // The key depends on the password, so changing the password logs everyone out.
  const key = scryptSync(password, salt, 32);
  const sign = exp => createHmac('sha256', key).update(String(exp)).digest('base64url');

  // Only files that actually exist in public can be fetched.
  const files = new Map();
  const scan = () => {
    for (const f of fs.readdirSync(ROOT, { recursive: true, withFileTypes: true })) {
      if (!f.isFile()) continue;
      const full = path.join(f.parentPath, f.name);
      files.set('/' + path.relative(ROOT, full).split(path.sep).join('/'), full);
    }
  };
  scan();

  // CSS and JavaScript get a URL that changes with the content. A proxy such as Cloudflare could otherwise
  // let the browser keep an old version for hours. Imports between the files resolve to the same folder.
  const version = () => {
    const hash = createHash('sha256');
    for (const [name, file] of [...files].sort(([a], [b]) => a < b ? -1 : 1)) if (/\.(js|css)$/.test(name)) hash.update(name).update(fs.readFileSync(file));
    return hash.digest('hex').slice(0, 12);
  };

  const authed = req => {
    const m = /(?:^|;\s*)anno=(\d+)\.([\w-]+)/.exec(req.headers.cookie ?? '');
    if (!m || Number(m[1]) < Date.now()) return false;
    const a = Buffer.from(m[2]), b = Buffer.from(sign(m[1]));
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const cookie = (req, value, maxAge) => `anno=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`
    + (req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '');

  let failures = [];
  const tooMany = () => (failures = failures.filter(t => t > Date.now() - 60_000)).length >= 10;

  function send(req, res, status, body, headers = {}) {
    let data = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const type = headers['Content-Type'] ??= 'application/json; charset=utf-8';
    if (data.length > 1024 && /text|json|svg/.test(type) && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
      data = gzipSync(data);
      headers['Content-Encoding'] = 'gzip';
    }
    res.writeHead(status, {
      'Content-Length': data.length, 'Vary': 'Accept-Encoding, Cookie',
      'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Content-Security-Policy': CSP,
      ...headers,
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  async function body(req) {
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new InputError('error.json');
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      if ((size += c.length) > MAX_BODY) throw new InputError('error.tooLarge');
      chunks.push(c);
    }
    try {
      const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (v && typeof v === 'object') return v;
    } catch { /* falls through */ }
    throw new InputError('error.json');
  }

  async function handle(req, res) {
    const { pathname, searchParams } = new URL(req.url, 'http://x');
    const route = `${req.method} ${pathname}`;
    const admin = authed(req), language = languageFor(req), { t } = language;
    const noStore = { 'Cache-Control': 'private, no-store' };

    if (route === 'GET /api/items')
      return send(req, res, 200, {
        admin, settings: admin ? store.settings : store.publicSettings(),
        items: admin ? store.all().map(withExtras) : store.public().map(forVisitors),
      }, noStore);

    if (route === 'POST /api/login') {
      const given = (await body(req)).password;
      if (tooMany()) return send(req, res, 429, { error: t('error.attempts') });
      const ok = typeof given === 'string' && given.length < 1000
        && timingSafeEqual(scryptSync(given, salt, 32), key);
      if (!ok) {
        failures.push(Date.now());
        return send(req, res, 401, { error: t('error.password') });
      }
      const exp = Date.now() + SESSION_DAYS * 864e5;
      return send(req, res, 200, { ok: true }, { 'Set-Cookie': cookie(req, `${exp}.${sign(exp)}`, SESSION_DAYS * 86400) });
    }
    if (route === 'POST /api/logout') return send(req, res, 200, { ok: true }, { 'Set-Cookie': cookie(req, '', 0) });

    if (pathname.startsWith('/api/')) {
      if (!admin) return send(req, res, 401, { error: t('error.login') });
      if (route === 'POST /api/items') {
        const b = await body(req), made = store.create(b);
        if (links.knows(made)) posters.inherit(made);
        posters.suggest(made, b.poster);
        syncWorks([made.id]);
        return send(req, res, 201, withExtras(made), noStore);
      }
      if (route === 'POST /api/search' || route === 'POST /api/search/details') {
        const b = await body(req);
        try {
          return send(req, res, 200, route.endsWith('details') ? await search.details(b.hit, { swedish: b.swedish === true }) : await search.find(b.type, b.q), noStore);
        } catch (e) {
          if (e instanceof InputError) throw e;
          console.error(e.message);
          return send(req, res, 502, { error: t(e.key ?? (b.type === 'game' ? 'error.igdb' : 'error.tmdb')) });
        }
      }
      if (route === 'PUT /api/settings') return send(req, res, 200, store.configure(await body(req)), noStore);
      if (route === 'GET /api/share') return send(req, res, 200, { images: share.all().filter(p => !p.ready) }, noStore);
      if (route === 'PUT /api/share') {
        const b = await body(req);
        return send(req, res, 200, { saved: share.save(b.key, b.image) }, noStore);
      }
      if (route === 'GET /api/posters') {
        const { pending, error } = posters.status();
        return send(req, res, 200, { pending: Math.max(pending, games.pending()), links: links.pending(), details: details.pending(), error: error && t(error) }, noStore);
      }
      if (route === 'POST /api/posters/search' || route === 'PUT /api/posters') {
        const b = await body(req);
        if (typeof b.id !== 'string' || !Object.hasOwn(store.items, b.id)) throw new InputError('error.gone');
        const item = store.view(b.id);
        try {
          if (route.startsWith('PUT')) {
            if (b.work != null) await chooseWork(item, b.ref, b.work); else await posters.choose(item, b.ref);
            return send(req, res, 200, { ok: true }, noStore);
          }
          const q = typeof b.q === 'string' ? b.q.trim().slice(0, 300) : '';
          if (!q) throw new InputError('error.query');
          return send(req, res, 200, { results: await posters.candidates(item, q) }, noStore);
        } catch (e) {
          if (e instanceof InputError) throw e;
          console.error(e.message);
          return send(req, res, 502, { error: t(e.key ?? 'error.imageService') });
        }
      }
      if (route === 'PATCH /api/items') {
        const b = await body(req);
        const items = store.update(b.ids, b);
        syncWorks();
        return send(req, res, 200, { items: items.map(withExtras) }, noStore);
      }
      if (route === 'POST /api/swedish') {
        const { ids } = await body(req);
        if (!Array.isArray(ids) || !ids.length || ids.length > 5) throw new InputError('error.fiveBooks');
        const missing = id => typeof id === 'string' && Object.hasOwn(store.items, id) && store.view(id).type === 'book' && !store.view(id).titleSv;
        const found = await Promise.all(ids.filter(missing).map(async id => [id, await swedishTitle(store.view(id))]));
        // A custom title may have been entered while the search was running.
        const items = found.filter(([id, titleSv]) => titleSv && missing(id)).flatMap(([id, titleSv]) => store.update([id], { set: { titleSv } }));
        return send(req, res, 200, { items: items.map(withExtras) }, noStore);
      }
      if (route === 'POST /api/links') {
        const { ids } = await body(req);
        if (!Array.isArray(ids) || !ids.length || ids.length > 20) throw new InputError('error.noItems');
        try {
          const found = await links.fetch(ids.filter(id => typeof id === 'string' && Object.hasOwn(store.items, id)).map(id => store.view(id)));
          return send(req, res, 200, { found }, noStore);
        } catch (e) {
          console.error(e.message);
          return send(req, res, 502, { error: t(e.key ?? 'error.tmdb') });
        }
      }
      // Fetches the details again for one type at a time, even those that are already there.
      if (route === 'POST /api/details') {
        const { ids } = await body(req);
        if (!Array.isArray(ids) || !ids.length || ids.length > 20) throw new InputError('error.noItems');
        const items = ids.filter(id => typeof id === 'string' && Object.hasOwn(store.items, id)).map(id => store.view(id));
        const played = items.filter(i => i.type === 'game');
        try {
          const got = await Promise.all(played.map(i => games.get(i, { fresh: true })));
          const found = got.filter(e => e.id).length + await details.fetch(items);
          // Images already there are kept. Missing ones are fetched in the background.
          if (!auto) syncWorks(items.map(i => i.id));
          return send(req, res, 200, { found }, noStore);
        } catch (e) {
          console.error(e.message);
          return send(req, res, 502, { error: t(e.key ?? (played.length ? 'error.igdb' : 'error.details')) });
        }
      }
      if (route === 'POST /api/import') {
        const b = await body(req);
        const before = new Set(Object.keys(store.items)), dry = b.dry === true, count = store.import(b.source, b.items, { full: b.full === true, dry });
        if (!dry) { linkImported(before); syncWorks(); }
        return send(req, res, 200, count, noStore);
      }
      if (route === 'POST /api/restore') {
        const { copy, dry } = await body(req);
        posters.check(copy?.posters);
        const count = store.restore(copy, { dry: dry === true });
        if (dry !== true) {
          posters.restore(copy.posters);
          syncWorks();
        }
        return send(req, res, 200, count, noStore);
      }
      // One image at a time, so that many images fit despite the limit on how much can be sent.
      if (route === 'POST /api/restore/image') {
        const b = await body(req);
        posters.restoreImage(b.key, b);
        return send(req, res, 200, { ok: true }, noStore);
      }
      if (route === 'GET /api/backup')
        return send(req, res, 200, JSON.stringify({ ...store.backup(), posters: posters.backup({ images: searchParams.has('images') }) }, null, 1), {
          ...noStore, 'Content-Disposition': `attachment; filename="culturo-${new Date().toISOString().slice(0, 10)}.json"`,
        });
      return send(req, res, 404, { error: t('error.missing') });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return send(req, res, 405, { error: t('error.method') });
    const poster = /^\/posters\/([a-f0-9]{24}\.(jpg|png|webp))$/.exec(pathname);
    if (poster) {
      const full = path.join(posters.dir, poster[1]);
      if (fs.existsSync(full)) return send(req, res, 200, fs.readFileSync(full), {
        'Content-Type': poster[2] === 'jpg' ? 'image/jpeg' : `image/${poster[2]}`, 'Cache-Control': 'public, max-age=2592000',
      });
    }
    const shared = /^\/share\/([a-f0-9]{24})\.jpg$/.exec(pathname), image = shared && share.image(shared[1]);
    if (image) return send(req, res, 200, image, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
    if (pathname.startsWith('/brand/')) {
      const full = logoFile();
      if (full && pathname === `/brand/${path.basename(full)}`) return send(req, res, 200, fs.readFileSync(full), {
        'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=31536000',
      });
    }
    const asset = /^\/v-([a-f0-9]{12})(\/[\w-]+\.(?:js|css))$/.exec(pathname);
    const wanted = pathname === '/' || pathname === '/edit' ? '/index.html' : asset ? asset[2] : pathname;
    if (!files.has(wanted)) scan(); // The file may have been added since the server started.
    const file = files.get(wanted);
    if (!file) return send(req, res, 404, t('notFound'), { 'Content-Type': MIME['.txt'] });
    const ext = path.extname(file);
    const page = wanted === '/index.html';
    // Only visits to the public list are counted, never the owner's editing.
    const stats = page && pathname !== '/edit' ? matomo : null;
    const forbidden = pathname === '/edit' && !admin;
    send(req, res, forbidden ? 403 : 200, page ? fillPage(fs.readFileSync(file, 'utf8'), { ...store.settings, logo: logoFile() && store.settings.logo },
      { matomo: stats, assets: `/v-${version()}`, language, siteLanguage: languages.get(store.settings.language).code, languages: languages.list(), google: !!googleKey, igdb: igdb.ready, share: preview(req, searchParams.get('year'), language) }) : fs.readFileSync(file), {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      ...(stats && { 'Content-Security-Policy': CSP.replace(/(script|img|connect)-src 'self'/g, `$& ${stats.origin}`) }),
      // The image picker shows suggestions straight from the sources, and a chosen logo is loaded as data:. Visitors never load anything from elsewhere.
      ...(pathname === '/edit' && admin && { 'Content-Security-Policy': CSP.replace("img-src 'self'", "img-src 'self' data: https://image.tmdb.org https://covers.openlibrary.org https://archive.org https://*.archive.org" + (googleKey ? ' https://books.google.com' : '') + (igdb.ready ? ' https://images.igdb.com' : '')) }),
      // A page left open during an update may ask for an old version. That response must not be cached.
      ...(asset && { 'Cache-Control': asset[1] === version() ? 'public, max-age=31536000, immutable' : 'no-store' }),
      ...(ext === '.woff2' && { 'Cache-Control': 'public, max-age=31536000' }),
    });
  }

  return http.createServer((req, res) => handle(req, res).catch(err => {
    const known = err instanceof InputError;
    if (!known) console.error(err);
    if (res.headersSent) return res.destroy();
    send(req, res, known ? 400 : 500, { error: known ? languageFor(req).t(err.key, err.params) : languageFor(req).t('error.server') }, { Connection: 'close' });
  }));
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp({
    dataDir: process.env.DATA_DIR || path.join(import.meta.dirname, 'data'),
    password: process.env.ADMIN_PASSWORD,
    posterOptions: { token: process.env.TMDB_TOKEN?.trim() },
    autoFetch: readAuto(process.env.AUTO_FETCH),
    googleKey: process.env.GOOGLE_BOOKS_KEY?.trim() || null,
    twitch: { id: process.env.TWITCH_CLIENT_ID?.trim(), secret: process.env.TWITCH_CLIENT_SECRET?.trim() },
    matomo: readMatomo(process.env),
  });
  app.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`${TOOL} is running at http://localhost:${port}`));
}
