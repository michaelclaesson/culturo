// Reads export files from Letterboxd, Goodreads, Trakt and HowLongToBeat right in the browser.

import { Problem } from '../translate.js';

async function inflate(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export async function unzip(buffer) {
  const v = new DataView(buffer), out = [];
  let end = buffer.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Problem('error.zipRead');
  let p = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Problem('error.zipDamaged');
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), local = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buffer, p + 46, nameLen));
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (!/\.(csv|json)$/i.test(name)) continue;
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = new Uint8Array(buffer, start, size);
    if (method !== 0 && method !== 8) throw new Problem('error.zipMethod', { name });
    out.push({ name, text: new TextDecoder().decode(method ? await inflate(raw) : raw) });
  }
  return out;
}

export function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = (rows.shift() ?? []).map(h => h.trim());
  return rows.filter(r => r.some(Boolean)).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const int = v => /^-?\d+$/.test(String(v ?? '').trim()) ? Number(v) : null;
const stars = v => { const n = Math.round(Number(v) * 4) / 4; return n >= 0.25 && n <= 5 ? n : null; };
const isoDate = v => { const s = String(v ?? '').trim().replaceAll('/', '-'); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null; };

// Letterboxd and Goodreads save reviews with some HTML. The rest of the item is left as it was if there is no text.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function comment(v) {
  const text = String(v ?? '').replace(/\r\n?/g, '\n').replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/&(?:#(\d{1,6})|(\w+));/g, (all, n, name) => n ? String.fromCodePoint(Number(n)) : Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : all)
    .replace(/\n{3,}/g, '\n\n').trim().slice(0, 20000);
  return text ? { comment: text } : {};
}

export function letterboxd({ diary = [], ratings = [], watched = [], reviews = [] }) {
  const items = [], filmKey = r => `${r.Name}|${r.Year}`;
  const ratingOf = new Map(ratings.map(r => [filmKey(r), stars(r.Rating)]));
  // A review of a diary entry has the same link. Others belong to the film itself.
  const reviewOf = new Map(reviews.map(r => [r['Letterboxd URI'], r.Review])), linked = new Set(diary.map(r => r['Letterboxd URI']));
  const loose = new Map(reviews.filter(r => !linked.has(r['Letterboxd URI'])).map(r => [filmKey(r), r.Review]));
  const entries = new Map();
  for (const r of diary) entries.set(filmKey(r), (entries.get(filmKey(r)) ?? 0) + 1);
  const logged = new Set();
  const base = r => ({ type: 'film', title: r.Name, released: int(r.Year), url: r['Letterboxd URI'] || null });
  for (const r of diary) {
    logged.add(filmKey(r));
    const date = isoDate(r['Watched Date']);
    items.push({
      key: 'diary|' + (r['Letterboxd URI'] || `${filmKey(r)}|${r['Watched Date']}`), ...base(r),
      date: date ?? isoDate(r.Date), unsure: !date, rating: stars(r.Rating),
      detail: r.Rewatch === 'Yes' ? '@rewatch' : null, ...comment(reviewOf.get(r['Letterboxd URI']) ?? (entries.get(filmKey(r)) === 1 ? loose.get(filmKey(r)) : null)),
    });
  }
  // Without a diary entry, Letterboxd only knows when the film was marked, not when it was watched.
  const rest = new Map();
  for (const r of [...watched, ...ratings]) if (!logged.has(filmKey(r))) rest.set(filmKey(r), r);
  for (const [k, r] of rest)
    items.push({ key: 'film|' + k, ...base(r), date: isoDate(r.Date), unsure: true, rating: ratingOf.get(k) ?? null, ...comment(loose.get(k)) });
  return items;
}

