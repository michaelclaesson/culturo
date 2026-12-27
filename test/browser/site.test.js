// The most important things people do on the site, in a real browser. Run with npm run test:browser.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../../server.js';
import { Store } from '../../lib/store.js';
import { openChrome } from './chrome.js';

const PASSWORD = 'a-long-password';
const ENTRIES = [
  { type: 'film', title: 'Heat', creator: 'Michael Mann', released: 1995, date: '2024-03-01', rating: 5 },
  { type: 'film', title: 'Alien', creator: 'Ridley Scott', released: 1979, date: '2024-02-01', rating: 4 },
  { type: 'book', title: 'Dune', creator: 'Frank Herbert', released: 1965, date: '2024-01-01', rating: 4.5 },
  { type: 'game', title: 'Portal', creator: 'Valve', released: 2007, date: '2023-05-01', rating: 5, platform: 'PC', minutes: 200 },
  { type: 'film', title: 'Undated', released: 2000 },
];

let chrome;
before(async () => { chrome = await openChrome(); });
after(() => chrome.close());

// Answers like TMDB, with a single film. Nothing else exists.
async function fakeFetch(url) {
  const { pathname } = new URL(url);
  const answer = pathname === '/3/search/movie' ? { results: [{ id: 949, title: 'The Insider', release_date: '1999-11-05' }] }
    : pathname === '/3/movie/949' ? { id: 949, credits: { crew: [{ job: 'Director', name: 'Michael Mann' }] }, external_ids: { imdb_id: 'tt0140352' } } : null;
  return answer ? Response.json(answer) : new Response('{}', { status: 404 });
}

