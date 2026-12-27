import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const isVersioned = name => /\.(js|css)$/.test(name);

// The files in public. Only files that actually exist there can be fetched.
export class Assets {
  constructor(root) {
    this.root = root;
    this.files = new Map();
    this.contents = new Map();
    this.currentVersion = null;
    this.scan();
  }

  scan() {
    for (const entry of fs.readdirSync(this.root, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = path.join(entry.parentPath, entry.name);
      const name = '/' + path.relative(this.root, file).split(path.sep).join('/');
      if (!this.files.has(name)) this.currentVersion = null;
      this.files.set(name, file);
    }
  }

  // The content of the file, or null if there is none with that name. Kept in memory until the file is changed,
  // so that a change is seen at once without a restart.
  read(name) {
    if (!this.files.has(name)) this.scan(); // The file may have been added since the server started.
    const file = this.files.get(name);
    if (!file) return null;
    const { mtimeMs, size } = fs.statSync(file), known = this.contents.get(name);
    if (known?.mtimeMs === mtimeMs && known.size === size) return known.content;
    const content = fs.readFileSync(file);
    this.contents.set(name, { mtimeMs, size, content });
    if (isVersioned(name)) this.currentVersion = null;
    return content;
  }

  // CSS and JavaScript get a URL that changes with the content. A proxy such as Cloudflare could otherwise
  // let the browser keep an old version for hours. Imports between the files resolve to the same folder.
  version() {
    const names = [...this.files.keys()].filter(isVersioned).sort();
    const contents = names.map(name => this.read(name));
    if (!this.currentVersion) {
      const hash = createHash('sha256');
      for (const [index, name] of names.entries()) hash.update(name).update(contents[index]);
      this.currentVersion = hash.digest('hex').slice(0, 12);
    }
    return this.currentVersion;
  }

  // Asked for every file, right after it has been read, so the other files are only looked at if something has changed.
  isCurrent(version) {
    return version === (this.currentVersion ?? this.version());
  }
}
