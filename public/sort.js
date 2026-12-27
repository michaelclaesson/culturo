// The order of the list in the address. A visitor's own choice wins over the site's setting.
const SORTS = ['rating', 'date'], ORDERS = ['desc', 'asc'];

export const usualSort = settings => ({ sort: settings?.defaultSort === 'date' ? 'date' : 'rating', asc: settings?.defaultOrder === 'asc' });

// Older links have only what differed from the highest rating first, such as ?sort=date or ?order=asc.
export function readSort(query, settings) {
  const sort = SORTS.find(v => v === query.get('sort')), order = ORDERS.find(v => v === query.get('order'));
  return sort || order ? { sort: sort ?? 'rating', asc: order === 'asc' } : usualSort(settings);
}

// Both parts are written, so that a link means the same thing after the setting has changed.
export function writeSort(query, { sort, asc }, settings) {
  const usual = usualSort(settings);
  if (sort === usual.sort && asc === usual.asc) return;
  query.set('sort', sort);
  query.set('order', asc ? 'asc' : 'desc');
}
