import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { InputError } from './errors.js';
import { PALETTES } from './brand.js';
import { TYPES } from '../public/works.js';

export const SIZE = { width: 1200, height: 630 };
const POSTERS = 6;
const MAX_IMAGE = 2 * 1024 * 1024;
const DESIGN = 1; // Raise this when public/admin/share.js draws differently, so that all images are made again.

// The images shown when a link is shared. Without dependencies the server cannot draw them, so the browser does it on /edit.
// Each image is named after everything it shows. After a change the old one no longer matches, so something just hidden is never shown.
export class Share {
  // getItems gives what visitors can see, and posterOf the image file for one of those entries.
  constructor(dataDir, { getItems, getSettings, posterOf }) {
    Object.assign(this, { getItems, getSettings, posterOf });
    this.dir = path.join(dataDir, 'share');
  }

  plan(year, items) {
    const { siteName, tagline, palette, logo, showName } = this.getSettings();
    const counts = Object.fromEntries(TYPES.map(k => [k, items.filter(i => i.type === k).length]).filter(([, n]) => n));
    const content = { year, counts, posters: this.pick(items), siteName, palette, logo: logo?.file ?? null, showName, ...(year === 'all' && { tagline }) };
    const key = createHash('sha256').update(JSON.stringify([DESIGN, PALETTES[palette]?.light, content])).digest('hex').slice(0, 24);
    return { ...content, key, ready: fs.existsSync(this.file(key)) };
  }

  // The top rated, but at least one of each type.
  pick(items) {
    const best = [...items].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const all = [], files = new Set(), types = new Set();
    for (const i of best) {
      const file = this.posterOf(i);
      if (!file || files.has(file)) continue;
      files.add(file);
      all.push({ file, first: !types.has(i.type) });
      types.add(i.type);
    }
    const chosen = new Set([...all.filter(p => p.first), ...all.filter(p => !p.first)].slice(0, POSTERS));
    return all.filter(p => chosen.has(p)).map(p => p.file);
  }

  // The year in a shared link. The whole list is used when the year is missing, hidden or empty.
  get(year) {
    const items = this.getItems(), own = /^\d{4}$/.test(year ?? '') ? items.filter(i => i.date.startsWith(year)) : [];
    return own.length ? this.plan(year, own) : this.plan('all', items);
  }

  all() {
    const items = this.getItems(), years = Map.groupBy(items, i => i.date.slice(0, 4));
    return [this.plan('all', items), ...[...years].sort(([a], [b]) => a < b ? 1 : -1).map(([year, own]) => this.plan(year, own))];
  }

  file(key) { return path.join(this.dir, key + '.jpg'); }

  image(key) {
    return fs.existsSync(this.file(key)) && this.all().some(p => p.key === key) ? fs.readFileSync(this.file(key)) : null;
  }

  // Returns false if the list was changed while the image was drawn.
  save(key, image) {
    const data = typeof image === 'string' ? Buffer.from(image, 'base64') : null;
    if (!data || data.length < 500 || data.length > MAX_IMAGE || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) throw new InputError('error.image');
    const keys = new Set(this.all().map(p => p.key));
    if (!keys.has(key)) return false;
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.file(key) + '.tmp', data);
    fs.renameSync(this.file(key) + '.tmp', this.file(key));
    for (const f of fs.readdirSync(this.dir)) if (f.endsWith('.jpg') && !keys.has(f.slice(0, -4))) fs.rmSync(path.join(this.dir, f), { force: true });
    return true;
  }
}
