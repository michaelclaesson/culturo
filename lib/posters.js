import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Fatal, InputError } from './errors.js';
import { coverUrl, readGame } from './igdb.js';
import { readJson, writeJson } from './json-file.js';
import { Pace } from './pace.js';
import { chosenMatch, isOnTmdb, normalizeText, titleKey, workKey } from '../public/works.js';

const DAY = 864e5;
const REFRESH = 150 * DAY;   // TMDB allows images to be stored for six months at most.
const RETRY_MISSING = 30 * DAY;
const RETRY_FAILED = 7 * DAY;
const MAX_IMAGE = 2 * 1024 * 1024;
const SMALL_VERSION = 1;     // Raise this when lib/cwebp.js makes the small images differently, so that all are made again.
const TMDB = 'https://api.themoviedb.org/3';
const OPEN_LIBRARY = 'https://openlibrary.org/search.json';

const wait = ms => new Promise(r => setTimeout(r, ms));

function imageType(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 8).toString('latin1') === '\x89PNG\r\n\x1a\n') return 'png';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

export function privateAddress(ip) {
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 192 && b === 168)
      || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127);
  }
  return !/^[23]/.test(ip); // Only public IPv6 addresses start with 2 or 3.
}

// Better no image than the wrong one.
export function pickMatch(results, { title, released }) {
  const want = normalizeText(title);
  const scored = results.filter(r => r.poster_path).map(r => {
    const year = Number((r.release_date ?? r.first_air_date ?? '').slice(0, 4)) || null;
    const same = [r.title, r.original_title, r.name, r.original_name].some(t => t && normalizeText(t) === want);
    const off = released && year ? Math.abs(released - year) : null;
    let score = same ? 4 : 0;
    if (off === 0) score += 3;
    else if (off === 1) score += 2;
    // The festival and cinema premieres can be a couple of years apart.
    else if (off !== null && off > 2) score -= 3;
    return { r, score };
  });
  const best = scored.reduce((a, b) => b.score > (a?.score ?? -1) ? b : a, null);
  return best && best.score >= 3 ? best.r : null;
}

export class Posters {
  constructor(dir, { token, getItems, games = null, fetch: f = fetch, bookDelay = 1100, tmdbDelay = 50, auto = true, converter = null, convertTmdb = false }) {
    Object.assign(this, { token, getItems, games, fetch: f, bookDelay, auto, converter, convertTmdb });
    // Open Library wants at most one request per second. TMDB allows about 40, and this is half of that.
    this.bookPace = new Pace(bookDelay);
    this.tmdbPace = new Pace(tmdbDelay);
    this.dir = path.join(dir, 'posters');
    this.smallDir = path.join(dir, 'posters-small');
    this.file = path.join(dir, 'posters.json');
    for (const folder of [this.dir, this.smallDir]) fs.mkdirSync(folder, { recursive: true });
    this.entries = new Map(Object.entries(readJson(this.file, {})));
    this.waiting = new Set();
    this.failedSmall = new Set();
    this.changedMeanwhile = new Set();
    this.unsaved = 0;
    this.lanes = { screen: { workers: 5, queue: [] }, book: { workers: 3, queue: [] }, game: { workers: 3, queue: [] } };
  }

  start() {
    this.tidySmall();
    this.makeSmall();
    if (!this.auto) return;
    this.sync();
    setInterval(() => this.sync(), DAY).unref();
  }

  save() {
    writeJson(this.file, Object.fromEntries(this.entries));
  }

  // The original, which is used where quality matters more than size.
  fileFor(item) { return this.entries.get(workKey(item))?.file ?? null; }
  // What the page shows: the small image, or the original until there is one.
  shownFileFor(item) {
    const entry = this.entries.get(workKey(item));
    return entry?.small?.file ?? entry?.file ?? null;
  }
  status() {
    const { screen, book, game } = this.lanes;
    return { pending: this.waiting.size, error: screen.error ?? book.error ?? game.error ?? null };
  }

