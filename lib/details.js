import fs from 'node:fs';
import path from 'node:path';
import { norm, onTmdb, workKey } from './posters.js';

const DAY = 864e5;
const REFRESH = 150 * DAY;   // TMDB tillåter att uppgifter sparas i högst sex månader.
const RETRY_MISSING = 30 * DAY;
const WORKERS = 4;
const SEASONS_PER_CALL = 20; // Så många tillägg tar TMDB emot i ett anrop.

const positive = n => Number.isFinite(n) && n > 0;
const people = list => {
  const names = [...new Set((list ?? []).map(p => p.name).filter(Boolean))].join(', ');
  return names && names.length <= 300 ? names : null;
};

// Säsongerna i "@seasons 1–3, 5", eller i det man själv har skrivit, till exempel "Säsong 2".
export function seasonsIn(detail) {
  const [, text] = /^(?:@seasons|säsong(?:erna)?|seasons?)\s+(\d[\d\s,–-]*)$/i.exec((detail ?? '').trim()) ?? [];
  if (!text) return null;
  const out = new Set();
  for (const part of text.split(',')) {
    const [from, to = from] = part.split(/[–-]/).map(Number);
    for (let n = from; n <= Math.min(to, from + 100); n++) out.add(n);
  }
  return [...out];
}

// Avsnitt utan längd räknas som snittet av de andra i säsongen.
function seasonMinutes(season) {
  const known = (season?.episodes ?? []).map(e => e.runtime).filter(positive);
  return known.length ? Math.round(known.reduce((a, b) => a + b, 0) / known.length * season.episodes.length) : null;
}

// Längd, regissör eller skapare och sidantal. Går alltid att hämta om, så de ingår inte i säkerhetskopian.
export class Details {
  constructor(dir, { posters, links, getItems }) {
    Object.assign(this, { posters, links, getItems });
    this.file = path.join(dir, 'details.json');
    this.entries = new Map(fs.existsSync(this.file) ? Object.entries(JSON.parse(fs.readFileSync(this.file, 'utf8'))) : []);
    this.queue = new Map();
  }

