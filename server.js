import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { PUBLIC_ROUTES, createRoutes } from './lib/api.js';
import { Assets } from './lib/assets.js';
import { TOOL, fillPage } from './lib/brand.js';
import { Catalog } from './lib/catalog.js';
import { Cwebp } from './lib/cwebp.js';
import { HttpError, InputError } from './lib/errors.js';
import { Languages } from './lib/languages.js';
import { readMatomo } from './lib/matomo.js';
import { Sessions } from './lib/session.js';
import { SIZE } from './lib/share.js';
import { chooseYear, headingFor, yearsIn } from './public/selection.js';

const MAX_BODY = 15 * 1024 * 1024;
const DAY = 86400, YEAR = 31536000; // In seconds.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

// A setting that is on or off. A typo must not start hundreds of lookups.
export function readSwitch(name, value, standard) {
  const v = (value ?? '').trim().toLowerCase();
  if (v === '') return standard;
  if (v === 'true') return true;
  if (v === 'false') return false;
  throw new Error(`${name} must be true or false.`);
}

function send(req, res, { status = 200, body, headers = {} }) {
  let data = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const type = headers['Content-Type'] ?? 'application/json; charset=utf-8';
  const compress = data.length > 1024 && /text|json|svg/.test(type) && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
  if (compress) data = gzipSync(data);
  res.writeHead(status, {
    'Content-Type': type, 'Content-Length': data.length, ...(compress && { 'Content-Encoding': 'gzip' }),
    'Vary': 'Accept-Encoding, Cookie', 'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy': CSP,
    ...headers,
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}

async function readJsonBody(req) {
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new InputError('error.json');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new InputError('error.tooLarge');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object') return value;
  } catch { /* falls through */ }
  throw new InputError('error.json');
}

export function createApp({ dataDir, password, posterOptions, autoFetch = true, googleKey = null, twitch = null, matomo = null }) {
  const catalog = new Catalog({ dataDir, posterOptions, autoFetch, googleKey, twitch });
  const { store, posters, share, igdb } = catalog;
  const sessions = new Sessions(dataDir, password), languages = new Languages(dataDir);
  const assets = new Assets(path.join(import.meta.dirname, 'public'));
  const routes = createRoutes({ catalog, sessions });

  // A visitor may have chosen another language than the site's under the cog.
  function languageFor(req) {
    const chosen = /(?:^|;\s*)language=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
    return languages.get(languages.has(chosen) ? chosen : store.settings.language);
  }

  async function answerApi(req, { route, query, isOwner, language }) {
    // Login comes first, so that others cannot find out which routes there are.
    if (!isOwner && !PUBLIC_ROUTES.has(route)) throw new HttpError(401, 'error.login');
    if (!Object.hasOwn(routes, route)) throw new HttpError(404, 'error.missing');
    const answer = await routes[route]({ req, query, isOwner, t: language.t, readBody: () => readJsonBody(req) });
    return { ...answer, headers: { 'Cache-Control': 'private, no-store', ...answer.headers } };
  }

  // --- Images in the data folder ---
  // The file is missing if only anno.json was moved. The default logo is shown then.
  function logoFile() {
    const file = store.settings.logo && path.join(dataDir, 'brand', path.basename(store.settings.logo.file));
    return file && fs.existsSync(file) ? file : null;
  }

  // Returns null if there is no such image.
  function answerImage(pathname) {
    const image = (body, extension, maxAge) =>
      ({ body, headers: { 'Content-Type': CONTENT_TYPES[extension], 'Cache-Control': `public, max-age=${maxAge}` } });

    const posterName = /^\/posters\/([a-f0-9]{24}\.(?:jpg|png|webp))$/.exec(pathname)?.[1];
    const poster = posterName && path.join(posters.dir, posterName);
    if (poster && fs.existsSync(poster)) return image(fs.readFileSync(poster), path.extname(poster), 30 * DAY);

    const smallName = /^\/posters\/([a-f0-9]{24}-small\.webp)$/.exec(pathname)?.[1];
    const small = smallName && path.join(posters.smallDir, smallName);
    if (small && fs.existsSync(small)) return image(fs.readFileSync(small), '.webp', 30 * DAY);

    const shareKey = /^\/share\/([a-f0-9]{24})\.jpg$/.exec(pathname)?.[1];
    const shared = shareKey && share.image(shareKey);
    if (shared) return image(shared, '.jpg', DAY);

    const logo = pathname.startsWith('/brand/') && logoFile();
    if (logo && pathname === `/brand/${path.basename(logo)}`) return image(fs.readFileSync(logo), '.png', YEAR);
    return null;
  }

  // --- The page ---
  // What is shown when a link to the page is shared. The services require full addresses.
  function sharePreview(req, year, language) {
    const host = /^[\w.:[\]-]+$/.test(req.headers.host ?? '') ? req.headers.host : null;
    const base = host ? `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${host}` : '';
    const image = share.get(year), isOneYear = image.year !== 'all';
    const counts = Object.entries(image.counts).map(([type, count]) => language.t(`share.${type}`, { n: count }));
    return {
      base,
      url: base + (isOneYear ? `/?year=${image.year}` : '/'),
      ...(isOneYear && { year: image.year, description: new Intl.ListFormat(language.code).format(counts) + '.' }),
      ...(image.ready && { image: `${base}/share/${image.key}.jpg`, ...SIZE }),
    };
  }

  // The same as the page will write when the list has loaded. Only from what visitors may see.
  function visitorHeading(requestedYear, { t }) {
    const entries = store.public();
    return headingFor(chooseYear(requestedYear, yearsIn(entries), store.publicSettings()), entries.length > 0, t);
  }

  // Visitors never load anything from elsewhere, except statistics after they have accepted.
  function contentSecurityPolicy({ showsTools, statistics }) {
    if (statistics) return CSP.replace(/(script|img|connect)-src 'self'/g, `$& ${statistics.origin}`);
    if (!showsTools) return CSP;
    // The image picker shows suggestions straight from the sources, and a chosen logo is loaded as data:.
    const imageSources = ["'self'", 'data:', 'https://image.tmdb.org', 'https://covers.openlibrary.org', 'https://archive.org', 'https://*.archive.org'];
    if (googleKey) imageSources.push('https://books.google.com');
    if (igdb.ready) imageSources.push('https://images.igdb.com');
    return CSP.replace("img-src 'self'", `img-src ${imageSources.join(' ')}`);
  }

  function answerPage(req, { pathname, query, isOwner, language }) {
    const isEditPage = pathname === '/edit', showsTools = isEditPage && isOwner;
    // Only visits to the public list are counted, never the owner's editing.
    const statistics = isEditPage ? null : matomo;
    const html = fillPage(assets.read('/index.html').toString('utf8'), { ...store.settings, logo: logoFile() && store.settings.logo }, {
      admin: showsTools, matomo: statistics, google: !!googleKey, igdb: igdb.ready, assets: `/v-${assets.version()}`,
      language, siteLanguage: languages.get(store.settings.language).code, languages: languages.list(),
      heading: isEditPage ? '' : visitorHeading(query.get('year'), language),
      listAddress: isEditPage ? '/api/items?edit' : '/api/items',
      share: sharePreview(req, query.get('year'), language),
    });
    return {
      status: isEditPage && !isOwner ? 403 : 200, body: html,
      headers: { 'Content-Type': CONTENT_TYPES['.html'], 'Content-Security-Policy': contentSecurityPolicy({ showsTools, statistics }) },
    };
  }

  function answerFile(pathname, language) {
    const [, version, versionedName] = /^\/v-([a-f0-9]{12})((?:\/[\w-]+)+\.(?:js|css))$/.exec(pathname) ?? [];
    const name = versionedName ?? pathname, body = assets.read(name);
    if (!body) return { status: 404, body: language.t('notFound'), headers: { 'Content-Type': CONTENT_TYPES['.txt'] } };
    const extension = path.extname(name);
    const headers = { 'Content-Type': CONTENT_TYPES[extension] ?? 'application/octet-stream' };
    if (extension === '.woff2') headers['Cache-Control'] = `public, max-age=${YEAR}`;
    // A page left open during an update may ask for an old version. That response must not be cached.
    if (version) headers['Cache-Control'] = assets.isCurrent(version) ? `public, max-age=${YEAR}, immutable` : 'no-store';
    return { body, headers };
  }

  async function answer(req) {
    const { pathname, searchParams: query } = new URL(req.url, 'http://x');
    const isOwner = sessions.isLoggedIn(req), language = languageFor(req);
    if (pathname.startsWith('/api/')) return answerApi(req, { route: `${req.method} ${pathname}`, query, isOwner, language });
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'error.method');
    // The template itself is never sent, only the finished page.
    if (['/', '/edit', '/index.html'].includes(pathname)) return answerPage(req, { pathname, query, isOwner, language });
    return answerImage(pathname) ?? answerFile(pathname, language);
  }

  function answerError(req, error) {
    const isKnown = error instanceof InputError || error instanceof HttpError;
    if (!isKnown) console.error(error);
    const { t } = languageFor(req);
    return {
      status: isKnown ? error.status : 500,
      body: { error: isKnown ? t(error.key, error.params) : t('error.server') },
      // If not everything that was sent has been read, the connection cannot be used again.
      headers: req.complete ? {} : { Connection: 'close' },
    };
  }

  return http.createServer(async (req, res) => {
    try {
      send(req, res, await answer(req));
    } catch (error) {
      if (res.headersSent) res.destroy(); else send(req, res, answerError(req, error));
    }
  });
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp({
    dataDir: process.env.DATA_DIR || path.join(import.meta.dirname, 'data'),
    password: process.env.ADMIN_PASSWORD,
    posterOptions: { token: process.env.TMDB_TOKEN?.trim(), converter: new Cwebp(), convertTmdb: readSwitch('CONVERT_TMDB_IMAGES', process.env.CONVERT_TMDB_IMAGES, false) },
    autoFetch: readSwitch('AUTO_FETCH', process.env.AUTO_FETCH, true),
    googleKey: process.env.GOOGLE_BOOKS_KEY?.trim() || null,
    twitch: { id: process.env.TWITCH_CLIENT_ID?.trim(), secret: process.env.TWITCH_CLIENT_SECRET?.trim() },
    matomo: readMatomo(process.env),
  });
  app.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`${TOOL} is running at http://localhost:${port}`));
}