  async get(pace, url, headers = {}, timeout = 15000) {
    await pace.turn();
    const res = await this.fetch(url, { headers: { 'User-Agent': 'Culturo/1.0', ...headers }, signal: AbortSignal.timeout(timeout) });
    pace.check(res);
    if (res.status === 401) throw new Fatal('error.tmdbToken');
    if (!res.ok && res.status !== 404) throw new Error(`Status ${res.status} from ${new URL(url).host}`);
    return res.ok ? res.json() : null;
  }
  tmdb(route, params = {}) {
    if (!this.token) throw new Fatal('error.tmdbMissing');
    return this.get(this.tmdbPace, `${TMDB}${route}?${new URLSearchParams(params)}`, { Authorization: `Bearer ${this.token}` });
  }
  async books(params, { covers = true, timeout } = {}) {
    const data = await this.get(this.bookPace, `${OPEN_LIBRARY}?${new URLSearchParams({ fields: 'title,author_name,cover_i,first_publish_year', limit: '12', ...params })}`, {}, timeout);
    return (data?.docs ?? []).filter(d => !covers || d.cover_i > 0);
  }

  // fresh looks up a game again, even if that was done recently.
  async find(item, { fresh = false } = {}) {
    if (item.type === 'game') {
      if (!this.games) throw new Fatal('error.igdbMissing');
      const { cover } = await this.games.get(item, { fresh });
      return cover ? `igdb:${cover}` : null;
    }
    if (item.type === 'book') {
      if (item.isbn) {
        const [hit] = await this.books({ isbn: item.isbn });
        if (hit) return `ol:${hit.cover_i}`;
      }
      const surname = normalizeText(item.creator).split(' ').pop();
      if (!surname) return null;
      for (const title of new Set([item.title, item.title.split(':')[0]])) {
        const hit = (await this.books({ title, author: item.creator }))
          .find(d => (d.author_name ?? []).some(a => normalizeText(a).split(' ').includes(surname)));
        if (hit) return `ol:${hit.cover_i}`;
      }
      return null;
    }
    // A chosen match without an image gets none, rather than another film's.
    if (chosenMatch(item)) {
      const work = await this.tmdb(`/${item.ref}`);
      return work?.poster_path ? `tmdb:${work.poster_path}` : null;
    }
    if (item.type === 'series' && item.tmdb) {
      const show = await this.tmdb(`/tv/${item.tmdb}`);
      if (show?.poster_path) return `tmdb:${show.poster_path}`;
    }
    // Letterboxd includes some miniseries, which TMDB counts as tv.
    for (const kind of item.type === 'film' ? ['movie', 'tv'] : ['tv']) {
      const yearParam = kind === 'movie' ? 'year' : 'first_air_date_year';
      for (const extra of item.released ? [{ [yearParam]: item.released }, {}] : [{}]) {
        const hit = pickMatch((await this.tmdb(`/search/${kind}`, { query: item.title, ...extra }))?.results ?? [], item);
        if (hit) return `tmdb:${hit.poster_path}`;
      }
    }
    return null;
  }

  async candidates(item, q) {
    if (item.type === 'book') return (await this.books({ q })).map(d => ({
      ref: `ol:${d.cover_i}`, thumb: `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg`,
      label: [d.title, d.author_name?.[0], d.first_publish_year].filter(Boolean).join(', '),
    }));
    if (item.type === 'game') {
      if (!this.games) throw new Fatal('error.igdbMissing');
      return (await this.games.igdb.find(q)).map(readGame).filter(g => g.cover).slice(0, 12).map(g => ({
        ref: `igdb:${g.cover}`, work: `game/${g.id}`, thumb: coverUrl(g.cover), label: [g.title, g.released, g.creator].filter(Boolean).join(', '),
      }));
    }
    const data = await this.tmdb('/search/multi', { query: q });
    return (data?.results ?? []).filter(r => r.poster_path && r.media_type !== 'person').slice(0, 12).map(r => ({
      ref: `tmdb:${r.poster_path}`, work: `${r.media_type}/${r.id}`, thumb: `https://image.tmdb.org/t/p/w185${r.poster_path}`,
      label: [r.title ?? r.name, (r.release_date ?? r.first_air_date ?? '').slice(0, 4)].filter(Boolean).join(', '),
    }));
  }

  async download(ref) {
    // Without a small image to show, a large original would only make the page slower.
    const wantsLarge = !!this.converter && !ref.startsWith('url:') && this.mayConvert({ ref }) && await this.converter.ready();
    if (wantsLarge) {
      try { return await this.downloadSize(ref, { large: true }); }
      catch (e) { if (!(e instanceof InputError)) throw e; } // Too large or missing. The smaller size may work.
    }
    return this.downloadSize(ref, { large: false });
  }

