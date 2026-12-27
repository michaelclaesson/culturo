import fs from 'node:fs';

export function readJson(file, fallback) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;
}

// Written beside the old file and then renamed, so that a crash halfway never leaves a broken file.
export function writeJson(file, value, options) {
  const temporary = file + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(value), options);
  fs.renameSync(temporary, file);
}
