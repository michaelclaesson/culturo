# Culturo

A small self-hosted site for finished films, series, books and games, year by year. See `README.md` for what it does and how it is run.

## Language

The project is developed in the open by people from different countries, so **everything in the repository is in English**: code, identifiers, comments, test names, test data, commit messages, branch names, pull requests and documentation.

The maintainer sometimes writes to Claude in Swedish. Answer in the language they use, but still write everything that ends up in the repository in English.

Swedish is only allowed where the code needs it:

- `lang/sv.json`, the Swedish translation.
- Values that must be recognised, such as `Säsong 2` typed by a user, Swedish values saved by early versions (`upgrade` in `lib/store.js`) and suffixes in Libris titles.
- Test data for those cases, such as Swedish book titles from Libris.

Never write texts for users directly in the code. Add a key to both `lang/en.json` and `lang/sv.json` and use `t('key')`, or `{{t.key}}` in `index.html`. English is the fallback for all other languages.

## Commands

- `npm run dev` starts the site on http://localhost:3000 and restarts on changes. It needs a `.env`, see `.env.example`.
- `npm test` runs all tests. `node --test test/links.test.js` runs one file.
- `npm run test:browser` tries the most important steps in the Chrome that is installed, with temporary data. Run it after changes in `public/`. Keep it to what people do on the site. Rules are tested without a browser.

The Docker image uses Node 24, so that is what to test with. The code still runs on Node 22. There are no dependencies and no build step. Keep it that way unless there is a strong reason. `cwebp` is optional: everything must work without it.

## Structure

- `server.js`: receives the requests, and answers with the page, its files and its images.
- `lib/api.js`: all routes under `/api/`. A route requires login unless it is in `PUBLIC_ROUTES`.
- `lib/catalog.js`: the list together with its images, links and details, for what takes part in more than one of them.
- `lib/assets.js`: the files in `public/`, and the version in their addresses.
- `lib/errors.js`: `InputError` for what was sent, `HttpError` for other answers, `Fatal` when a service cannot be used.
- `lib/store.js`: the list and settings in `data/anno.json`. Each entry has `src` (imported) and `edit` (the user's changes on top), so a new import never overwrites changes.
- `lib/session.js`: login, and the devices that are logged in.
- `lib/json-file.js`: reads and safely writes the files in `data/`.
- `lib/posters.js`, `lib/links.js`, `lib/details.js`, `lib/igdb.js`: images, links and details, looked up in the background and cached in `data/`.
- `lib/cwebp.js`: makes a small WebP image with the program `cwebp`, within limits for size and time. When and for which images is decided in `lib/posters.js`.
- `lib/pace.js`: spaces out the requests to TMDB, Open Library and IGDB.
- `lib/search.js`, `lib/libris.js`: search when adding by hand.
- `public/app.js`: starts the page, both the public one and `/edit`.
- `public/page.js`: loads the list and draws what depends on the choices of year, type, order and search. After changing `state`, call `drawPage` or `choose`.
- `public/state.js`: what the whole page shares. What only one part needs is kept in the module for that part.
- `public/list.js`, `public/summary-view.js`, `public/look.js`, `public/sort-menu.js`, `public/login.js`: one part of the page each.
- `public/format.js`: puts dates, numbers and titles into words.
- `public/admin/`: everything for managing the site. Loaded by `page.js` only on `/edit` when logged in. Modules there may import the public ones, never the other way around. Each dialog has a module of its own.
- `public/index.html`: both pages. What is between `<!--admin-->` and `<!--/admin-->` is only sent to the owner on `/edit`, so nothing outside `public/admin/` may count on it. A new public module also needs a `modulepreload` line here, or it is found late on slow connections. `test/modules.test.js` checks it.
- `public/style.css`, `public/admin/admin.css`: the look of the public page, and what is added on `/edit`.
- `public/admin/read-exports.js`: reads export files in the browser.
- `lib/share.js`, `public/admin/share.js`: the image shown when a link is shared. The server decides what it contains, and the browser draws it on `/edit`.
- `public/works.js`: when two entries are the same work. Also used by the server.
- `public/selection.js`: which entries are shown and in what order, the heading, and what visitors may see. Also used by the server.
- `public/summary.js`: calculates the year in review.
- `public/sort.js`: the order of the list in the address, and the site's default.

## Code style

- Prefer code that is easy to read over code that is short. Use names that say what something is, such as `entry` and `shownYears`, not `i` and `s`.
- `t` is always the translation function. Never use it as the name of something else.
- Rules that can be tested without a browser go in a module that does not touch the page, such as `public/selection.js`, with tests.

## Rules

- A new route in `lib/api.js` requires login by itself. Only add it to `PUBLIC_ROUTES` when visitors need it. `test/api.test.js` checks all of them.
- `data/` holds the user's real list. Never change it when testing. Use a temporary `DATA_DIR`.
- Always run the site on port 3000, also when testing, so that there is only one server to keep track of. The tests are the exception: they start and stop their own on a free port. If the port is taken by an older server from this project, stop that one first. Check what it is before stopping it (`lsof -nP -iTCP:3000 -sTCP:LISTEN`), and ask if it is something else. Tell the user which `DATA_DIR` the running server uses, and stop servers that are no longer needed.
- Tests never contact real services. Pass in a fake `fetch`.
- `isPublic` in `public/selection.js` is the only definition of what visitors may see. Do not write the rule again somewhere else.
- Visitors must never load anything from other sites, except Matomo after they have accepted. Keys, hidden entries and hidden years must never leave the server.
- Better no match than the wrong one when looking up images, links and details.
- Respect the limits of each service. Every request to TMDB, Open Library and IGDB waits for its turn in `lib/pace.js`, and nothing is looked up in the background when `AUTO_FETCH=false`.
- The list shows small images (`shownFileFor`), and shared links the originals (`fileFor`). Never convert images while someone waits for an answer, and never convert those from TMDB unless `CONVERT_TMDB_IMAGES` is on.
- A temporary error must not be saved as a missing result. An image that cannot be fetched again never removes the one that is there, or the user's choice of it.
- Comments explain why, not what.
- Update `README.md` when something changes for those who use or run the site.