  async downloadSize(ref, { large }) {
    const [, kind, value] = /^(tmdb|ol|igdb|url):(.+)$/s.exec(ref) ?? [];
    let url;
    if (kind === 'tmdb' && /^\/[\w-]+\.(jpg|png)$/.test(value)) url = `https://image.tmdb.org/t/p/${large ? 'w342' : 'w185'}${value}`;
    else if (kind === 'ol' && /^\d+$/.test(value)) url = `https://covers.openlibrary.org/b/id/${value}-${large ? 'L' : 'M'}.jpg`;
    else if (kind === 'igdb' && /^\w+$/.test(value)) url = coverUrl(value, { large });
    else if (kind === 'url') {
      let u;
      try { u = new URL(value); } catch { throw new InputError('error.imageLink'); }
      if (u.protocol !== 'https:') throw new InputError('error.imageHttps');
      const host = u.hostname.replace(/^\[|\]$/g, '');
      const found = await lookup(host, { all: true }).catch(() => []);
      // The server is on a home network, so links must not point inwards.
      if (!found.length || found.some(a => privateAddress(a.address))) throw new InputError('error.imageAddress');
      url = u.href;
    } else throw new InputError('error.image');
    const res = await this.fetch(url, { headers: { 'User-Agent': 'Culturo/1.0' }, redirect: kind === 'url' ? 'manual' : 'follow', signal: AbortSignal.timeout(15000) });
    if (res.status === 404) throw new InputError('error.imageGone');
    if (!res.ok) {
      if (kind === 'url') throw new InputError('error.imageNone');
      throw new Error(`Status ${res.status} for an image`);
    }
    const chunks = [];
    let size = 0;
    for await (const c of res.body) {
      if ((size += c.length) > MAX_IMAGE) throw new InputError('error.imageSize');
      chunks.push(c);
    }
    return this.store(ref, Buffer.concat(chunks));
  }

  put(key, entry) {
    const old = this.entries.get(key);
    // Fetching the same image again keeps the small one.
    if (entry?.file && entry.file === old?.file && old.small) entry.small = old.small;
    if (entry) this.entries.set(key, entry); else this.entries.delete(key);
    const isUnused = file => ![...this.entries.values()].some(e => e.file === file);
    if (old?.file && isUnused(old.file)) fs.rmSync(path.join(this.dir, old.file), { force: true });
    this.removeSmall(old?.small?.file);
    this.makeSmall();
  }

  // --- Small images ---
  // They are made one at a time from the originals, and can always be made again.
  // An entry has small: { version, file }, where file is null if the original is the better choice.
  removeSmall(file) {
    if (file && ![...this.entries.values()].some(e => e.small?.file === file)) fs.rmSync(path.join(this.smallDir, file), { force: true });
  }

  // The terms of TMDB may not allow it, so whoever runs the site decides.
  mayConvert(entry) { return this.convertTmdb || !entry.ref?.startsWith('tmdb:'); }

  // The folder may have been left out of a backup, or the server stopped halfway.
  tidySmall() {
    const files = new Set(fs.readdirSync(this.smallDir)), used = new Set();
    for (const entry of this.entries.values()) {
      if (!entry.small?.file) continue;
      if (files.has(entry.small.file) && this.mayConvert(entry)) used.add(entry.small.file); else delete entry.small;
    }
    for (const file of files) if (!used.has(file)) fs.rmSync(path.join(this.smallDir, file), { force: true });
  }

  // Can be called at any time. Returns when there is nothing left to do.
  makeSmall() {
    if (!this.converter) return;
    this.wantsSmall = true;
    return this.makingSmall ??= this.makeAllSmall()
      .catch(e => console.error(e))
      .finally(() => {
        this.makingSmall = null;
        // Something may have been added just as the last one was finished.
        if (this.wantsSmall) return this.makeSmall();
      });
  }

  async makeAllSmall() {
    if (!await this.converter.ready()) this.wantsSmall = false;
    let made = 0;
    while (this.wantsSmall) {
      this.wantsSmall = false;
      const files = new Set([...this.entries.values()].filter(e => e.file && e.small?.version !== SMALL_VERSION && this.mayConvert(e)).map(e => e.file));
      for (const file of files) {
        // What failed is tried again after a restart, or when the image changes.
        if (this.failedSmall.has(file)) continue;
        try { await this.makeSmallOf(file); }
        catch (e) {
          this.failedSmall.add(file);
          console.error(`No small image of ${file}: ${e.message.split('\n')[0]}`);
        }
        if (++made % 100 === 0) this.save();
      }
    }
    if (made) this.save();
  }

