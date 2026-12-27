// Calculates the year in review. Used in the browser, but does not touch the page, so that it can be tested.
const KINDS = ['film', 'series', 'book', 'game'];
const count = (list, key) => {
  const out = new Map();
  for (const i of list) { const k = key(i); if (k != null) out.set(k, (out.get(k) ?? 0) + 1); }
  return out;
};

// The one or two things worth telling before the summary is opened. What is missing is replaced by the next in turn.
export function highlights(s) {
  return [
    // Counted like the bar in the chart, so that the two never disagree.
    s.ratings[9] > 0 && { name: 'fives', n: s.ratings[9] },
    s.average != null && { name: 'average', value: s.average },
    s.busiest.length === 1 && { name: 'month', month: s.busiest[0] },
    s.totals.length > 0 && { name: 'total', total: s.totals[0] },
  ].filter(Boolean).slice(0, 2);
}

export function summarize(items, year, type = '') {
  // An uncertain date is often the day something was entered, not when it was watched. Such entries are left out entirely.
  const inYear = y => items.filter(i => !i.unsure && i.date?.startsWith(y) && (!type || i.type === type));
  const now = inYear(year), last = String(year - 1), before = inYear(last);
  if (now.length < 3) return null;
  const left = y => items.filter(i => i.unsure && i.date?.startsWith(y) && (!type || i.type === type)).length;

  const have = count(now, i => i.type), had = count(before, i => i.type);
  const kinds = KINDS.filter(k => have.has(k) || had.has(k)).map(k => ({ type: k, n: have.get(k) ?? 0, before: had.get(k) ?? 0 }));

  // Ten bars, one per half star. Quarter ratings count towards the half they have passed.
  const rated = now.filter(i => i.rating != null);
  const ratings = Array(10).fill(0), quarters = Array(10).fill(false);
  for (const i of rated) {
    const step = Math.max(1, Math.floor(i.rating * 2)) - 1;
    ratings[step]++;
    if (i.rating > (step + 1) / 2) quarters[step] = true;
  }
  const top = Math.max(...rated.map(i => i.rating));
  const titles = new Set();
  const favourites = rated.filter(i => i.rating === top).sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0)
    .filter(i => { const k = `${i.type}|${i.title}|${i.released}`; return !titles.has(k) && titles.add(k); });

  const months = Array(12).fill(0);
  for (const i of now) if (i.date.length > 4) months[Number(i.date.slice(5, 7)) - 1]++;
  const most = Math.max(...months), busiest = months.flatMap((n, m) => n === most && n > 1 ? [m] : []);

  // A rewatch or a new season is not a new work. Several directors count separately, but "Studio, Inc." is one name.
  const works = [...new Map(now.map(i => [JSON.stringify([i.type, i.title, i.released]), i])).values()];
  const credits = works.flatMap(i => !i.creator ? [] : (i.type === 'game' ? [i.creator] : i.creator.split(', ')).map(name => JSON.stringify([i.type, name])));
  const names = [...count(credits, k => k)].filter(([, n]) => n > 1)
    .sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => { const [kind, name] = JSON.parse(k); return { type: kind, name, n }; });

  // Only what is known is added up. known and n tell how much that is.
  const total = (name, types, value) => {
    const list = now.filter(i => types.includes(i.type)), known = list.filter(value);
    return { name, sum: known.reduce((sum, i) => sum + value(i), 0), known: known.length, n: list.length };
  };
  const totals = [total('watched', ['film', 'series'], i => i.runtime), total('pages', ['book'], i => i.pages), total('playTime', ['game'], i => i.minutes)].filter(k => k.known);
  // A series is several seasons, so its length cannot be compared to that of a film.
  const longest = [['film', 'runtime'], ['book', 'pages'], ['game', 'minutes']].flatMap(([kind, key]) => {
    const list = works.filter(i => i.type === kind && i[key]);
    return list.length > 1 ? [list.reduce((a, b) => b[key] > a[key] ? b : a)].map(item => ({ item, value: item[key] })) : [];
  });

  return {
    kinds, compared: before.length ? last : null, unsure: { now: left(year), before: before.length ? left(last) : 0 },
    totals, longest,
    average: rated.length ? rated.reduce((sum, i) => sum + i.rating, 0) / rated.length : null,
    ratings, quarters, top: rated.length ? top : null, favourites, months, busiest: busiest.length < 3 ? busiest : [], names,
  };
}
