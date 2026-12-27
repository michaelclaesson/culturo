import fs from 'node:fs';
import path from 'node:path';
import { chosenMatch, isOnTmdb, normalizeText, workKey } from '../public/works.js';

const DAY = 864e5;
const RETRY_MISSING = 30 * DAY;
const WORKERS = 4;

const plain = s => normalizeText(String(s ?? '').replaceAll('×', 'x'));

// Better no link than the wrong one: the title must match, and the year may differ by one at most.
export function pickExact(results, { title, released }) {
  const want = plain(title), words = want.split(' ');
  if (!want) return null;
  const votes = r => r.vote_count ?? 0;
  const off = r => {
    const year = Number((r.release_date ?? r.first_air_date ?? '').slice(0, 4));
    return !released ? 0 : year ? Math.abs(released - year) : Infinity;
  };
  const names = r => [r.title, r.original_title, r.name, r.original_name].filter(Boolean).map(plain);
  const known = (a, b) => !b || votes(a) >= 5 * Math.max(1, votes(b));
  const same = results.filter(r => names(r).includes(want) && off(r) <= 1).sort((a, b) => votes(b) - votes(a));
  if (same.length) {
    const nearest = Math.min(...same.map(off)), [first, second] = same.filter(r => off(r) === nearest);
    // Festival and cinema years often differ. A known film therefore goes before an almost unknown one from the right year.
    if (votes(first) < 20 && votes(same[0]) >= 100 && known(same[0], same[1])) return same[0];
    // If several share the name in the same year, one must be clearly the best known.
    return known(first, second) ? first : null;
  }
  // "Glass Onion" is called "Glass Onion: A Knives Out Mystery" on TMDB. Only accept that for a known film from the right year.
  const within = (a, b) => a.length > 1 && a.every(w => b.includes(w));
  const [first, second] = results.filter(r => released && off(r) === 0 && votes(r) >= 100
    && names(r).some(n => within(words, n.split(' ')) || within(n.split(' '), words))).sort((a, b) => votes(b) - votes(a));
  return first && known(first, second) ? first : null;
}

// Links to TMDB and IMDb for films and series. Can always be fetched again, so they are not part of the backup.
export class Links {
  constructor(dir, { posters, getItems, auto = true }) {
    Object.assign(this, { posters, getItems, auto });
    this.file = path.join(dir, 'links.json');
    this.entries = new Map(fs.existsSync(this.file) ? Object.entries(JSON.parse(fs.readFileSync(this.file, 'utf8'))) : []);
    this.queue = new Map();
  }

  start() {
    if (!this.auto) return;
    this.sync();
    setInterval(() => this.sync(), DAY).unref();
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.entries)));
    fs.renameSync(tmp, this.file);
  }

  // Is this the same work as older entries with the same title and year?
  knows(item) { return isOnTmdb(item) && !!item.ref && this.entries.get(workKey({ ...item, ref: null }))?.tmdb === item.ref; }
  // The last ones have left the queue, but are not done yet.
  pending() { return this.queue.size || (this.running ? 1 : 0); }
  for(item) {
    if (!isOnTmdb(item)) return null;
    const { tmdb, imdb } = this.entries.get(workKey(item)) ?? {};
    return tmdb ? { tmdb: `https://www.themoviedb.org/${tmdb}`, imdb: imdb ? `https://www.imdb.com/title/${imdb}/` : null } : null;
  }

  async ids(kind, id) {
    const found = await this.posters.tmdb(`/${kind}/${id}/external_ids`);
    return found && { tmdb: `${kind}/${id}`, imdb: /^tt\d+$/.test(found.imdb_id) ? found.imdb_id : null };
  }

  async find(item) {
    // The match chosen when the entry was added. If it no longer exists, no link is better than a guess.
    if (chosenMatch(item)) return this.ids(...item.ref.split('/'));
    // Trakt includes the right id from the start.
    if (item.type === 'series' && item.tmdb) {
      const known = await this.ids('tv', item.tmdb);
      if (known) return known;
    }
    // Letterboxd includes some miniseries, which TMDB counts as tv.
    for (const kind of item.type === 'film' ? ['movie', 'tv'] : ['tv']) {
      const yearParam = kind === 'movie' ? 'year' : 'first_air_date_year';
      for (const extra of item.released ? [{ [yearParam]: item.released }, {}] : [{}]) {
        const hit = pickExact((await this.posters.tmdb(`/search/${kind}`, { query: item.title, ...extra }))?.results ?? [], item);
        if (hit) return this.ids(kind, hit.id);
      }
    }
    return null;
  }

  async lookup(item) {
    const found = await this.find(item);
    this.entries.set(workKey(item), { ...found, at: Date.now() });
    return !!found;
  }

  // For selected entries. Searches right away, even if an earlier search found nothing.
  async fetch(items) {
    const works = new Map(items.filter(isOnTmdb).map(i => [workKey(i), i]));
    try {
      await Promise.all([...works].filter(([key]) => !this.complete(key)).map(([, item]) => this.lookup(item)));
    } finally { this.save(); }
    return items.filter(i => this.for(i)).length;
  }

  complete(key) { const e = this.entries.get(key); return !!(e?.tmdb && e.imdb); }
  due(key) {
    const e = this.entries.get(key);
    return !e || (!this.complete(key) && Date.now() - e.at > RETRY_MISSING);
  }

  // Looks up new works in the background. Can be called at any time.
  // Without automatic fetching, only the entries whose ids are given are looked up.
  sync(ids = []) {
    const items = this.getItems().filter(isOnTmdb), all = new Set(items.map(workKey));
    for (const key of this.entries.keys()) if (!all.has(key)) this.entries.delete(key);
    if (!this.posters.token) return;
    for (const item of items) if ((this.auto || ids.includes(item.id)) && !item.deleted && this.due(workKey(item))) this.queue.set(workKey(item), item);
    if (!this.running && this.queue.size) {
      this.fails = 0;
      this.running = Promise.all(Array.from({ length: WORKERS }, () => this.work()))
        .then(() => { this.save(); })
        .catch(e => console.error(e))
        .finally(() => {
          this.running = null;
          this.queue.clear();
        });
    }
    return this.running;
  }

  async work() {
    while (this.queue.size && this.fails < 6) {
      const [key, item] = this.queue.entries().next().value;
      this.queue.delete(key);
      try {
        await this.lookup(item);
        this.fails = 0;
        if (this.entries.size % 25 === 0) this.save();
      } catch (e) {
        // A temporary error is not saved as a missing link.
        this.fails = e.key ? Infinity : this.fails + 1;
        if (!e.key) this.retryTimer ??= setTimeout(() => { this.retryTimer = null; this.sync(); }, 10 * 60_000).unref();
      }
    }
  }
}
