import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { Cwebp, fitSize, readSize } from '../lib/cwebp.js';

const isInstalled = await new Cwebp().ready();
const needsProgram = { skip: !isInstalled && 'cwebp is not installed' };

function png(width, height) {
  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]), length = Buffer.alloc(4), sum = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  // Noise, which PNG cannot make small. Each row starts with a zero for no filter.
  const rowLength = width * 3 + 1, pixels = Buffer.alloc(rowLength * height);
  let noise = 1;
  for (let at = 0; at < pixels.length; at++) if (at % rowLength) pixels[at] = (noise = noise * 48271 % 2147483647) % 256;
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(pixels, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}

function jpegHeader(width, height, orientation) {
  const size = Buffer.from([0xff, 0xc2, 0, 11, 8, 0, 0, 0, 0, 1, 0, 0, 0]);
  size.writeUInt16BE(height, 5);
  size.writeUInt16BE(width, 7);
  const exif = Buffer.from([0xff, 0xe1, 0, 34, ...Buffer.from('Exif\0\0MM'), 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation ?? 1, 0, 0, 0, 0, 0, 0]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...(orientation ? [exif] : []), size, Buffer.alloc(100)]);
}

// The size of a WebP image, from any of its three kinds.
function webpSize(data) {
  const kind = data.toString('latin1', 12, 16);
  if (kind === 'VP8 ') return [data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff];
  if (kind === 'VP8X') return [data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1];
  throw new Error(`Unexpected kind ${kind}`);
}

// Stands in for cwebp, to try what happens when it misbehaves.
function program(t, script) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'culturo-cwebp-')), 'cwebp');
  t.after(() => fs.rmSync(path.dirname(file), { recursive: true }));
  fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return file;
}

test('the size is read from the start of the file', () => {
  assert.deepEqual(readSize(png(40, 60)), { width: 40, height: 60, turned: false });
  assert.deepEqual(readSize(jpegHeader(185, 278)), { width: 185, height: 278, turned: false });
  assert.equal(readSize(jpegHeader(185, 278, 1)).turned, false);
  assert.equal(readSize(jpegHeader(185, 278, 6)).turned, true);
  for (const broken of [Buffer.alloc(0), Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('not an image'), jpegHeader(1, 1).subarray(0, 8)]) assert.equal(readSize(broken), null);
});

test('images are made to fit, but never enlarged', () => {
  assert.deepEqual(fitSize({ width: 342, height: 513 }), { width: 200, height: 300 });
  assert.deepEqual(fitSize({ width: 185, height: 278 }), { width: 185, height: 278 });
  assert.deepEqual(fitSize({ width: 60, height: 40 }), { width: 60, height: 40 });
  assert.deepEqual(fitSize({ width: 4500, height: 300 }), { width: 450, height: 30 });
  assert.deepEqual(fitSize({ width: 1, height: 9000 }), { width: 1, height: 300 });
});

test('the proportions are kept', () => {
  for (const [width, height] of [[342, 513], [500, 750], [528, 704], [240, 392], [600, 600], [900, 500]]) {
    const fitted = fitSize({ width, height });
    assert.ok(Math.abs(fitted.width - fitted.height * width / height) <= 1, `${width} × ${height}`);
  }
});

test('huge, turned and unknown images are never given to the program', async t => {
  const converter = new Cwebp({ program: program(t, 'exit 1') });
  for (const data of [jpegHeader(12000, 12000), jpegHeader(185, 278, 6), jpegHeader(0, 0), Buffer.from('RIFF....WEBP')]) assert.equal(await converter.convert(data), null);
  await assert.rejects(converter.convert(jpegHeader(185, 278)));
});

test('a program that is missing, fails or hangs', async t => {
  assert.equal(await new Cwebp({ program: 'no-such-program' }).ready(), false);
  await assert.rejects(new Cwebp({ program: 'no-such-program' }).convert(jpegHeader(185, 278)));
  await assert.rejects(new Cwebp({ program: program(t, 'exit 0') }).convert(jpegHeader(185, 278)), /no image/);
  const started = Date.now();
  await assert.rejects(new Cwebp({ program: program(t, 'exec sleep 30'), timeout: 200 }).convert(jpegHeader(185, 278)), { killed: true });
  assert.ok(Date.now() - started < 5000);
});

test('an image that does not get smaller is kept as it is', async t => {
  const converter = new Cwebp({ program: program(t, 'cat; echo more') });
  assert.equal(await converter.convert(jpegHeader(185, 278)), null);
});

test('cwebp makes a small image', needsProgram, async () => {
  const large = await new Cwebp().convert(png(342, 513)), small = await new Cwebp().convert(png(90, 120));
  assert.deepEqual(webpSize(large), [200, 300]);
  assert.deepEqual(webpSize(small), [90, 120]);
  await assert.rejects(new Cwebp().convert(jpegHeader(185, 278)), 'a broken image');
});
