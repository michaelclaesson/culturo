import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { PALETTES } from './brand.js';
import { DEFAULT_LANGUAGE, isCode } from './languages.js';
import { Problem } from '../public/translate.js';

export const TYPES = ['film', 'series', 'book', 'game'];
export const SOURCES = ['letterboxd', 'goodreads', 'trakt', 'howlongtobeat'];
const KEEP_BACKUPS = 30;
const DEFAULTS = { language: DEFAULT_LANGUAGE, defaultYear: 'latest', hiddenYears: [], titleColor: true, titleSize: false, compact: false, swedishTitles: false, siteName: null, tagline: null, palette: 'neutral', logo: null, showName: true, showAdminLink: true, showComments: false, showSummary: true,
  showPosters: true, defaultSort: 'rating', defaultOrder: 'desc', typeOrder: TYPES };

// Types that were added after the order was saved come last.
const everyType = order => [...order, ...TYPES.filter(k => !order.includes(k))];

export class InputError extends Problem {}

const fail = (key, params) => { throw new InputError(key, params); };
const invalid = field => fail('error.value', { field });

function text(v, max, name) {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || v.length > max) invalid(name);
  return v.trim() || null;
}

// Dates are YYYY-MM-DD, or just YYYY when the day is unknown.
export function validDate(v) {
  if (/^\d{4}$/.test(v)) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === v;
}

