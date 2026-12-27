import { InputError } from './errors.js';

// Unlike in works.js, an apostrophe disappears instead of splitting the word, since Libris often leaves it out.
const normalizeTitle = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const list = v => v == null ? [] : Array.isArray(v) ? v : [v];
const mainTitles = o => list(o?.hasTitle).filter(t => !t['@type'] || t['@type'] === 'Title').flatMap(t => list(t.mainTitle));

// Only editions where Libris states exactly this original title count. Better no title than the wrong one.
export function pickSwedish(records, { title, creator }) {
  const want = new Set([title, title.replace(/\s*\([^()]*\)\s*$/, '')].map(normalizeTitle).filter(Boolean));
  const surname = normalizeTitle(creator).split(' ').pop();
  if (!surname) return null;
  const found = new Map();
  for (const r of records) {
    const work = list(r.instanceOf)[0];
    const names = list(work?.contribution).flatMap(c => list(c.agent)).map(a => normalizeTitle([a.givenName, a.familyName, a.name].flat().join(' ')));
    if (!names.some(n => n.split(' ').includes(surname))) continue;
    // Libris may give the English title in parentheses after the one in the original language.
    const originals = list(work.translationOf).flatMap(mainTitles).flatMap(t => [t, ...[...t.matchAll(/\(([^()]+)\)/g)].map(m => m[1])]);
    if (!originals.some(t => want.has(normalizeTitle(t)))) continue;
    const swedish = mainTitles(r)[0]?.replace(/\s*(\(svensk utgåva\)|filmutgåva)\s*$/i, '').trim();
    if (!swedish) continue;
    const hit = found.get(normalizeTitle(swedish)) ?? { title: swedish, n: 0 };
    hit.n++;
    found.set(normalizeTitle(swedish), hit);
  }
  const best = [...found.values()].sort((a, b) => b.n - a.n)[0];
  return best && !want.has(normalizeTitle(best.title)) ? best.title : null;
}

export async function swedishTitle(item, f = fetch) {
  const q = new URLSearchParams({ q: `${item.title.replace(/\s*\([^()]*\)\s*$/, '')} ${item.creator ?? ''}`,
    'instanceOf.language.@id': 'https://id.kb.se/language/swe', _limit: '40' });
  let data;
  try {
    const res = await f(`https://libris.kb.se/find.jsonld?${q}`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Status ${res.status}`);
    data = await res.json();
  } catch (e) {
    console.error('Libris:', e.message);
    throw new InputError('error.libris');
  }
  return pickSwedish(data.items ?? [], item);
}
