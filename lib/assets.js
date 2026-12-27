import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// The files in public. Only files that actually exist there can be fetched.
export class Assets {
  constructor(root) {
    this.root = root;
    this.files = new Map();
    this.scan();
  }

  scan() {
    for (const entry of fs.readdirSync(this.root, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = path.join(entry.parentPath, entry.name);
      this.files.set('/' + path.relative(this.root, file).split(path.sep).join('/'), file);
    }
  }

  // The path to the file, or undefined.
  find(name) {
    if (!this.files.has(name)) this.scan(); // The file may have been added since the server started.
    return this.files.get(name);
  }

  // CSS and JavaScript get a URL that changes with the content. A proxy such as Cloudflare could otherwise
  // let the browser keep an old version for hours. Imports between the files resolve to the same folder.
  version() {
    const hash = createHash('sha256');
    const versioned = [...this.files].filter(([name]) => /\.(js|css)$/.test(name)).sort(([a], [b]) => a < b ? -1 : 1);
    for (const [name, file] of versioned) hash.update(name).update(fs.readFileSync(file));
    return hash.digest('hex').slice(0, 12);
  }
}
