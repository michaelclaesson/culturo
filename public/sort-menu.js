// The menu for the order of the list on the public page. /edit has an ordinary select instead.
import { $ } from './dom.js';
import { state } from './state.js';

const SPACE = 6, SCREEN_EDGE = 8;

export const sortValue = () => `${state.sort} ${state.asc ? 'asc' : 'desc'}`;

const menu = $('#sort-menu'), openButton = $('#open-sort');
const choices = [...menu.querySelectorAll('button')];

export function markChosenOrder() {
  for (const choice of choices) choice.setAttribute('aria-checked', String(choice.dataset.order === sortValue()));
}

// The menu follows its button, since the filter stays at the top of wide screens while the page scrolls.
function place() {
  const button = openButton.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = menu, { clientWidth, clientHeight } = document.documentElement;
  const below = button.bottom + SPACE, above = button.top - SPACE - height;
  const fitsBelow = below + height <= clientHeight - SCREEN_EDGE, fitsAbove = above >= SCREEN_EDGE;
  const top = fitsBelow ? below : fitsAbove ? above : Math.max(SCREEN_EDGE, clientHeight - SCREEN_EDGE - height);
  // In a low window it goes beside the button, so that a second press closes it instead of choosing what lies on top.
  const goesBeside = !fitsBelow && !fitsAbove && button.left - SPACE - width >= SCREEN_EDGE;
  const right = goesBeside ? button.left - SPACE : Math.min(button.right, clientWidth - SCREEN_EDGE);
  menu.style.top = `${top}px`;
  menu.style.left = `${Math.max(SCREEN_EDGE, right - width)}px`;
}

function close() {
  menu.hidePopover();
  // Safari does not focus a button that is clicked, so the browser would not know where to return.
  openButton.focus({ preventScroll: true });
}

function moveWithKeys(event) {
  // Tab then continues from the button.
  if (event.key === 'Tab') return close();
  if (event.key === 'Escape') { event.preventDefault(); return close(); }
  const current = choices.indexOf(document.activeElement), last = choices.length - 1;
  const next = { ArrowDown: current === last ? 0 : current + 1, ArrowUp: current <= 0 ? last : current - 1, Home: 0, End: last }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  choices[next].focus();
}

export function startSortMenu(chooseOrder) {
  menu.addEventListener('beforetoggle', event => {
    openButton.setAttribute('aria-expanded', String(event.newState === 'open'));
    menu.classList.remove('placed');
  });
  menu.addEventListener('toggle', event => {
    const isOpen = event.newState === 'open', changeListener = isOpen ? addEventListener : removeEventListener;
    changeListener('scroll', place, { passive: true });
    changeListener('resize', place);
    if (!isOpen) return;
    // The size is only known once it is open.
    place();
    menu.classList.add('placed');
    choices.find(choice => choice.dataset.order === sortValue()).focus({ preventScroll: true });
  });
  menu.onkeydown = moveWithKeys;
  for (const choice of choices) choice.onclick = () => {
    close();
    if (choice.dataset.order !== sortValue()) chooseOrder(choice.dataset.order);
  };
}
