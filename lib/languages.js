import fs from 'node:fs';
import path from 'node:path';
import { translator } from '../public/translate.js';

const BUILT_IN = path.join(import.meta.dirname, '../lang');
export const DEFAULT_LANGUAGE = 'en';
// Filnamnet är språkkoden, till exempel sv.json eller pt-BR.json.
export const isCode = v => typeof v === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(v) && valid(v);
function valid(v) { try { return !!Intl.getCanonicalLocales(v).length; } catch { return false; } }

// Språk följer med i lang/ och kan läggas till eller ändras i data/lang/. Filerna läses när sidan visas, så ingen omstart behövs.
export class Languages {
  constructor(dataDir) {
    this.dirs = [BUILT_IN, path.join(dataDir, 'lang')];
    this.warned = new Set();
  }

  read(file) {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not a JSON object');
      return Object.fromEntries(Object.entries(data).filter(([, v]) => typeof v === 'string' && v));
    } catch (e) {
      // En trasig språkfil ska inte stoppa sidan.
      if (e.code !== 'ENOENT' && !this.warned.has(file + e.message)) {
        this.warned.add(file + e.message);
        console.error(`Language file skipped: ${file}: ${e.message}`);
      }
      return {};
    }
  }

  own(code) { return Object.assign({}, ...this.dirs.map(d => this.read(path.join(d, code + '.json')))); }

  list() {
    const codes = new Set(this.dirs.flatMap(d => fs.existsSync(d) ? fs.readdirSync(d) : [])
      .filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).filter(isCode));
    return [...codes].map(code => [code, this.own(code)]).filter(([, m]) => Object.keys(m).length)
      .map(([code, m]) => ({ code, name: m.language ?? code })).sort((a, b) => a.name.localeCompare(b.name));
  }

  has(code) { return isCode(code) && Object.keys(this.own(code)).length > 0; }

  // Saknas språket visas engelska, och saknas en enstaka text visas den på engelska.
  get(wanted) {
    const own = isCode(wanted) ? this.own(wanted) : {}, code = Object.keys(own).length ? wanted : DEFAULT_LANGUAGE;
    const messages = { ...this.own(DEFAULT_LANGUAGE), ...own };
    return { code, messages, t: translator(messages, code) };
  }
}
