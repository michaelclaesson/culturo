import fs from 'node:fs';
import path from 'node:path';
import { Pace } from './pace.js';
import { Fatal } from './posters.js';
import { chosenMatch, normalizeText, workKey } from '../public/works.js';

// Games are looked up on IGDB. Login goes through Twitch, see api-docs.igdb.com.
const LOGIN = 'https://id.twitch.tv/oauth2/token';
const GAMES = 'https://api.igdb.com/v4/games';
const DAY = 864e5;
const RETRY_MISSING = 30 * DAY;
const WORKERS = 3; // IGDB allows at most eight open requests, and the search under Add needs room too.
const FIELDS = 'fields name,url,first_release_date,cover.image_id,game_type.type,version_parent,total_rating_count,'
  + 'alternative_names.name,platforms.name,involved_companies.developer,involved_companies.company.name;';

const plain = s => normalizeText(String(s ?? '').replaceAll('×', 'x'));
const list = v => Array.isArray(v) ? v : [];
const yearOf = r => Number.isFinite(r.first_release_date) ? new Date(r.first_release_date * 1000).getUTCFullYear() : null;

export class Igdb {
  // IGDB allows four requests per second.
  constructor({ id, secret, fetch: f = fetch, delay = 260 } = {}) {
    Object.assign(this, { id, secret, fetch: f });
    this.pace = new Pace(delay);
  }

  get ready() { return !!(this.id && this.secret); }

  async login() {
    // The credentials are sent in the body, so that they never end up in a URL or a log.
    const res = await this.fetch(LOGIN, { method: 'POST', signal: AbortSignal.timeout(15000),
      body: new URLSearchParams({ client_id: this.id, client_secret: this.secret, grant_type: 'client_credentials' }) });
    if ([400, 401, 403].includes(res.status)) throw new Fatal('error.igdbKeys');
    if (!res.ok) throw new Error(`Status ${res.status} from id.twitch.tv`);
    const { access_token: token, expires_in: seconds } = await res.json();
    return { token, until: Date.now() + seconds * 1000 - 60_000 };
  }

  // The same login is used until it expires. It is never saved to disk.
  async session() {
    const now = this.auth && await this.auth;
    if (now && now.until > Date.now()) return now;
    const mine = this.auth = this.login();
    mine.catch(() => { if (this.auth === mine) this.auth = null; });
    return mine;
  }

