'use strict';

const api = window.settingsAPI;

const CLASS_SLUGS = [
  'feca', 'osamodas', 'enutrof', 'sram', 'xelor', 'ecaflip', 'eniripsa', 'iop', 'cra', 'sadida',
  'sacrieur', 'pandawa', 'roublard', 'zobal', 'ouginak', 'steamer', 'eliotrope', 'huppermage', 'bellaphone',
];

/** [slug, name] of every class, in the app's language and its alphabetical order. */
const classes = () => CLASS_SLUGS
  .map((slug) => [slug, t(`class.${slug}`)])
  .sort((a, b) => a[1].localeCompare(b[1], I18N.locale));

/** A class's name in the app's language (undefined for an unknown one). */
const classLabel = (slug) => (CLASS_SLUGS.includes(slug) ? t(`class.${slug}`) : undefined);

const PALETTE = ['#4a90e2', '#43d1c1', '#22c55e', '#facc15', '#f2994a', '#e53935', '#d946ef', '#9b8cff'];

const LAYOUTS = [
  // Horizontal layouts put the class icon next to the newest cast, where the
  // list grows (it reads better); still overridable with the "Position" toggle.
  { id: 'h-fwd', orientation: 'horizontal', direction: 'left-to-right', label: 'layout.horizontal', sub: 'layout.lr', flex: 'row', iconSide: 'right' },
  { id: 'h-rev', orientation: 'horizontal', direction: 'right-to-left', label: 'layout.horizontal', sub: 'layout.rl', flex: 'row-reverse', iconSide: 'left' },
  { id: 'v-fwd', orientation: 'vertical', direction: 'top-to-bottom', label: 'layout.vertical', sub: 'layout.tb', flex: 'column-reverse' },
  { id: 'v-rev', orientation: 'vertical', direction: 'bottom-to-top', label: 'layout.vertical', sub: 'layout.bt', flex: 'column' },
];

// Mirrors ui/overlay/style.css + client.js: .cast-entry padding (4px * 2)
// + border (2px * 2) around the icon, the gap between entries, the wrapper's
// offset from the page edge, and the class icon (icon size + 12px) with its gap.
const ENTRY_CHROME_PX = 4 * 2 + 2 * 2;
const ENTRY_GAP_PX = 6;
const EDGE_OFFSET_PX = 16;
const CLASS_ICON_GAP_PX = 8;
const CLASS_ICON_EXTRA_PX = 12;

// The page lives in ui/settings/, the icons in ui/assets/.
const ASSET_PREFIX = '../';

const $ = (id) => document.getElementById(id);

// The labels naming the system's own parts (Windows, the Finder…).
const PLATFORM = /Windows/.test(navigator.userAgent) ? 'windows' : /Mac/.test(navigator.userAgent) ? 'macos' : 'linux';
function applyPlatformLabels() {
  const boot = t(`platform.${PLATFORM}.boot`);
  $('lbl-boot').textContent = `${boot} (${t(`platform.${PLATFORM}.bootWhere`)})`;
  $('obs-url-help').textContent = t('obs.url.help', { boot });
  $('show-obs-loader-label').textContent = t(`platform.${PLATFORM}.reveal`);
}

const state = {
  heroes: [],
  tracked: new Set(),
  layout: {},
  maxVisibleRange: { min: 1, max: 20 },
  classIcons: {},
  previewPool: [],
  diag: null,
  ingame: { enabled: false, onlyOverWakfu: true, canTellWakfu: true, online: true },
  editing: null, // characterName being edited, NEW_HERO for the add form, or null
  draft: null, // { characterName, class, color } while the edit form is open
};

const NEW_HERO = Symbol('new-hero');

// ── Helpers ──────────────────────────────────────────────────────────────

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'style') node.style.cssText = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) {
    if (child !== null && child !== undefined) node.append(child);
  }
  return node;
}

function svg(markup, size = 16, extra = '') {
  const wrap = document.createElement('span');
  wrap.style.display = 'contents';
  wrap.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" ${extra}>${markup}</svg>`;
  return wrap.firstChild;
}

function hexToRgb(hex) {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) return { r: 120, g: 120, b: 120 };
  return { r: parseInt(match[1], 16), g: parseInt(match[2], 16), b: parseInt(match[3], 16) };
}

function rgbToHex({ r = 120, g = 120, b = 120 } = {}) {
  const toHex = (n) => Math.max(0, Math.min(255, Number(n) || 0)).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function assetUrl(relPath) {
  return relPath ? ASSET_PREFIX + relPath.replace(/\\/g, '/') : null;
}

function classEmblem(heroClass) {
  return assetUrl(state.classIcons[heroClass]);
}

function formatLifetime(ms) {
  const seconds = ms / 1000;
  return `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)} s`;
}

function formatAgo(timestamp) {
  if (!timestamp) return t('time.none');
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 60) return t('time.secondsAgo', { n: seconds });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t('time.minutesAgo', { n: minutes });
  return t('time.hoursAgo', { n: Math.round(minutes / 60) });
}

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    if (button) {
      button.textContent = t('common.copied');
      button.classList.add('copied');
      clearTimeout(button._copiedTimer);
      button._copiedTimer = setTimeout(() => {
        button.textContent = t('common.copy');
        button.classList.remove('copied');
      }, 1500);
    }
  } catch {
    showToast(t('common.copyFailed'), { error: true });
  }
}

function setSwitch(button, on) {
  button.setAttribute('aria-checked', on ? 'true' : 'false');
}

function setSegmented(container, value, attr = 'aria-pressed') {
  for (const button of container.querySelectorAll('button')) {
    button.setAttribute(attr, button.dataset.value === value ? 'true' : 'false');
  }
}

// ── Toast ────────────────────────────────────────────────────────────────

let toastTimer = null;
let toastUndo = null;

function showToast(text, { undo = null, error = false, duration } = {}) {
  $('toast-text').textContent = text;
  $('toast').classList.toggle('error', error);
  $('toast-undo').hidden = !undo;
  toastUndo = undo;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, duration ?? (undo ? 8000 : 2500));
}

function hideToast() {
  $('toast').hidden = true;
  toastUndo = null;
  clearTimeout(toastTimer);
}

$('toast-close').addEventListener('click', hideToast);
$('toast-undo').addEventListener('click', async () => {
  const undo = toastUndo;
  hideToast();
  if (undo) await undo();
});

// ── Navigation ───────────────────────────────────────────────────────────

const VIEWS = ['heros', 'affichage', 'obs'];

function showView(name) {
  const view = VIEWS.includes(name) ? name : 'heros';
  for (const v of VIEWS) $(`view-${v}`).hidden = v !== view;
  for (const link of document.querySelectorAll('.nav-link')) {
    link.setAttribute('aria-current', link.dataset.view === view ? 'page' : 'false');
  }
  if (view === 'affichage') renderPreview();
}

window.addEventListener('hashchange', () => showView(location.hash.slice(1)));
