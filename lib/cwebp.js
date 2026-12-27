import { execFile } from 'node:child_process';

// Covers are at most 90 pixels high on phones, which have up to three pixels for each of them.
const MAX_HEIGHT = 300, MAX_WIDTH = 450;
// Decoding takes about 7 bytes per pixel, so this keeps it near 100 MB. A photo from a phone is about 12 million.
const MAX_PIXELS = 16_000_000;
const TIMEOUT = 10_000;
const MAX_OUTPUT = 2 * 1024 * 1024;

// The EXIF data may say that a photo is to be turned when it is shown. That would be lost.
function isTurned(exif) {
  const littleEndian = exif.toString('latin1', 0, 2) === 'II';
  const read16 = at => littleEndian ? exif.readUInt16LE(at) : exif.readUInt16BE(at);
  const directory = littleEndian ? exif.readUInt32LE(4) : exif.readUInt32BE(4);
  for (let n = 0; n < read16(directory); n++) {
    const field = directory + 2 + n * 12;
    if (read16(field) === 0x0112) return read16(field + 8) > 1;
  }
  return false;
}

function readJpeg(data) {
  let turned = false;
  for (let at = 2; data[at] === 0xff;) {
    const marker = data[at + 1], length = data.readUInt16BE(at + 2);
    const isSize = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isSize) return { width: data.readUInt16BE(at + 7), height: data.readUInt16BE(at + 5), turned };
    if (marker === 0xe1 && data.toString('latin1', at + 4, at + 10) === 'Exif\0\0') turned = isTurned(data.subarray(at + 10, at + 2 + length));
    at += 2 + length;
  }
  return null;
}

// The size of an image from its first bytes, so that a huge one is never decoded. Null if it cannot be read.
export function readSize(data) {
  try {
    if (data[0] === 0xff && data[1] === 0xd8) return readJpeg(data);
    if (data.toString('latin1', 1, 4) === 'PNG') return { width: data.readUInt32BE(16), height: data.readUInt32BE(20), turned: false };
  } catch { /* the file ends too early */ }
  return null;
}

// Never larger than the image already is.
export function fitSize({ width, height }) {
  const scale = Math.min(1, MAX_HEIGHT / height, MAX_WIDTH / width);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// Makes small WebP images with the program cwebp, if it is installed. It runs beside the server, so visitors never wait for it.
export class Cwebp {
  constructor({ program = 'cwebp', timeout = TIMEOUT } = {}) {
    Object.assign(this, { program, timeout });
  }

  run(args, input) {
    return new Promise((resolve, reject) => {
      const child = execFile(this.program, args, { encoding: 'buffer', timeout: this.timeout, killSignal: 'SIGKILL', maxBuffer: MAX_OUTPUT },
        (error, output) => error ? reject(error) : resolve(output));
      child.stdin.on('error', () => { /* the program stopped early, and the callback above tells why */ });
      child.stdin.end(input);
    });
  }

  ready() {
    return this.isReady ??= this.run(['-version']).then(() => true, () => false);
  }

  // Null means that the original is the better choice. An error may be temporary.
  async convert(data) {
    const size = readSize(data);
    if (!size || size.turned || !size.width || !size.height || size.width * size.height > MAX_PIXELS) return null;
    const { width, height } = fitSize(size);
    const resize = width < size.width || height < size.height ? ['-resize', String(width), String(height)] : [];
    // The colour profile is kept, or some covers would change colour.
    const small = await this.run(['-quiet', '-q', '80', '-metadata', 'icc', ...resize, '-o', '-', '--', '-'], data);
    if (!small.length) throw new Error('cwebp gave no image');
    return small.length < data.length ? small : null;
  }
}