  async ask(body, retry = true) {
    if (!this.ready) throw new Fatal('error.igdbMissing');
    await this.pace.turn();
    const { token } = await this.session();
    const res = await this.fetch(GAMES, { method: 'POST', body, signal: AbortSignal.timeout(15000),
      headers: { 'Client-ID': this.id, Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': 'Culturo/1.0' } });
    if (res.status === 401) {
      // The login may have stopped working early. Log in again once.
      if ((await this.auth?.catch(() => null))?.token === token) this.auth = null;
      if (retry) return this.ask(body, false);
      throw new Fatal('error.igdbKeys');
    }
    this.pace.check(res);
    if (!res.ok) throw new Error(`Status ${res.status} from api.igdb.com`);
    return list(await res.json());
  }

  find(title, { editions = true, limit = 50 } = {}) {
    // Quotes and backslashes would end the search text early.
    const text = String(title).replace(/["\\\s]+/g, ' ').trim();
    return this.ask(`search "${text}"; ${FIELDS}${editions ? '' : ' where version_parent = null;'} limit ${limit};`);
  }

  async byRef(ref) {
    const id = /^game\/([1-9]\d{0,9})$/.exec(ref)?.[1];
    return id ? (await this.ask(`${FIELDS} where id = ${id}; limit 1;`))[0] ?? null : null;
  }
}

// The useful parts of a response. Everything is checked, since it is shown on the page or becomes part of a URL.
export function readGame(r) {
  const creator = [...new Set(list(r.involved_companies).filter(c => c.developer).map(c => c.company?.name).filter(Boolean))].join(', ');
  return {
    id: r.id, title: r.name, released: yearOf(r), creator: creator && creator.length <= 300 ? creator : null,
    url: /^https:\/\/www\.igdb\.com\/games\/[\w-]+$/.test(r.url) ? r.url : null,
    cover: /^\w+$/.test(r.cover?.image_id ?? '') ? r.cover.image_id : null,
  };
}
export const coverUrl = id => `https://images.igdb.com/igdb/image/upload/t_cover_big/${id}.jpg`;

const SAME_PLATFORM = { pc: 'pc microsoft windows', 'super nintendo': 'super nintendo entertainment system' };
const FAMILIES = [/^(playstation|ps vita|psp)/, /^xbox/, /^(pc|windows|mac|linux|dos)\b/, /^(mobile|ios|android)/, /nintendo|^wii|^game boy/];
const family = p => FAMILIES.findIndex(f => f.test(p));
// 2: the game is on the platform. 1: on one in the same family, such as a PS4 game on PS5, or there is no way to know. 0: no.
function fits(platform, r) {
  const own = normalizeText(platform), names = list(r.platforms).map(p => normalizeText(p.name));
  if (names.includes(SAME_PLATFORM[own] ?? own)) return 2;
  return !names.length || family(own) < 0 || names.some(n => family(n) === family(own)) ? 1 : 0;
}

// Better no cover than the wrong one: the name must match completely, and year and platform must not contradict it.
export function pickGame(results, { title, released, platform }) {
  const want = plain(title);
  if (!want) return null;
  const off = r => !released ? 0 : yearOf(r) ? Math.abs(released - yearOf(r)) : Infinity;
  let same = results.filter(r => !/^(mod|fork|update)$/i.test(r.game_type?.type ?? '') && off(r) <= 1
    && [r.name, ...list(r.alternative_names).map(a => a.name)].some(n => plain(n) === want));
  // The right name goes before a nickname, and the game itself before a collector's edition.
  const prefer = test => { const some = same.filter(test); if (some.length) same = some; };
  prefer(r => plain(r.name) === want);
  prefer(r => !r.version_parent);
  const all = same;
  if (platform) {
    const best = Math.max(0, ...same.map(r => fits(platform, r)));
    same = best ? same.filter(r => fits(platform, r) === best) : [];
  }
  const nearest = Math.min(...same.map(off)), votes = r => r.total_rating_count ?? 0;
  const [first, second] = same.filter(r => off(r) === nearest).sort((a, b) => votes(b) - votes(a));
  // An almost unknown game must not win on platform when a known one has the same name, unless it is a new release of it.
  const reissue = r => /^(remaster|remake|port|expanded game)$/i.test(r.game_type?.type ?? '');
  if (first && votes(first) < 5 && !reissue(first) && all.some(r => votes(r) >= 20)) return null;
  // If several share the name, such as an original and its remake, one must be clearly the best known.
  return first && (!second || votes(first) >= 5 * Math.max(1, votes(second))) ? first : null;
}

// Cover, year, developer and link for the games in the list. Can always be fetched again, so they are not part of the backup.
export class Games {
  constructor(dir, { igdb, getItems, auto = true }) {
    Object.assign(this, { igdb, getItems, auto });
    this.file = path.join(dir, 'games.json');
    this.entries = new Map(fs.existsSync(this.file) ? Object.entries(JSON.parse(fs.readFileSync(this.file, 'utf8'))) : []);
    this.asking = new Map();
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

  // The last ones have left the queue, but are not done yet.
  pending() { return this.queue.size || (this.running ? 1 : 0); }

  // Only fills in what the entry itself lacks.
  for(item) {
    const e = item.type === 'game' && this.entries.get(workKey(item));
    return e?.id ? { released: item.released ?? e.released, creator: item.creator ?? e.creator, url: item.url ?? e.url } : null;
  }

  due(key) {
    const e = this.entries.get(key);
    return !e || (!e.id && Date.now() - e.at > RETRY_MISSING);
  }

  // Covers and details are fetched separately, but a game is only looked up once.
  async get(item, { fresh = false } = {}) {
    const key = workKey(item);
    if (!fresh && !this.due(key)) return this.entries.get(key);
    if (!this.asking.has(key)) this.asking.set(key, this.lookup(item, key).finally(() => this.asking.delete(key)));
    const entry = await this.asking.get(key);
    if (fresh) this.save();
    return entry;
  }

  async lookup(item, key) {
    const ref = chosenMatch(item);
    // If the chosen game no longer exists, nothing is better than a guess.
    const hit = ref ? await this.igdb.byRef(ref) : pickGame(await this.igdb.find(item.title), item);
    const { title: _, ...entry } = hit ? readGame(hit) : { id: null };
    this.entries.set(key, { ...entry, at: Date.now() });
    return this.entries.get(key);
  }

  // Looks up new games in the background. Can be called at any time.
  // Without automatic fetching, only the entries whose ids are given are looked up.
  sync(ids = []) {
    const items = this.getItems().filter(i => i.type === 'game'), all = new Set(items.map(workKey));
    for (const key of this.entries.keys()) if (!all.has(key)) this.entries.delete(key);
    if (!this.igdb.ready) return;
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
        await this.get(item);
        this.fails = 0;
      } catch (e) {
        // A temporary error is not saved as a missing game.
        this.fails = e.key ? Infinity : this.fails + 1;
        if (!e.key) this.retryTimer ??= setTimeout(() => { this.retryTimer = null; this.sync(); }, 10 * 60_000).unref();
      }
    }
  }
}
