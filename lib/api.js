import { HttpError, InputError } from './errors.js';

// The routes that anyone may use. All others, also new ones, require login.
export const PUBLIC_ROUTES = new Set(['GET /api/items', 'POST /api/login', 'POST /api/logout']);

// If a service does not answer, that is said instead of "something went wrong on the server".
async function askService(fallbackKey, ask) {
  try {
    return await ask();
  } catch (error) {
    if (error instanceof InputError) throw error;
    console.error(error.message);
    throw new HttpError(502, error.key ?? fallbackKey);
  }
}

// Each route gets the request, whether the owner is logged in ("isOwner"), the parameters in the address ("query"),
// the function that reads what was sent ("readBody") and the translation function ("t").
// It returns the body of the answer, and the status and headers if they are not the usual ones.
export function createRoutes({ catalog, sessions }) {
  const { store, posters, links, search, share } = catalog;

  return {
    // The owner sees the same as everyone else on the public page. Everything is only sent to /edit.
    'GET /api/items': ({ isOwner, query }) => {
      const everything = isOwner && query.has('edit');
      return {
        body: {
          admin: isOwner,
          settings: everything ? store.settings : store.publicSettings(),
          items: everything ? catalog.allEntries() : catalog.publicEntries(),
        },
      };
    },
    'POST /api/items': async ({ readBody }) => ({ status: 201, body: catalog.add(await readBody()) }),
    'PATCH /api/items': async ({ readBody }) => {
      const change = await readBody();
      return { body: { items: catalog.update(change.ids, change) } };
    },

    'POST /api/login': async ({ req, readBody }) => {
      const { password } = await readBody();
      if (sessions.tooManyFailures()) throw new HttpError(429, 'error.attempts');
      if (!sessions.passwordIsCorrect(password)) throw new HttpError(401, 'error.password');
      return { body: { ok: true }, headers: { 'Set-Cookie': sessions.start(req) } };
    },
    'POST /api/logout': ({ req }) => ({ body: { ok: true }, headers: { 'Set-Cookie': sessions.end(req) } }),
    'POST /api/logout-all': ({ req }) => ({ body: { ok: true }, headers: { 'Set-Cookie': sessions.endAll(req) } }),

    'PUT /api/settings': async ({ readBody }) => ({ body: store.configure(await readBody()) }),

    // Search when adding by hand
    'POST /api/search': async ({ readBody }) => {
      const { type, q } = await readBody();
      return { body: await askService(type === 'game' ? 'error.igdb' : 'error.tmdb', () => search.find(type, q)) };
    },
    'POST /api/search/details': async ({ readBody }) => {
      const { hit, swedish } = await readBody();
      return { body: await askService('error.tmdb', () => search.details(hit, { swedish: swedish === true })) };
    },

    // Images, links and details
    'GET /api/posters': ({ t }) => {
      const { error, ...pending } = catalog.lookupStatus();
      return { body: { ...pending, error: error && t(error) } };
    },
    'PUT /api/posters': async ({ readBody }) => {
      const { id, ref, work } = await readBody();
      await askService('error.imageService', () => catalog.chooseImage(id, ref, work));
      return { body: { ok: true } };
    },
    'POST /api/posters/search': async ({ readBody }) => {
      const { id, q } = await readBody(), entry = catalog.entryWithId(id);
      const query = typeof q === 'string' ? q.trim().slice(0, 300) : '';
      if (!query) throw new InputError('error.query');
      return { body: { results: await askService('error.imageService', () => posters.candidates(entry, query)) } };
    },
    'POST /api/links': async ({ readBody }) => {
      const entries = catalog.entriesWithIds((await readBody()).ids, { max: 20 });
      return { body: { found: await askService('error.tmdb', () => links.fetch(entries)) } };
    },
    'POST /api/details': async ({ readBody }) => {
      const entries = catalog.entriesWithIds((await readBody()).ids, { max: 20 });
      const fallbackKey = entries.some(entry => entry.type === 'game') ? 'error.igdb' : 'error.details';
      return { body: { found: await askService(fallbackKey, () => catalog.refetchDetails(entries)) } };
    },
    'POST /api/swedish': async ({ readBody }) => ({ body: { items: await catalog.addSwedishTitles((await readBody()).ids) } }),

    // The images shown when a link is shared
    'GET /api/share': () => ({ body: { images: share.all().filter(image => !image.ready) } }),
    'PUT /api/share': async ({ readBody }) => {
      const { key, image } = await readBody();
      return { body: { saved: share.save(key, image) } };
    },

    // Import and backup
    'POST /api/import': async ({ readBody }) => {
      const { source, items, full, dry } = await readBody();
      return { body: catalog.import(source, items, { full: full === true, dry: dry === true }) };
    },
    'GET /api/backup': ({ query }) => ({
      body: JSON.stringify(catalog.backup({ images: query.has('images') }), null, 1),
      headers: { 'Content-Disposition': `attachment; filename="culturo-${new Date().toISOString().slice(0, 10)}.json"` },
    }),
    'POST /api/restore': async ({ readBody }) => {
      const { copy, dry } = await readBody();
      return { body: catalog.restore(copy, { dry: dry === true }) };
    },
    // One image at a time, so that many images fit despite the limit on how much can be sent.
    'POST /api/restore/image': async ({ readBody }) => {
      const image = await readBody();
      posters.restoreImage(image.key, image);
      return { body: { ok: true } };
    },
  };
}