  async makeSmallOf(file) {
    this.changedMeanwhile.delete(file);
    const data = await fs.promises.readFile(path.join(this.dir, file)), small = await this.converter.convert(data);
    const owners = [...this.entries.values()].filter(e => e.file === file);
    if (this.changedMeanwhile.has(file)) this.wantsSmall = true;
    if (!owners.length || this.changedMeanwhile.has(file)) return;
    // Named after what it shows, since browsers and proxies keep an address for a month.
    const name = small && `${createHash('sha256').update(small).digest('hex').slice(0, 24)}-small.webp`;
    if (small) {
      const target = path.join(this.smallDir, name);
      fs.writeFileSync(target + '.tmp', small);
      fs.renameSync(target + '.tmp', target);
    }
    const replaced = owners.map(e => e.small?.file);
    for (const entry of owners) entry.small = { version: SMALL_VERSION, file: name };
    for (const old of new Set(replaced)) this.removeSmall(old);
  }

  async choose(item, ref) {
    const key = workKey(item);
    if (ref === 'auto') {
      const found = await this.find(item, { fresh: true });
      this.put(key, { ref: found, file: found ? await this.download(found) : null, at: Date.now() });
    } else if (ref === null) this.put(key, { ref: null, file: null, manual: true, at: Date.now() });
    else if (typeof ref === 'string' && ref.length < 2000) this.put(key, { ref, file: await this.download(ref), manual: true, at: Date.now() });
    else throw new InputError('error.image');
    this.save();
  }

  // The cover of the match chosen when a book was added. Fetched in the background by sync.
  // An image that the work already has is kept.
  suggest(item, ref) {
    const key = workKey(item), now = this.entries.get(key);
    if (item.type !== 'book' || typeof ref !== 'string' || !/^ol:\d{1,12}$/.test(ref) || now?.file || now?.manual) return;
    this.put(key, { ref, file: null, at: Date.now() });
    this.save();
  }

  // A rewatch added from the search gets the same custom image as the entries that already exist.
  inherit(item) {
    const key = workKey(item), old = this.entries.get(titleKey(item));
    if (key === titleKey(item) || this.entries.has(key) || !old?.manual) return;
    this.put(key, { ...old });
    this.save();
  }

  // Which images belong to what. The files from TMDB, IGDB and Open Library are fetched again on restore,
  // but a custom link may have stopped working, so those images can be included.
  backup({ images = false } = {}) {
    const image = e => {
      const file = images && e.file && e.ref?.startsWith('url:') && path.join(this.dir, e.file);
      return file && fs.existsSync(file) ? { image: fs.readFileSync(file, 'base64') } : {};
    };
    return Object.fromEntries([...this.entries].filter(([, e]) => e.ref || e.manual)
      .map(([key, e]) => [key, { ref: e.ref, ...(e.manual && { manual: true }), ...image(e) }]));
  }

  restoreImage(key, image) {
    const entry = typeof key === 'string' ? this.entries.get(key) : null;
    // The download may already have failed, so the link is sent along again.
    if (!entry || typeof image?.ref !== 'string' || image.ref.length >= 2000 || !image.ref.startsWith('url:') || typeof image.data !== 'string') throw new InputError('error.image');
    const data = Buffer.from(image.data, 'base64');
    if (data.length > MAX_IMAGE) throw new InputError('error.imageSize');
    this.put(key, { ref: image.ref, file: this.store(image.ref, data), manual: true, at: Date.now() });
    this.save();
  }

  store(ref, data) {
    const ext = imageType(data);
    if (!ext || data.length < 500) throw new InputError('error.imageType');
    const name = createHash('sha256').update(ref).digest('hex').slice(0, 24) + '.' + ext;
    const target = path.join(this.dir, name);
    if (fs.existsSync(target) && fs.readFileSync(target).equals(data)) return name;
    fs.writeFileSync(target, data);
    // The old small image is shown until there is a new one.
    this.failedSmall.delete(name);
    this.changedMeanwhile.add(name);
    for (const entry of this.entries.values()) if (entry.file === name && entry.small) entry.small = { ...entry.small, version: 0 };
    return name;
  }

