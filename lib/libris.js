import { InputError } from './store.js';

const norm = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const list = v => v == null ? [] : Array.isArray(v) ? v : [v];
const mainTitles = o => list(o?.hasTitle).filter(t => !t['@type'] || t['@type'] === 'Title').flatMap(t => list(t.mainTitle));

// Bara utgåvor där Libris anger just den här originaltiteln räknas. Hellre ingen titel än fel.
export function pickSwedish(records, { title, creator }) {
  const want = new Set([title, title.replace(/\s*\([^()]*\)\s*$/, '')].map(norm).filter(Boolean));
  const surname = norm(creator).split(' ').pop();
  if (!surname) return null;
  const found = new Map();
  for (const r of records) {
    const work = list(r.instanceOf)[0];
    const names = list(work?.contribution).flatMap(c => list(c.agent)).map(a => norm([a.givenName, a.familyName, a.name].flat().join(' ')));
    if (!names.some(n => n.split(' ').includes(surname))) continue;
    // Libris kan ange den engelska titeln inom parentes efter originalspråkets.
    const originals = list(work.translationOf).flatMap(mainTitles).flatMap(t => [t, ...[...t.matchAll(/\(([^()]+)\)/g)].map(m => m[1])]);
    if (!originals.some(t => want.has(norm(t)))) continue;
    const swedish = mainTitles(r)[0]?.replace(/\s*(\(svensk utgåva\)|filmutgåva)\s*$/i, '').trim();
    if (!swedish) continue;
    const hit = found.get(norm(swedish)) ?? { title: swedish, n: 0 };
    hit.n++;
    found.set(norm(swedish), hit);
  }
  const best = [...found.values()].sort((a, b) => b.n - a.n)[0];
  return best && !want.has(norm(best.title)) ? best.title : null;
}

export async function swedishTitle(item, f = fetch) {
  const q = new URLSearchParams({ q: `${item.title.replace(/\s*\([^()]*\)\s*$/, '')} ${item.creator ?? ''}`,
    'instanceOf.language.@id': 'https://id.kb.se/language/swe', _limit: '40' });
  let data;
  try {
    const res = await f(`https://libris.kb.se/find.jsonld?${q}`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Svar ${res.status}`);
    data = await res.json();
  } catch (e) {
    console.error('Libris:', e.message);
    throw new InputError('Libris svarar inte. Försök igen om en stund.');
  }
  return pickSwedish(data.items ?? [], item);
}
