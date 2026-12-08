'use strict';

// Helpers shared by the Tauri windows that build their DOM (recap, farm list).
// Needs ui/i18n/i18n.js loaded first.

/**
 * Builds an element: h('span', { class: 'x', text: 'y' }, child…).
 * `style` is a string or an object (custom properties go through setProperty);
 * `on*` attributes become listeners; false/null/undefined are skipped.
 */
function h(tag, attrs = {}, ...children) {
  const svg = tag === 'svg' || tag === 'circle';
  const node = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'text') node.textContent = value;
    else if (key === 'style' && typeof value === 'object') {
      for (const [prop, v] of Object.entries(value)) {
        if (prop.startsWith('--')) node.style.setProperty(prop, v);
        else node.style[prop] = v;
      }
    } else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

const fmt = (n) => I18N.number(Math.round(n));

/**
 * A ui/ path as an image URL. Under `tauri dev` the pages come from ui/ on
 * disk, without the downloaded pack: its icons come from `pack://` then.
 */
function assetUrl(path) {
  const dev = ['127.0.0.1', 'localhost'].includes(location.hostname);
  if (!dev || !path.startsWith('assets/pack/')) return `../${path}`;
  return `${navigator.userAgent.includes('Windows') ? 'http://pack.localhost' : 'pack://localhost'}/${path}`;
}