async function startSite(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-')), store = new Store(dataDir);
  for (const entry of ENTRIES) store.create(entry);
  store.import('goodreads', [{ type: 'book', title: 'Emma', creator: 'Jane Austen', key: '1', date: '2022-01-01', unsure: true }]);
  for (const title of ['Ran', 'Ikiru', 'Kagemusha']) store.create({ type: 'film', title, date: '2022-06-01', rating: 3 });
  store.configure({ defaultYear: 'latest', hiddenYears: [] });
  const app = createApp({ dataDir, password: PASSWORD, autoFetch: false, posterOptions: { token: 'token', fetch: fakeFetch, bookDelay: 0, tmdbDelay: 0 } });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => { app.close(); app.closeAllConnections(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  return `http://127.0.0.1:${app.address().port}`;
}

const titles = page => page.run(() => [...document.querySelectorAll('#list .title')].map(title => title.textContent));
const waitForTitles = (page, expected) => page.waitFor(wanted =>
  JSON.stringify([...document.querySelectorAll('#list .title')].map(title => title.textContent)) === JSON.stringify(wanted), expected);
const waitForDialog = (page, selector, open = true) => page.waitFor((wanted, state) => document.querySelector(wanted).open === state, selector, open);
const editButton = title => `#list button[aria-label="Edit ${title}"]`;

async function openAsVisitor(site, address = '/', size) {
  const page = await chrome.newPage(size);
  await page.open(site + address);
  await page.waitFor(() => document.querySelectorAll('#list .row').length > 0);
  return page;
}

async function openAsOwner(site) {
  const page = await openAsVisitor(site, '/?year=2024');
  await page.click('#open-look');
  await page.click('#to-edit');
  await page.fill('#login-form [name=password]', PASSWORD);
  await page.click('#login-form .solid');
  await page.waitFor(() => location.pathname === '/edit' && document.querySelectorAll('.admin #list .row').length > 0);
  return page;
}

test('a visitor can choose year, type and order, and search', async t => {
  const page = await openAsVisitor(await startSite(t));
  await waitForTitles(page, ['Heat', 'Dune', 'Alien']);
  assert.equal(await page.run(() => document.querySelector('#heading').textContent), '2024');
  assert.equal(await page.run(() => document.querySelector('#summary h2').textContent), '2024 in numbers');

  await page.click('#types [data-key=film]');
  await waitForTitles(page, ['Heat', 'Alien']);
  await page.click('#open-sort');
  await page.click('#sort-menu [data-order="date asc"]');
  await waitForTitles(page, ['Alien', 'Heat']);
  assert.equal(await page.run(() => location.search), '?year=2024&type=film&sort=date&order=asc');

  // There are no films in 2023, so all types are shown instead.
  await page.click('#years [data-key="2023"]');
  await waitForTitles(page, ['Portal']);
  await page.click('#years [data-key=all]');
  await page.fill('#search', 'mann');
  await waitForTitles(page, ['Heat']);
  assert.deepEqual(page.errors, []);
});

test('only the owner is told how many uncertain dates the summary leaves out', async t => {
  const site = await startSite(t), hint = () => document.querySelector('#summary .hint')?.textContent ?? null;
  const visitor = await openAsVisitor(site, '/?year=2022'), owner = await openAsOwner(site);
  await visitor.waitFor(() => !document.querySelector('#summary').hidden);
  assert.equal(await visitor.run(hint), null);
  await owner.open(`${site}/?year=2022`);
  assert.match(await owner.waitFor(hint), /1 from 2022|uncertain/);
});

test('an address opens the same list again, also on a phone', async t => {
  const page = await openAsVisitor(await startSite(t), '/?year=2024&type=film&sort=date&order=asc', { width: 390, height: 800 });
  assert.deepEqual(await titles(page), ['Alien', 'Heat']);
  assert.equal(await page.run(() => document.querySelectorAll('.row.lines').length), 2);
  assert.deepEqual(page.errors, []);
});

test('a visitor keeps their own look after a reload', async t => {
  const page = await openAsVisitor(await startSite(t));
  await page.click('#open-look');
  await page.click('[data-theme-choice=dark]');
  await page.fill('[data-look=showPosters]', false);
  await page.run(() => location.reload());
  await page.waitFor(() => document.documentElement.dataset.theme === 'dark' && document.body.classList.contains('no-covers') && document.querySelectorAll('#list .row').length === 3);
  assert.deepEqual(page.errors, []);
});

test('the owner adds a match from the search, and a hidden entry stays hidden', async t => {
  const site = await startSite(t), owner = await openAsOwner(site);
  await owner.click('#open-new');
  await owner.fill('#finder-form [name=q]', 'The Insider');
  await owner.click('#hits .hit');
  await waitForDialog(owner, '#editor');
  assert.equal(await owner.run(() => document.querySelector('#editor-form').elements.creator.value), 'Michael Mann');
  await owner.fill('#editor-form [name=day]', '2024-04-01');
  await owner.fill('#editor-form [name=visible]', false);
  await owner.click('#editor-form .solid');
  await waitForDialog(owner, '#editor', false);
  await waitForTitles(owner, ['Heat', 'Dune', 'Alien', 'The Insider']);

  assert.deepEqual(await titles(await openAsVisitor(site)), ['Heat', 'Dune', 'Alien']);
  assert.deepEqual(owner.errors, []);
});

test('the owner edits an entry, and is told about one that is already in the list', async t => {
  const site = await startSite(t), owner = await openAsOwner(site);
  await owner.click(editButton('Dune'));
  await waitForDialog(owner, '#editor');
  await owner.fill('#editor-form [name=title]', 'Dune Messiah');
  await owner.fill('#editor-form [name=comment]', 'Better than the first.');
  await owner.click('#editor-form .solid');
  await waitForDialog(owner, '#editor', false);
  await waitForTitles(owner, ['Heat', 'Dune Messiah', 'Alien']);

  await owner.click('#open-new');
  await owner.click('[data-find=film]');
  await owner.fill('#finder-form [name=q]', 'heat');
  await owner.click('#fill-in');
  await owner.waitFor(() => /^Already in the list/.test(document.querySelector('#duplicate').textContent));
  assert.deepEqual(owner.errors, []);
});

test('the owner deletes several entries and takes it back', async t => {
  const owner = await openAsOwner(await startSite(t));
  for (const title of ['Heat', 'Alien']) await owner.click(`#list input[aria-label="Select ${title}"]`);
  await owner.click('#bulk-delete');
  await waitForTitles(owner, ['Dune']);
  await owner.click('#toast button');
  await waitForTitles(owner, ['Heat', 'Dune', 'Alien']);
  await owner.fill('#status', 'undated');
  await waitForTitles(owner, ['Undated']);
  assert.deepEqual(owner.errors, []);
});

test('the owner changes the settings, and visitors see the result', async t => {
  const site = await startSite(t), owner = await openAsOwner(site);
  await owner.click('#open-tools');
  await owner.click('#open-settings');
  await owner.click('#tab-list');
  await owner.fill('#settings-form [name=defaultOrder]', 'date asc');
  await owner.click('#type-order [data-type=book] .up');
  await owner.click('#tab-years');
  await owner.click('#year-boxes [value="2023"]');
  await owner.click('#settings-form .foot .solid');
  await waitForDialog(owner, '#settings', false);

  const visitor = await openAsVisitor(site);
  assert.deepEqual(await titles(visitor), ['Dune', 'Alien', 'Heat']);
  assert.deepEqual(await visitor.run(() => [...document.querySelectorAll('#years button')].map(button => button.dataset.key)), ['2024', '2022', 'all']);
  assert.deepEqual(await visitor.run(() => [...document.querySelectorAll('#types button')].map(button => button.dataset.key)), ['all', 'film', 'book']);
  assert.deepEqual(owner.errors, []);
});

test('the owner imports a file and restores a backup', async t => {
  const owner = await openAsOwner(await startSite(t));
  const chooseFile = (selector, name, text) => owner.run((wanted, fileName, content) => {
    const files = new DataTransfer();
    files.items.add(new File([content], fileName));
    const field = document.querySelector(wanted);
    field.files = files.files;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }, selector, name, text);
  const backup = await owner.run(() => fetch('/api/backup').then(response => response.text()));

  await owner.click('#open-tools');
  await owner.click('#open-import');
  await chooseFile('#files', 'diary.csv', 'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\n2024-05-02,Ran,1985,https://boxd.it/1,3,,,2024-05-01\n');
  await owner.click('#do-import');
  await waitForTitles(owner, ['Heat', 'Dune', 'Alien', 'Ran']);

  await owner.click('#open-tools');
  await owner.click('#open-backup');
  await chooseFile('#restore-file', 'backup.json', backup);
  await owner.click('#do-restore');
  await waitForTitles(owner, ['Heat', 'Dune', 'Alien']);
  assert.deepEqual(owner.errors, []);
});

test('the pages for managing the site open, and logging out leads back to the list', async t => {
  const owner = await openAsOwner(await startSite(t));
  await owner.click('#open-tools');
  await owner.click('#open-refetch');
  await owner.waitFor(() => document.querySelector('#refetch-count').textContent === '3 titles');
  await owner.click('#refetch [data-close]');
  await owner.click(editButton('Heat'));
  await owner.click('#open-posters');
  await waitForDialog(owner, '#posters');
  await owner.click('#posters [data-close]');
  await owner.click('#editor [data-close]');
  await owner.click('#logout');
  await owner.waitFor(() => location.pathname === '/' && document.querySelectorAll('#list .row').length > 0);
  await owner.run(() => location.assign('/edit'));
  await owner.waitFor(() => document.querySelector('#heading').textContent === '403');
  assert.deepEqual(owner.errors, []);
});

test('the heading is there before the list, and the list is only fetched once', async t => {
  const site = await startSite(t);
  for (const address of ['/', '/?year=2022', '/?year=all', '/?year=1950']) {
    const html = await (await fetch(site + address)).text(), page = await openAsVisitor(site, address);
    const [, fromServer] = /<h1 id="heading">([^<]+)<\/h1>/.exec(html);
    assert.equal(await page.run(() => document.querySelector('#heading').textContent), fromServer, address);
    assert.equal(await page.run(() => performance.getEntriesByType('resource').filter(({ name }) => name.includes('/api/items')).length), 1, address);
  }
});
