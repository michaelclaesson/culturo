// Finds and makes elements. Everything on the page is made here, never from HTML in a text, so that a title can never become code.
export const $ = selector => document.querySelector(selector);

// Properties that start with "on" are listeners. Properties and children that are null or false are left out.
export function el(tag, properties = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(properties)) {
    if (value == null || value === false) continue;
    if (name === 'class') element.className = value;
    else if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (name in element && !name.includes('-')) element[name] = value;
    else element.setAttribute(name, value);
  }
  element.append(...children.filter(child => child != null && child !== false));
  return element;
}

export function svg(viewBox, pathData, className) {
  const image = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(image.namespaceURI, 'path');
  image.setAttribute('viewBox', viewBox);
  image.setAttribute('aria-hidden', 'true');
  if (className) image.setAttribute('class', className);
  path.setAttribute('d', pathData);
  image.append(path);
  return image;
}

// The menus open below their buttons, which move with the width of the screen.
export function openBelow(menu, button, alignLeft = () => true) {
  menu.addEventListener('beforetoggle', event => {
    button.setAttribute('aria-expanded', String(event.newState === 'open'));
    const { bottom, left } = button.getBoundingClientRect();
    menu.style.top = `${bottom + scrollY + 6}px`;
    menu.style.right = alignLeft() ? 'auto' : '';
    menu.style.left = alignLeft() ? `${left + scrollX}px` : '';
  });
}
