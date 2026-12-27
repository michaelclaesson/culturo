// What the whole page shares. What only one part needs, such as the entry in the form, is kept in the module for that part.
import { readSort } from './sort.js';
import { TYPES } from './works.js';

export const siteName = document.title; // The server has filled it in. The year is added to the title later.
export const editing = location.pathname === '/edit';
export const query = new URLSearchParams(location.search);

export const state = {
  // From the server.
  items: [],
  settings: { defaultYear: 'latest', hiddenYears: [] },
  signedIn: null, // Not known until the list has loaded.
  admin: false, // Logged in and on /edit.
  // What has been chosen on the page.
  year: query.get('year'),
  type: TYPES.includes(query.get('type')) ? query.get('type') : '', // Empty means all.
  ...readSort(query), // sort and asc
  search: '',
  status: '',
  selected: new Set(),
};

// The order of the list and the types is chosen for visitors. The editing page always works the same way.
export const listSettings = () => editing ? {} : state.settings;
export const typeOrder = () => listSettings().typeOrder ?? TYPES;
