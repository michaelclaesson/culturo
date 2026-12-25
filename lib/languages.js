import fs from 'node:fs';
import path from 'node:path';
import { translator } from '../public/translate.js';

const BUILT_IN = path.join(import.meta.dirname, '../lang');
export const DEFAULT_LANGUAGE = 'en';
// The file name is the language code, such as sv.json or pt-BR.json.
export const isCode = v => typeof v === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(v) && valid(v);
function valid(v) { try { return !!Intl.getCanonicalLocales(v).length; } catch { return false; } }

// Languages are included in lang/ and can be added or changed in data/lang/. The files are read when the page is shown, so no restart is needed.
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
      // A broken language file must not stop the site.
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

  // If the language is missing, English is shown, and a single missing text is shown in English.
  get(wanted) {
    const own = isCode(wanted) ? this.own(wanted) : {}, code = Object.keys(own).length ? wanted : DEFAULT_LANGUAGE;
    const messages = { ...this.own(DEFAULT_LANGUAGE), ...own };
    return { code, messages, t: translator(messages, code) };
  }
}
