import { InputError } from './errors.js';
import { Details } from './details.js';
import { Games, Igdb } from './igdb.js';
import { swedishTitle } from './libris.js';
import { Links } from './links.js';
import { Posters } from './posters.js';
import { Search } from './search.js';
import { Share } from './share.js';
import { Store, clean } from './store.js';
import { chosenMatch, titleKey, workKey } from '../public/works.js';

// The list together with the images, links and details that are looked up for it.
// What takes part in more than one of them is done here. The rest is in the module it belongs to.
export class Catalog {
  // Without posterOptions, nothing is looked up in the background.
  constructor({ dataDir, posterOptions, autoFetch, googleKey, twitch }) {
    const fetchOption = posterOptions?.fetch && { fetch: posterOptions.fetch };
    this.store = new Store(dataDir);
    this.autoFetch = autoFetch;
    this.looksUp = !!posterOptions;

    const common = { auto: autoFetch, getItems: () => this.store.all() };
    this.igdb = new Igdb({ ...twitch, ...fetchOption });
    this.games = new Games(dataDir, { ...common, igdb: this.igdb });
    this.posters = new Posters(dataDir, { ...posterOptions, ...common, games: this.games });
    this.links = new Links(dataDir, { ...common, posters: this.posters });
    this.details = new Details(dataDir, { ...common, posters: this.posters, links: this.links });
    this.search = new Search({ posters: this.posters, igdb: this.igdb, googleKey, fetch: posterOptions?.fetch });
    this.share = new Share(dataDir, {
      getItems: () => this.store.public(),
      getSettings: () => this.store.settings,
      posterOf: entry => this.posters.fileFor(this.store.view(entry.id)),
    });
    if (this.looksUp) for (const source of [this.posters, this.links, this.games, this.details]) source.start();
  }

  // --- Reading ---
  extrasFor(entry) {
    return { poster: this.posters.shownFileFor(entry), links: this.links.for(entry), ...this.games.for(entry), ...this.details.for(entry) };
  }

  withExtras(entry) {
    return { ...entry, ...this.extrasFor(entry) };
  }

  allEntries() {
    return this.store.all().map(entry => this.withExtras(entry));
  }

  // The chosen match never leaves the server, but is needed to find the image and links for visitors.
  publicEntries() {
    return this.store.public().map(entry => ({ ...entry, ...this.extrasFor(this.store.view(entry.id)) }));
  }

  has(id) {
    return typeof id === 'string' && Object.hasOwn(this.store.items, id);
  }

  entryWithId(id) {
    if (!this.has(id)) throw new InputError('error.gone');
    return this.store.view(id);
  }

  entriesWithIds(ids, { max }) {
    if (!Array.isArray(ids) || !ids.length || ids.length > max) throw new InputError('error.noItems');
    return ids.filter(id => this.has(id)).map(id => this.store.view(id));
  }

  lookupStatus() {
    const { pending, error } = this.posters.status();
    return { pending: Math.max(pending, this.games.pending()), links: this.links.pending(), details: this.details.pending(), error };
  }

  // --- Changing ---
  // The entries with these ids are looked up even when automatic fetching is off, since the user has asked for them.
  lookUpMissing(ids) {
    if (this.looksUp) for (const source of [this.posters, this.links, this.games, this.details]) source.sync(ids);
  }

  add(input) {
    const added = this.store.create(input);
    if (this.links.knows(added)) this.posters.inherit(added);
    this.posters.suggest(added, input.poster);
    this.lookUpMissing([added.id]);
    return this.withExtras(added);
  }

  update(ids, change) {
    const updated = this.store.update(ids, change);
    this.lookUpMissing();
    return updated.map(entry => this.withExtras(entry));
  }

  import(source, entries, { full, dry }) {
    const idsBefore = new Set(Object.keys(this.store.items));
    const count = this.store.import(source, entries, { full, dry });
    if (!dry) {
      this.reuseChosenWorks(idsBefore);
      this.lookUpMissing();
    }
    return count;
  }

  // A rewatch imported later gets the work already chosen for the entry with the same title and year.
  reuseChosenWorks(idsBefore) {
    const entries = this.store.all();
    const isChosenByUser = entry => this.store.items[entry.id].edit.ref && chosenMatch(entry);
    const chosenRefs = Map.groupBy(entries.filter(isChosenByUser), titleKey);
    const idsByRef = new Map();
    for (const entry of entries) {
      if (idsBefore.has(entry.id) || entry.ref) continue;
      const refs = new Set(chosenRefs.get(titleKey(entry))?.map(chosen => chosen.ref));
      // Two different choices for the same title give no answer.
      if (refs.size !== 1) continue;
      const [ref] = refs;
      idsByRef.set(ref, [...idsByRef.get(ref) ?? [], entry.id]);
    }
    for (const [ref, ids] of idsByRef) this.store.update(ids, { set: { ref } });
  }

  async chooseImage(id, image, work) {
    const entry = this.entryWithId(id);
    if (work == null) await this.posters.choose(entry, image);
    else await this.chooseWork(entry, image, work);
  }

  // Ties the entry to the work the image belongs to, so that details and links follow along.
  // Rewatches and replays shared the image with the entry, so they are tied too.
  async chooseWork(entry, image, work) {
    const linked = { ...entry, ...clean({ ref: work }) };
    if (!chosenMatch(linked)) throw new InputError('error.image');
    await this.posters.choose(linked, image);
    // The entry may have been removed while the image was fetched.
    if (!this.has(entry.id)) throw new InputError('error.gone');
    const isSameWork = other => workKey(other) === workKey(entry) && titleKey(other) === titleKey(entry);
    const ids = this.store.all().filter(other => other.id === entry.id || isSameWork(other)).map(other => other.id);
    this.store.update(ids, { set: { ref: work } });
    // If the details cannot be fetched now, it is done in the background.
    try {
      if (entry.type === 'game') await this.games.get(linked, { fresh: true });
      else await this.links.fetch([linked]);
    } catch (error) { console.error(error.message); }
    this.lookUpMissing(ids);
  }

  async addSwedishTitles(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 5) throw new InputError('error.fiveBooks');
    const lacksTitle = id => this.has(id) && this.store.view(id).type === 'book' && !this.store.view(id).titleSv;
    const found = await Promise.all(ids.filter(lacksTitle).map(async id => ({ id, titleSv: await swedishTitle(this.store.view(id)) })));
    // A custom title may have been entered while the search was running.
    return found.filter(({ id, titleSv }) => titleSv && lacksTitle(id))
      .flatMap(({ id, titleSv }) => this.store.update([id], { set: { titleSv } }))
      .map(entry => this.withExtras(entry));
  }

  // Fetches the details again, even those that are already there. Returns how many were found.
  async refetchDetails(entries) {
    const games = await Promise.all(entries.filter(entry => entry.type === 'game').map(entry => this.games.get(entry, { fresh: true })));
    const found = games.filter(game => game.id).length + await this.details.fetch(entries);
    // Images already there are kept. Missing ones are fetched in the background.
    if (!this.autoFetch) this.lookUpMissing(entries.map(entry => entry.id));
    return found;
  }

  // --- Backup ---
  backup({ images }) {
    return { ...this.store.backup(), posters: this.posters.backup({ images }) };
  }

  restore(copy, { dry }) {
    this.posters.check(copy?.posters);
    const count = this.store.restore(copy, { dry });
    if (!dry) {
      this.posters.restore(copy.posters);
      this.lookUpMissing();
    }
    return count;
  }
}
