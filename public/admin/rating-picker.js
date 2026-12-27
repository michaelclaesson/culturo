import { el } from '../dom.js';
import { formatNumber } from '../format.js';
import { t } from '../i18n.js';
import { starsShape } from '../list.js';

const STEP = .25, LOWEST = .25, HIGHEST = 5;

// Ratings in steps of a quarter. Hover to see the rating, click to choose. onChoose gets the new and the previous value.
export function ratingPicker(label, rating, onChoose) {
  let saved = rating ?? null, shown = saved, isPressed = false;
  const { stars, setRating } = starsShape(saved);
  const number = el('span', { class: 'number', 'aria-hidden': 'true' });

  function show(value) {
    shown = value;
    setRating(value);
    number.textContent = value == null ? '–' : formatNumber(value);
    slider.setAttribute('aria-valuenow', String(value ?? 0));
    slider.setAttribute('aria-valuetext', value == null ? t('rating.none') : t('rating.of', { rating: formatNumber(value) }));
    clearButton.classList.toggle('gone', saved == null);
  }
  function chooseRating(value) {
    const before = saved;
    saved = value;
    show(value);
    if (value !== before) onChoose(value, before);
  }
  function ratingAt(event) {
    const box = slider.getBoundingClientRect(), steps = HIGHEST / STEP;
    const step = Math.ceil((event.clientX - box.left) / box.width * steps);
    return Math.min(steps, Math.max(1, step)) * STEP;
  }
  // The keys try a rating. It is saved with Enter or when moving on, not for each step.
  function tryWithKeys(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const { key } = event, change = { ArrowRight: STEP, ArrowUp: STEP, ArrowLeft: -STEP, ArrowDown: -STEP }[key];
    if (change) show(Math.min(HIGHEST, Math.max(LOWEST, (shown ?? 0) + change)));
    else if (/^[1-5]$/.test(key)) show(Number(key));
    else if (key === 'Home') show(LOWEST);
    else if (key === 'End') show(HIGHEST);
    else if (key === 'Delete' || key === 'Backspace') show(null);
    else if (key === 'Enter') chooseRating(shown);
    else if (key === 'Escape' && shown !== saved) show(saved);
    else return;
    event.preventDefault();
  }

  const slider = el('span', {
    class: 'stars', role: 'slider', tabindex: '0', 'aria-label': label, 'aria-valuemin': '0', 'aria-valuemax': '5',
    onpointerdown: event => {
      if (event.button) return;
      isPressed = true;
      slider.setPointerCapture(event.pointerId);
      show(ratingAt(event));
    },
    onpointermove: event => { if (isPressed || event.pointerType === 'mouse') show(ratingAt(event)); },
    onpointerup: event => {
      if (!isPressed) return;
      isPressed = false;
      chooseRating(ratingAt(event));
    },
    onpointercancel: () => { isPressed = false; show(saved); },
    onpointerleave: () => { if (!isPressed) show(saved); },
    onkeydown: tryWithKeys,
    onblur: () => { if (!isPressed) chooseRating(shown); },
  }, ...stars);
  const clearButton = el('button', { type: 'button', class: 'clear', 'aria-label': t('rating.clearFor', { label }), title: t('rating.clear'), onclick: () => {
    slider.focus({ preventScroll: true });
    chooseRating(null);
  } }, '×');
  show(saved);
  return el('span', { class: 'picker' }, slider, number, clearButton);
}