export function goodreads(rows) {
  return rows.filter(r => r['Exclusive Shelf'] === 'read').map(r => {
    const date = isoDate(r['Date Read']);
    return {
      key: r['Book Id'], type: 'book',
      title: r.Title.replace(/\s*\([^()]*#[^()]*\)\s*$/, '') || r.Title,
      creator: r.Author.replace(/\s+/g, ' ').trim() || null,
      released: int(r['Original Publication Year']) ?? int(r['Year Published']),
      date: date ?? isoDate(r['Date Added']), unsure: !date, rating: stars(r['My Rating']),
      isbn: (r.ISBN13 || r.ISBN || '').replace(/[^\dXx]/g, '') || null,
      url: `https://www.goodreads.com/book/show/${encodeURIComponent(r['Book Id'])}`, ...comment(r['My Review']),
    };
  });
}

// "11:04:15" is hours, minutes and seconds. "--" means that the time is missing.
function playMinutes(v) {
  const [, h, m, s] = /^(\d+):(\d{1,2}):(\d{1,2})$/.exec(String(v ?? '').trim()) ?? [];
  const seconds = h === undefined ? 0 : h * 3600 + m * 60 + Number(s);
  return seconds ? Math.max(1, Math.round(seconds / 60)) : null;
}

export function howlongtobeat(rows) {
  // The file has no id. The key is title and platform, since they stay the same when date, rating or time is changed.
  // The same game twice on the same platform is numbered in the order it was added on HowLongToBeat. All rows count,
  // even those not completed, so that the number does not change when a game is finished. A new playthrough gets the next number.
  const name = r => `${r.Title.trim()}|${(r.Platform ?? '').trim()}`, count = new Map(), keys = new Map();
  for (const r of [...rows].sort((a, b) => (a.Added ?? '') < (b.Added ?? '') ? -1 : (a.Added ?? '') > (b.Added ?? '') ? 1 : 0)) {
    const n = (count.get(name(r)) ?? 0) + 1;
    count.set(name(r), n);
    keys.set(r, n > 1 ? `${name(r)}|${n}` : name(r));
  }
  const marked = v => String(v ?? '').trim().toUpperCase() === 'X';
  return rows.filter(r => r.Title.trim() && marked(r.Completed) && !marked(r.Retired)).map(r => {
    const date = isoDate(r['Completion Date']), day = date && new Date(date + 'T00:00:00Z');
    // The times are alternatives for the same playthrough, from just the main story to everything. They are never added up; the longest one applies.
    // Progress does not count: it is a running counter along the way, not the time it took to finish.
    const times = ['Main Story', 'Main + Sides', 'Completionist', 'Co-Op', 'Multi-Player'].map(k => playMinutes(r[k])).filter(Boolean);
    return {
      key: keys.get(r), type: 'game', title: r.Title.trim(), platform: (r.Platform ?? '').trim() || null,
      // Without an end date the entry has no date. There is no way to guess when the game was finished.
      date: day && !isNaN(day) && day.toISOString().startsWith(date) ? date : null,
      rating: stars(r.Review / 20), minutes: times.length ? Math.max(...times) : null,
      detail: (r.Playthrough ?? '').trim() === 'Replay' ? '@rewatch' : null, ...comment(r['Review Notes']),
    };
  });
}

// Saved as a code, so that the text can be shown in the language of the page.
function seasonsText(nums) {
  const s = [...nums].sort((a, b) => a - b), parts = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (s[j + 1] === s[j] + 1) j++;
    parts.push(i === j ? `${s[i]}` : `${s[i]}–${s[j]}`);
    i = j;
  }
  if (s.length === 1 && s[0] === 0) return '@specials';
  return `@seasons ${parts.join(', ')}`;
}

// One row per series and year. A season counts towards the year it was finished.
export function trakt(lists, timeZone) {
  // Trakt stores time in UTC. Convert to the browser's time zone, or New Year's Eve ends up in the wrong year. sv-SE gives the format YYYY-MM-DD.
  const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const history = [], fallback = [], ratings = new Map(), shows = new Map(), seenIds = new Set();
  const showId = s => String(s.ids?.trakt ?? s.ids?.slug ?? s.title);
  for (const e of lists.flat()) {
    if (!e?.show?.title) continue;
    const id = showId(e.show);
    shows.set(id, e.show);
    if (e.episode && e.watched_at) {
      if (e.id != null) { if (seenIds.has(e.id)) continue; seenIds.add(e.id); }
      history.push({ id, season: e.episode.season, number: e.episode.number, at: e.watched_at });
    } else if (Array.isArray(e.seasons)) {
      for (const s of e.seasons) for (const ep of s.episodes ?? [])
        if (ep.last_watched_at) fallback.push({ id, season: s.number, number: ep.number, at: ep.last_watched_at });
    } else if (e.rated_at && !e.episode && !e.season) ratings.set(id, stars(e.rating / 2));
  }
  const covered = new Set(history.map(p => p.id));
  const plays = [...history, ...fallback.filter(p => !covered.has(p.id))]
    .filter(p => !isNaN(new Date(p.at))).sort((a, b) => new Date(a.at) - new Date(b.at));

  // Round 1 is the first viewing of each episode, round 2 the rewatch, and so on.
  const times = new Map(), rounds = new Map();
  for (const p of plays) {
    const ep = `${p.id}|${p.season}|${p.number}`, n = (times.get(ep) ?? 0) + 1;
    times.set(ep, n);
    const k = `${p.id}|${p.season}|${n}`;
    const r = rounds.get(k) ?? { id: p.id, season: p.season, n, count: 0 };
    r.count++;
    r.last = p.at;
    rounds.set(k, r);
  }
  const rows = new Map();
  for (const r of rounds.values()) {
    // A few rewatched episodes are not a rewatch of the season.
    if (r.n > 1 && r.count < rounds.get(`${r.id}|${r.season}|1`).count / 2) continue;
    const date = localDay.format(new Date(r.last)), k = `${r.id}|${date.slice(0, 4)}`;
    const row = rows.get(k) ?? { id: r.id, date, seasons: new Set() };
    row.seasons.add(r.season);
    if (date > row.date) row.date = date;
    rows.set(k, row);
  }
  return [...rows].map(([key, r]) => {
    const show = shows.get(r.id);
    return {
      key, type: 'series', title: show.title, released: int(show.year), detail: seasonsText(r.seasons),
      date: r.date, rating: ratings.get(r.id) ?? null, tmdb: int(show.ids?.tmdb),
      url: show.ids?.slug ? `https://trakt.tv/shows/${encodeURIComponent(show.ids.slug)}` : null,
    };
  });
}

const arrays = v => Array.isArray(v) ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(arrays) : [];

// files: [{name, text}]. Returns one import per source found.
export function detect(files) {
  const lb = {}, gr = [], tr = [], hl = [];
  let sawTrakt = false;
  for (const { name, text } of files) {
    // Letterboxd puts deleted entries in separate folders in the zip file.
    if (/(^|\/)(deleted|orphaned|likes|lists|__MACOSX)\//i.test(name)) continue;
    if (/\.json$/i.test(name)) {
      let data;
      try { data = JSON.parse(text); } catch { throw new Problem('error.fileJson', { name }); }
      if (data?.settings && data.items) throw new Problem('error.backupInImport');
      tr.push(...arrays(data));
      sawTrakt = true;
      continue;
    }
    const rows = parseCSV(text), cols = Object.keys(rows[0] ?? {});
    if (cols.includes('Exclusive Shelf')) gr.push(...rows);
    else if (['Title', 'Platform', 'Completed', 'Completion Date', 'Playthrough'].every(c => cols.includes(c))) hl.push(...rows);
    else if (cols.includes('Watched Date') && !cols.includes('Review')) lb.diary = rows;
    else if (cols.includes('Letterboxd URI') && cols.includes('Review')) lb.reviews = rows;
    else if (cols.includes('Letterboxd URI') && /ratings[^/]*\.csv$/i.test(name)) lb.ratings = rows;
    else if (cols.includes('Letterboxd URI') && /watched[^/]*\.csv$/i.test(name)) lb.watched = rows;
  }
  const out = [];
  if (Object.keys(lb).length) out.push({ source: 'letterboxd', items: letterboxd(lb), full: !!(lb.diary && lb.ratings && lb.watched) });
  if (gr.length) out.push({ source: 'goodreads', items: goodreads(gr), full: true });
  // Trakt splits the history into several files, so we never know for sure that everything is there.
  if (sawTrakt) out.push({ source: 'trakt', items: trakt(tr), full: false });
  if (hl.length) out.push({ source: 'howlongtobeat', items: howlongtobeat(hl), full: true });
  return out.filter(o => o.items.length);
}

export async function readFiles(list) {
  const files = [];
  for (const f of list) {
    if (/\.zip$/i.test(f.name)) files.push(...await unzip(await f.arrayBuffer()));
    else files.push({ name: f.name, text: await f.text() });
  }
  return detect(files);
}