const CLEAN = {
  type: v => TYPES.includes(v) ? v : invalid('type'),
  title: v => text(v, 500, 'title') ?? fail('error.titleMissing'),
  titleSv: v => text(v, 500, 'titleSv'),
  creator: v => text(v, 300, 'creator'),
  detail: v => text(v, 300, 'detail'),
  released: v => v == null || v === '' ? null
    : Number.isInteger(v) && v > -3000 && v < 3000 ? v : invalid('released'),
  date: v => v == null || v === '' ? null : typeof v === 'string' && validDate(v) ? v : fail('error.date'),
  rating: v => v == null ? null
    : typeof v === 'number' && v >= 0.25 && v <= 5 && Number.isInteger(v * 4) ? v : invalid('rating'),
  isbn: v => text(v, 20, 'isbn'),
  comment: v => text(typeof v === 'string' ? v.replace(/\r\n?/g, '\n') : v, 20000, 'comment'),
  tmdb: v => v == null ? null : Number.isInteger(v) && v > 0 ? v : invalid('tmdb'),
  // Only games have these two. The playing time is the user's own, in whole minutes.
  platform: v => text(v, 100, 'platform'),
  minutes: v => v == null ? null : Number.isInteger(v) && v > 0 && v <= 6_000_000 ? v : invalid('minutes'),
  // The work on TMDB or IGDB chosen in the search, such as "movie/949" or "game/1942".
  ref: v => v == null ? null : typeof v === 'string' && /^(movie|tv|game)\/[1-9]\d{0,9}$/.test(v) ? v : invalid('ref'),
  url: v => {
    const u = text(v, 1000, 'url');
    if (u && !/^https?:\/\//i.test(u)) fail('error.link');
    return u;
  },
};

export function clean(input) {
  const out = {};
  for (const k of Object.keys(CLEAN)) if (k in input) out[k] = CLEAN[k](input[k]);
  return out;
}

const complete = input => clean({
  creator: null, detail: null, released: null, date: null, rating: null, url: null, isbn: null, tmdb: null, title: null, ...input,
});

// A film without a diary entry gets a new key when it is added to the diary on Letterboxd.
// Move the old entry to the new key then, so that the user's choices follow along and no duplicate appears.
function adoptDiary(items, incoming) {
  const film = i => `${String(i.title).trim()}|${i.released ?? ''}`;
  const keys = new Set(incoming.map(r => r?.key));
  const first = new Map();
  for (const r of incoming) {
    // A rewatch is another occasion than the one the old entry is about.
    if (typeof r?.key !== 'string' || !r.key.startsWith('diary|') || r.detail === '@rewatch') continue;
    if (Object.hasOwn(items, `letterboxd:${r.key}`)) continue;
    const other = first.get(film(r));
    if (!other || (r.date ?? '9999') < (other.date ?? '9999')) first.set(film(r), r);
  }
  for (const [id, it] of Object.entries(items)) {
    if (!id.startsWith('letterboxd:film|') || keys.has(id.slice('letterboxd:'.length))) continue;
    const r = first.get(film(it.src));
    if (!r) continue;
    items[`letterboxd:${r.key}`] = it;
    delete items[id];
  }
}

// The browser converts all images to PNG before sending them, so that for example SVG with scripts is never saved.
function readLogo(v) {
  if (typeof v !== 'string' || v.length > 2_000_000) fail('error.logoSize');
  const data = Buffer.from(v, 'base64');
  if (data.length < 33 || data.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n' || data.toString('latin1', 12, 16) !== 'IHDR') fail('error.logoType');
  const width = data.readUInt32BE(16), height = data.readUInt32BE(20);
  if (!width || !height || width > 2000 || height > 2000) fail('error.logoDimensions');
  return { data, logo: { file: createHash('sha256').update(data).digest('hex').slice(0, 24) + '.png', width, height } };
}

// Early versions were only in Swedish, even in what was saved. Translate older files and backups.
function upgrade({ items = {}, settings }) {
  const detail = v => v === 'Omtitt' ? '@rewatch' : v === 'Specialavsnitt' ? '@specials' : v?.replace(/^Säsong (?=[\d–, ]+$)/, '@seasons ');
  const item = it => ['letterboxd', 'trakt'].includes(it?.source) && typeof it.src?.detail === 'string' ? { ...it, src: { ...it.src, detail: detail(it.src.detail) } } : it;
  return {
    items: Object.fromEntries(Object.entries(items).map(([id, it]) => [id.replace(/^letterboxd:dagbok\|/, 'letterboxd:diary|'), item(it)])),
    settings: settings && { language: 'sv', ...settings,
      ...(settings.defaultYear === 'alla' && { defaultYear: 'all' }), ...(settings.palette === 'rosa' && { palette: 'pink' }) },
  };
}

// Checks an entry from a backup as strictly as a new one.
function readItem(id, it) {
  const object = v => v && typeof v === 'object' && !Array.isArray(v);
  if (!object(it) || !object(it.src) || !object(it.edit ?? {})) fail('error.backupItem');
  if (![...SOURCES, 'manual'].includes(it.source) || !id.startsWith(it.source + ':') || id.length > 720) fail('error.backupItem');
  const { titleSv: _, ...src } = complete(it.src), { titleSv: __, ...edit } = clean(it.edit ?? {}), titleSv = CLEAN.titleSv(it.titleSv);
  if (it.src.unsure) src.unsure = true;
  return { source: it.source, src, edit, ...(it.deleted && { deleted: true }), ...(it.hidden && { hidden: true }), ...(titleSv && { titleSv }) };
}

// A comment written here is not a change to an original that has none, so it is not removed when the original is restored.
const isOwnComment = (it, k) => k === 'comment' && !it.src.comment;

export class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'anno.json');
    fs.mkdirSync(path.join(dir, 'backup'), { recursive: true });
    // A broken file must stop the start, not be silently replaced by an empty list.
    const saved = upgrade(fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : {});
    this.items = saved.items;
    // defaultYear is "latest", "all" or a year. Only hidden years are saved, so new years show at once.
    this.settings = { ...DEFAULTS, ...saved.settings };
    this.settings.typeOrder = everyType(this.settings.typeOrder);
  }

  // Each entry has "src" (what was imported) and "edit" (the user's changes).
  // The changes lie on top, so a new import never overwrites them.
  view(id) {
    const it = this.items[id];
    return {
      id, source: it.source, ...it.src, ...it.edit,
      unsure: !!it.src.unsure && !('date' in it.edit),
      edited: Object.keys(it.edit).some(k => !isOwnComment(it, k)),
      deleted: !!it.deleted,
      hidden: !!it.hidden,
      titleSv: it.titleSv ?? null,
    };
  }

  all() { return Object.keys(this.items).map(id => this.view(id)); }

  public() {
    const hidden = new Set(this.settings.hiddenYears), { showComments } = this.settings;
    return this.all().filter(i => !i.deleted && !i.hidden && i.date && !hidden.has(i.date.slice(0, 4)))
      .map(({ id, type, title, titleSv, creator, detail, released, date, rating, url, platform, minutes, unsure, comment }) =>
        ({ id, type, title, titleSv, creator, detail, released, date, rating, url, ...(type === 'game' && { platform, minutes }), ...(unsure && { unsure }), ...(showComments && comment && { comment }) }));
  }

  publicSettings() {
    const { defaultYear, hiddenYears, titleColor, titleSize, compact, swedishTitles, showSummary, showAdminLink, showPosters, defaultSort, defaultOrder, typeOrder } = this.settings;
    return { defaultYear: hiddenYears.includes(defaultYear) ? 'latest' : defaultYear, titleColor, titleSize, compact, swedishTitles, showSummary, showAdminLink, showPosters, defaultSort, defaultOrder, typeOrder };
  }

  configure({ defaultYear, hiddenYears, titleColor = this.settings.titleColor, titleSize = this.settings.titleSize, swedishTitles = this.settings.swedishTitles, compact = this.settings.compact,
    siteName = this.settings.siteName, tagline = this.settings.tagline, palette = this.settings.palette, language = this.settings.language,
    showName = this.settings.showName, showAdminLink = this.settings.showAdminLink, showComments = this.settings.showComments, showSummary = this.settings.showSummary,
    showPosters = this.settings.showPosters, defaultSort = this.settings.defaultSort, defaultOrder = this.settings.defaultOrder, typeOrder = this.settings.typeOrder, logo }, { items = this.items, snapshot = false, dry = false } = {}) {
    const year = v => typeof v === 'string' && /^\d{4}$/.test(v);
    if (!Array.isArray(hiddenYears) || hiddenYears.length > 500 || !hiddenYears.every(year)) invalid('hiddenYears');
    if (!year(defaultYear) && !['latest', 'all'].includes(defaultYear)) invalid('defaultYear');
    if (hiddenYears.includes(defaultYear)) fail('error.defaultYear');
    if (![titleColor, titleSize, compact, swedishTitles, showName, showAdminLink, showComments, showSummary, showPosters].every(v => typeof v === 'boolean')) invalid('settings');
    if (!['rating', 'date'].includes(defaultSort)) invalid('defaultSort');
    if (!['desc', 'asc'].includes(defaultOrder)) invalid('defaultOrder');
    if (!Array.isArray(typeOrder) || new Set(typeOrder).size !== typeOrder.length || !typeOrder.every(k => TYPES.includes(k))) invalid('typeOrder');
    if (typeof palette !== 'string' || !Object.hasOwn(PALETTES, palette)) invalid('palette');
    if (!isCode(language)) invalid('language');
    // A logo left out means unchanged, null means remove.
    const old = this.settings.logo, made = logo ? readLogo(logo) : null;
    if (dry) return this.settings;
    this.settings = { language, defaultYear, hiddenYears: [...new Set(hiddenYears)].sort(), titleColor, titleSize, compact, swedishTitles,
      siteName: text(siteName, 60, 'siteName'), tagline: text(tagline, 120, 'tagline'), palette,
      showName, showAdminLink, showComments, showSummary, showPosters, defaultSort, defaultOrder, typeOrder: everyType(typeOrder), logo: logo === undefined ? old : made?.logo ?? null };
    if (made) {
      fs.mkdirSync(path.join(this.dir, 'brand'), { recursive: true });
      fs.writeFileSync(path.join(this.dir, 'brand', made.logo.file), made.data);
    }
    this.commit(items, { snapshot });
    if (old && old.file !== this.settings.logo?.file) fs.rmSync(path.join(this.dir, 'brand', old.file), { force: true });
    return this.settings;
  }

  backup() {
    const file = this.settings.logo && path.join(this.dir, 'brand', path.basename(this.settings.logo.file));
    return { version: 1, settings: this.settings, items: this.items, ...(file && fs.existsSync(file) && { logo: fs.readFileSync(file, 'base64') }) };
  }

  // Replaces the list and the settings. Everything is checked first, so a broken backup changes nothing.
  restore(copy, { dry = false } = {}) {
    const object = v => v && typeof v === 'object' && !Array.isArray(v);
    if (!object(copy) || copy.version !== 1 || !object(copy.items) || !object(copy.settings)) fail('error.backupFile');
    const old = upgrade(copy);
    const items = Object.fromEntries(Object.entries(old.items).map(([id, it]) => [id, readItem(id, it)]));
    // Older backups do not include the logo itself. Then the current one is kept.
    const logo = copy.logo ?? (old.settings.logo ? undefined : null);
    const count = { items: Object.keys(items).length, replaced: Object.keys(this.items).length };
    this.configure({ ...DEFAULTS, ...old.settings, logo }, { items, snapshot: true, dry });
    return count;
  }

  commit(items, { snapshot = false } = {}) {
    if (fs.existsSync(this.file)) {
      const now = new Date().toISOString();
      const name = snapshot ? now.replace(/[:.]/g, '-') : now.slice(0, 10);
      const dest = path.join(this.dir, 'backup', name + '.json');
      if (!fs.existsSync(dest)) fs.copyFileSync(this.file, dest);
      const old = fs.readdirSync(path.join(this.dir, 'backup')).sort().slice(0, -KEEP_BACKUPS);
      for (const f of old) fs.unlinkSync(path.join(this.dir, 'backup', f));
    }
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, settings: this.settings, items }));
    fs.renameSync(tmp, this.file);
    this.items = items;
  }

  create(input) {
    if (!input || typeof input !== 'object') invalid('item');
    const id = 'manual:' + randomUUID();
    const { titleSv, ...src } = complete(input);
    // Hidden from the start, so that visitors never see it for a moment.
    const hidden = input.hidden === true;
    this.commit({ ...this.items, [id]: { source: 'manual', src, edit: {}, ...(hidden && { hidden }), ...(titleSv && { titleSv }) } });
    return this.view(id);
  }

  update(ids, { set, action }) {
    if (!Array.isArray(ids) || !ids.length) fail('error.noItems');
    const patch = set ? clean(set) : null;
    if (action === undefined ? !patch : !['delete', 'restore', 'reset', 'confirm', 'hide', 'show', 'resetDate'].includes(action)) invalid('action');
    const next = { ...this.items };
    for (const id of ids) {
      if (typeof id !== 'string' || !Object.hasOwn(next, id)) fail('error.gone');
      const it = { ...next[id], edit: { ...next[id].edit } };
      if (patch) for (const [k, v] of Object.entries(patch)) {
        // Never present in the sources, so it is saved separately and not counted as a change to the original.
        if (k === 'titleSv') { if (v) it.titleSv = v; else delete it.titleSv; continue; }
        // The same value as the original is not a change, except for uncertain dates.
        if (v === (it.src[k] ?? null) && !(k === 'date' && it.src.unsure)) delete it.edit[k];
        else it.edit[k] = v;
      }
      if (action === 'delete') it.deleted = true;
      if (action === 'restore') delete it.deleted;
      if (action === 'hide') it.hidden = true;
      if (action === 'show') delete it.hidden;
      if (action === 'resetDate') delete it.edit.date;
      if (action === 'reset') it.edit = Object.fromEntries(Object.entries(it.edit).filter(([k]) => isOwnComment(it, k)));
      if (action === 'confirm') it.edit.date = 'date' in it.edit ? it.edit.date : it.src.date;
      next[id] = it;
    }
    this.commit(next);
    return ids.map(id => this.view(id));
  }

  import(source, incoming, { full = false, dry = false } = {}) {
    if (!SOURCES.includes(source)) invalid('source');
    if (!Array.isArray(incoming) || !incoming.length) fail('error.importEmpty');
    if (incoming.length > 20000) fail('error.importMany');
    const next = { ...this.items };
    const seen = new Set();
    const count = { added: 0, updated: 0, unchanged: 0, removed: 0, keptDeleted: 0 };
    if (source === 'letterboxd') adoptDiary(next, incoming);
    for (const raw of incoming) {
      if (typeof raw?.key !== 'string' || !raw.key || raw.key.length > 700) invalid('key');
      const id = `${source}:${raw.key}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const { titleSv, ...src } = complete(raw);
      if (raw.unsure) src.unsure = true;
      const old = Object.hasOwn(next, id) ? next[id] : null;
      if (!old) {
        next[id] = { source, src, edit: {} };
        count.added++;
        continue;
      }
      // Goodreads sometimes loses the date read in its export. Keep the certain date we already have.
      if (old.src.date && !old.src.unsure && (!src.date || src.unsure)) {
        src.date = old.src.date;
        delete src.unsure;
      }
      // If an uncertain date was removed and the source now has a real one, use it.
      const edit = { ...old.edit };
      if (edit.date === null && old.src.unsure && src.date && !src.unsure) delete edit.date;
      if (old.deleted) count.keptDeleted++;
      else if (JSON.stringify(old.src) === JSON.stringify(src)) count.unchanged++;
      else count.updated++;
      next[id] = { ...old, src, edit };
    }
    // A complete export mirrors the source. What the user has changed, hidden or deleted is kept.
    if (full) for (const [id, it] of Object.entries(next)) {
      if (it.source === source && !seen.has(id) && !it.deleted && !it.hidden && !Object.keys(it.edit).length) {
        delete next[id];
        count.removed++;
      }
    }
    if (!dry) this.commit(next, { snapshot: true });
    return count;
  }
}