  check(copy) {
    if (copy === undefined) return;
    const valid = e => e && typeof e === 'object' && (e.ref === null || (typeof e.ref === 'string' && e.ref.length < 2000 && /^(tmdb|ol|igdb|url):./.test(e.ref)));
    if (!copy || typeof copy !== 'object' || Array.isArray(copy) || !Object.values(copy).every(valid)) throw new InputError('error.backupImages');
  }

  restore(copy) {
    if (!copy) return;
    for (const [key, e] of [...this.entries]) if (e.manual && !Object.hasOwn(copy, key)) this.put(key, null);
    for (const [key, { ref, manual }] of Object.entries(copy)) {
      const now = this.entries.get(key), same = now && now.ref === ref;
      if (ref || manual) this.put(key, { ref, file: same ? now.file : null, at: same ? now.at : Date.now(), ...(manual === true && { manual: true }) });
    }
    this.save();
  }

  due(entry) {
    if (!entry) return true;
    if (entry.failedAt && Date.now() - entry.failedAt < RETRY_FAILED) return false;
    const age = Date.now() - entry.at;
    if (entry.ref) return !entry.file || entry.ref.startsWith('tmdb:') && age > REFRESH;
    return !entry.manual && age > RETRY_MISSING;
  }

  // Queues new works. Can be called at any time, even while images are being fetched.
  // Without automatic fetching, only the entries whose ids are given are looked up.
  sync(ids = []) {
    const items = this.getItems(), all = new Set(items.map(workKey));
    for (const key of [...this.entries.keys()]) if (!all.has(key)) this.put(key, null);
    const newest = items.filter(i => !i.deleted).sort((a, b) => (b.date ?? '') < (a.date ?? '') ? -1 : 1);
    for (const item of newest) {
      const key = workKey(item);
      if (!this.auto && !ids.includes(item.id) || this.waiting.has(key) || !this.due(this.entries.get(key))) continue;
      this.waiting.add(key);
      (isOnTmdb(item) ? this.lanes.screen : this.lanes[item.type]).queue.push([key, item]);
    }
    const runs = Object.values(this.lanes).map(lane => {
      if (!lane.running && lane.queue.length) {
        lane.fails = 0;
        lane.stop = false;
        lane.error = null;
        lane.running = Promise.all(Array.from({ length: lane.workers }, () => this.work(lane)))
          .catch(e => { lane.error = 'error.imageSave'; console.error(e); })
          .finally(() => {
            for (const [key] of lane.queue.splice(0)) this.waiting.delete(key);
            lane.running = null;
            this.save();
          });
      }
      return lane.running;
    });
    return Promise.all(runs);
  }

  // The image an entry has, or else one that is found by searching. Null if there is none to fetch.
  async fetchFor(item, before) {
    const tryRef = async ref => {
      try { return ref ? { ref, file: await this.download(ref) } : null; }
      catch (e) { if (e instanceof InputError) return null; throw e; }
    };
    const image = await tryRef(before?.ref);
    // Nothing else is looked for when the image was chosen by hand.
    if (image || before?.manual) return image;
    const found = await this.find(item);
    return found === before?.ref ? null : tryRef(found);
  }

  async work(lane) {
    while (lane.queue.length && !lane.stop) {
      const [key, item] = lane.queue.shift(), before = this.entries.get(key);
      try {
        const image = await this.fetchFor(item, before);
        // A custom image may have been chosen while the search was running.
        if (this.entries.get(key) === before) {
          if (image) this.put(key, { ...image, at: Date.now(), ...(before?.manual && { manual: true }) });
          // What is already there is never given up because it could not be fetched again.
          else if (before?.file || before?.manual) before.failedAt = Date.now();
          else this.put(key, { ref: null, file: null, at: Date.now() });
        }
        lane.fails = 0;
        if (++this.unsaved >= 25) { this.unsaved = 0; this.save(); }
      } catch (e) {
        if (e instanceof Fatal) { lane.stop = true; lane.error = e.key; }
        else {
          if (++lane.fails >= 6) { lane.stop = true; lane.error = 'error.imageRetry'; }
          else await wait(this.bookDelay);
          this.retryTimer ??= setTimeout(() => { this.retryTimer = null; this.sync(); }, 10 * 60_000).unref();
        }
      }
      this.waiting.delete(key);
    }
  }
}
