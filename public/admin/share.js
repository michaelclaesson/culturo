// Draws the images shown when a link is shared. Runs on /edit, since the server has no way to draw. See lib/share.js.
import { api } from '../api.js';
import { siteLanguage } from '../i18n.js';
import { TYPE_ICONS } from '../icons.js';
import { siteName } from '../state.js';

const WIDTH = 1200, HEIGHT = 630, EDGE = 44, INNER = WIDTH - 2 * EDGE;
const POSTER = { width: 172, height: 258, gap: 16, top: 338 };
const FONT = 'Familjen, system-ui, sans-serif';

const load = src => new Promise(done => {
  const img = new Image();
  img.onload = () => done(img);
  img.onerror = () => done(null);
  img.src = src;
});

// The theme's colours in light mode, whatever mode this browser uses.
function colours() {
  const probe = document.createElement('span'), out = {};
  probe.style.colorScheme = 'light';
  document.body.append(probe);
  for (const k of ['shell', 'ink', 'logo-accent', 'film', 'series', 'book', 'game']) {
    probe.style.color = `var(--${k})`;
    out[k] = getComputedStyle(probe).color;
  }
  probe.remove();
  return out;
}

// The largest size, up to max, that fits in the width.
function fit(c, text, weight, max, width) {
  c.font = `${weight} ${max}px ${FONT}`;
  const wide = c.measureText(text).width;
  if (wide > width) c.font = `${weight} ${Math.floor(max * width / wide)}px ${FONT}`;
}

function drawIcon(c, d, x, y, size, box, colour, { fill = false, line = 2 } = {}) {
  c.save();
  c.translate(x, y);
  c.scale(size / box, size / box);
  c.lineWidth = line;
  c.lineCap = c.lineJoin = 'round';
  c.fillStyle = c.strokeStyle = colour;
  if (fill) c.fill(new Path2D(d)); else c.stroke(new Path2D(d));
  c.restore();
}

async function drawShare(plan) {
  const name = siteName;
  const canvas = document.createElement('canvas'), c = canvas.getContext('2d'), colour = colours(), site = plan.year === 'all';
  Object.assign(canvas, { width: WIDTH, height: HEIGHT });
  await Promise.all([500, 700].map(w => document.fonts.load(`${w} 40px Familjen`, `${name}${plan.tagline ?? ''}0`)));
  const [logo, ...posters] = await Promise.all([plan.logo && load(`/brand/${plan.logo}`), ...plan.posters.map(f => load(`/posters/${f}`))]);
  // An image that did not load would be missing for good. Leave it for the next visit.
  if ((plan.logo && !logo) || posters.includes(null)) return null;

  c.fillStyle = colour.shell;
  c.fillRect(0, 0, WIDTH, HEIGHT);
  c.textBaseline = 'alphabetic';

  // The logo, and next to it the name, or the tagline when the name is the heading.
  let x = EDGE;
  if (logo) {
    const height = Math.min(60, 460 * logo.naturalHeight / logo.naturalWidth), width = height * logo.naturalWidth / logo.naturalHeight;
    c.drawImage(logo, x, EDGE + (60 - height) / 2, width, height);
    x += width + 18;
  } else {
    for (const p of document.querySelectorAll('.names a svg path')) {
      const play = p.classList.contains('play');
      drawIcon(c, p.getAttribute('d'), x, EDGE, 60, 32, play ? colour['logo-accent'] : colour.ink, { fill: play, line: 2.5 });
    }
    x += 60 + 18;
  }
  const beside = site ? plan.tagline : plan.showName ? name : null;
  c.fillStyle = colour.ink;
  if (beside) {
    fit(c, beside, site ? 500 : 700, 42, WIDTH - EDGE - x);
    c.fillText(beside, x, EDGE + 44);
  }

  // The number of each type, to the right on the same line as the year.
  const counts = Object.entries(plan.counts).map(([type, n]) => ({ type, text: new Intl.NumberFormat(siteLanguage).format(n) }));
  c.font = `700 46px ${FONT}`;
  const wide = k => 46 + 12 + c.measureText(k.text).width, total = counts.reduce((sum, k) => sum + wide(k) + 34, -34);
  const line = 300;
  if (!site) {
    let at = WIDTH - EDGE - total;
    for (const k of counts) {
      drawIcon(c, TYPE_ICONS[k.type], at, line - 41, 46, 24, colour[k.type]);
      c.fillStyle = colour.ink;
      c.fillText(k.text, at + 58, line);
      at += wide(k) + 34;
    }
  }
  const heading = site ? name : plan.year;
  c.letterSpacing = '-0.05em';
  c.fillStyle = colour.ink;
  fit(c, heading, 700, site ? 200 : 250, site ? INNER : Math.max(300, INNER - total - 60));
  c.fillText(heading, EDGE - 8, line);

  // Covers have slightly different shapes, so they are cropped in the middle.
  for (const [n, img] of posters.entries()) {
    const left = EDGE + n * (POSTER.width + POSTER.gap), scale = Math.max(POSTER.width / img.naturalWidth, POSTER.height / img.naturalHeight);
    const width = POSTER.width / scale, height = POSTER.height / scale;
    c.save();
    c.beginPath();
    c.roundRect(left, POSTER.top, POSTER.width, POSTER.height, 12);
    c.clip();
    c.imageSmoothingQuality = 'high';
    c.drawImage(img, (img.naturalWidth - width) / 2, (img.naturalHeight - height) / 2, width, height, left, POSTER.top, POSTER.width, POSTER.height);
    c.restore();
  }
  return canvas.toDataURL('image/jpeg', .9).split(',')[1];
}

let waitTimer, isDrawing = false;
// Made again after changes, once everything has been still for a moment, since one change is often followed by more.
export function prepareShareImages() {
  clearTimeout(waitTimer);
  waitTimer = setTimeout(async () => {
    if (isDrawing) return prepareShareImages();
    isDrawing = true;
    try {
      const { images: plans } = await api('GET', '/api/share');
      for (const plan of plans) {
        const image = await drawShare(plan);
        if (image) await api('PUT', '/api/share', { key: plan.key, image });
      }
    } catch (error) {
      console.error(error); // Tried again after the next change or visit.
    } finally { isDrawing = false; }
  }, 3000);
}