  start() {
    this.sync();
    setInterval(() => this.sync(), DAY).unref();
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.entries)));
    fs.renameSync(tmp, this.file);
  }

  pending() { return this.queue.size; }

  // Skaparen fylls bara i där posten själv saknar en.
  for(item) {
    const e = item.type !== 'game' && this.entries.get(workKey(item));
    if (!e) return null;
    return { creator: item.creator ?? e.creator ?? null, runtime: this.runtime(item, e), pages: e.pages ?? null };
  }

  // Utan säsong går det inte att veta hur mycket av en serie man har sett, om den inte bara har en.
  runtime(item, e) {
    if (!e.seasons) return e.minutes ?? null;
    const all = Object.keys(e.seasons), seen = seasonsIn(item.detail) ?? (item.type === 'film' || all.length === 1 && !item.detail ? all : []);
    const minutes = seen.map(n => e.seasons[n]);
    return minutes.length && minutes.every(positive) ? minutes.reduce((a, b) => a + b, 0) : null;
  }

  refFor(item) { return onTmdb(item) ? this.links.entries.get(workKey(item))?.tmdb ?? null : null; }

  due(item) {
    // En film utan träff på TMDB har inget att hämta från. Links söker igen då och då.
    if (onTmdb(item) && !this.refFor(item)) return false;
    const e = this.entries.get(workKey(item));
    if (!e || (e.ref ?? null) !== this.refFor(item)) return true;
    const age = Date.now() - e.at;
    return onTmdb(item) ? age > REFRESH : !e.pages && age > RETRY_MISSING;
  }

  async screen(ref) {
    const [kind, id] = ref.split('/');
    if (kind === 'movie') {
      const d = await this.posters.tmdb(`/movie/${id}`, { append_to_response: 'credits' });
      return d && { creator: people(d.credits?.crew?.filter(c => c.job === 'Director')), minutes: positive(d.runtime) ? d.runtime : null };
    }
    const seasons = {}, load = async from => {
      const wanted = Array.from({ length: SEASONS_PER_CALL }, (_, i) => from + i);
      const d = await this.posters.tmdb(`/tv/${id}`, { append_to_response: wanted.map(n => `season/${n}`).join(',') });
      for (const n of wanted) if (d?.[`season/${n}`]) seasons[n] = seasonMinutes(d[`season/${n}`]);
      return d;
    };
    const d = await load(1);
    if (!d) return null;
    const last = Math.min(100, Math.max(0, ...(d.seasons ?? []).map(s => s.season_number)));
    for (let from = 1 + SEASONS_PER_CALL; from <= last; from += SEASONS_PER_CALL) await load(from);
    return { creator: people(d.created_by), seasons };
  }

  // Sidantalet är mittenvärdet för bokens utgåvor på Open Library.
  async book(item) {
    const ask = async params => (await this.posters.books({ fields: 'title,author_name,number_of_pages_median', ...params }, { covers: false }))
      .filter(d => positive(d.number_of_pages_median));
    if (item.isbn) {
      const [hit] = await ask({ isbn: item.isbn });
      if (hit) return { pages: hit.number_of_pages_median };
    }
    const surname = norm(item.creator).split(' ').pop();
    if (!surname) return null;
    const titles = [...new Set([item.title, item.title.split(':')[0].trim()])];
    for (const title of titles) {
      // Titeln måste stämma, annars kan det vara en samlingsvolym.
      const hit = (await ask({ title, author: item.creator })).find(d => titles.some(t => norm(t) === norm(d.title))
        && (d.author_name ?? []).some(a => norm(a).split(' ').includes(surname)));
      if (hit) return { pages: hit.number_of_pages_median };
    }
    return null;
  }

  async lookup(item) {
    const ref = this.refFor(item), old = this.entries.get(workKey(item));
    const found = ref ? await this.screen(ref) : item.type === 'book' ? await this.book(item) : null;
    this.entries.set(workKey(item), { ...(found ?? ((old?.ref ?? null) === ref ? old : null)), ...(ref && { ref }), at: Date.now() });
    return !!found; // Hittas inget den här gången ligger det gamla kvar.
  }

  // Hämtar om direkt, även det som redan finns. Ger antalet verk som fick uppgifter.
  async fetch(items) {
    const works = [...new Map(items.filter(i => i.type !== 'game').map(i => [workKey(i), i])).values()];
    if (works.some(onTmdb)) await this.links.fetch(works);
    try {
      const done = await Promise.allSettled(works.map(i => this.lookup(i)));
      if (done.length && done.every(r => r.status === 'rejected')) throw done[0].reason;
      const found = new Set(works.filter((_, n) => done[n].value).map(workKey));
      return items.filter(i => found.has(workKey(i))).length;
    } finally { this.save(); }
  }

  // Slår upp nya verk i bakgrunden, när länkarna är klara. Kan anropas när som helst.
  async sync() {
    await this.links.sync();
    const items = this.getItems().filter(i => i.type !== 'game'), all = new Set(items.map(workKey));
    for (const key of this.entries.keys()) if (!all.has(key)) this.entries.delete(key);
    for (const item of items) if (!item.deleted && (item.type === 'book' || this.posters.token) && this.due(item)) this.queue.set(workKey(item), item);
    if (!this.running && this.queue.size) {
      // Böckerna väntar på sin tur hos Open Library, så de får en egen kö och håller inte upp filmerna.
      const lanes = [...Array(WORKERS).fill(onTmdb), i => i.type === 'book'];
      this.running = Promise.all(lanes.map(mine => this.work(mine)))
        .then(() => { this.save(); })
        .catch(e => console.error(e))
        .finally(() => {
          this.running = null;
          this.queue.clear();
        });
    }
    return this.running;
  }

  async work(mine) {
    let fails = 0;
    while (fails < 6) {
      const next = [...this.queue].find(([, i]) => mine(i));
      if (!next) return;
      this.queue.delete(next[0]);
      try {
        await this.lookup(next[1]);
        fails = 0;
        if (this.entries.size % 25 === 0) this.save();
      } catch (e) {
        // Ett tillfälligt fel sparas inte som att uppgifterna saknas.
        fails = e.key ? Infinity : fails + 1;
        if (!e.key) this.retryTimer ??= setTimeout(() => { this.retryTimer = null; this.sync(); }, 10 * 60_000).unref();
      }
    }
  }
}
