'use strict';

// The "Suivi du farm" window: the recap's farm list as icons, each in a ring
// that fills as the item is picked up (src-tauri/src/farm_list.rs).

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

const RING = 2 * Math.PI * 26; // circumference of the ring (r = 26)
/** Item -> count last shown, to make a tile bump when it goes up. */
const shown = new Map();
let onTop = true;

const pct = (x) => t('common.percent', { n: Math.floor(x * 100) });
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

function h(tag, attrs = {}, ...children) {
  const svg = ['svg', 'circle'].includes(tag);
  const node = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'text') node.textContent = value;
    else if (key === 'style' && typeof value === 'string') node.setAttribute('style', value);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

/**
 * Whether the list's "Masquer" keeps an item out of the window: hidden
 * itself, or from a hidden build, or a resource every goal of which is
 * hidden (or in a hidden build).
 */
function isShown(item, farm) {
  if (item.hidden) return false;
  const hiddenBuilds = new Set((farm.builds || []).filter((b) => b.hidden).map((b) => b.url));
  if (item.build && hiddenBuilds.has(item.build)) return false;
  if (!item.goalIds?.length) return true;
  const goals = (farm.goals || []).filter((goal) => item.goalIds.includes(goal.id));
  if (!goals.length) return true;
  return goals.some((goal) => !goal.hidden && !(goal.build && hiddenBuilds.has(goal.build)));
}

/** What the window shows: every item of the list not masked, resources of a craft included. */
function entriesOf(farm) {
  return farm.items.filter((item) => isShown(item, farm)).map((item) => ({
    key: item.name,
    name: I18N.item(item.name),
    icon: item.icon,
    ratio: Math.min(1, item.have / item.target),
    color: null,
    progress: item.have,
    count: `${fmt(Math.min(item.have, item.target))}/${fmt(item.target)}`,
    detail: `${fmt(item.have)} / ${fmt(item.target)}`,
    left: [],
  }));
}

// ── The hovered tile's name, in a tooltip of our own ─────────────────────────

const tip = h('div', { class: 'fm-tip', role: 'tooltip', id: 'fm-tip', hidden: true });
document.body.append(tip);

function showTip(tile, entry) {
  const shown = entry.left.slice(0, 6);
  // (replaceChildren would write a null out as "null".)
  tip.replaceChildren(...[
    h('strong', { class: 'fm-tip-name', text: entry.name, style: entry.color ? `color: ${entry.color}` : null }),
    h('span', { class: 'fm-tip-detail', text: entry.ratio >= 1 ? t('farm.done', { detail: entry.detail }) : t('farm.progress', { detail: entry.detail, pct: pct(entry.ratio) }) }),
    shown.length ? h('span', { class: 'fm-tip-left', text: t('farm.left', { names: `${shown.join(', ')}${entry.left.length > shown.length ? '…' : ''}` }) }) : null,
  ].filter(Boolean));
  tip.hidden = false;
  // Under the tile, kept inside the window.
  const box = tile.getBoundingClientRect();
  const width = tip.offsetWidth;
  const left = Math.min(Math.max(6, box.left + box.width / 2 - width / 2), window.innerWidth - width - 6);
  const below = box.bottom + 6;
  const top = below + tip.offsetHeight > window.innerHeight - 6 ? box.top - tip.offsetHeight - 6 : below;
  tip.style.left = `${left}px`;
  tip.style.top = `${Math.max(6, top)}px`;
}

const hideTip = () => { tip.hidden = true; };

function tile(entry) {
  const done = entry.ratio >= 1;
  const bumped = shown.has(entry.key) && entry.progress > shown.get(entry.key);
  shown.set(entry.key, entry.progress);
  const icon = entry.icon
    ? h('img', { class: 'fm-icon', src: assetUrl(entry.icon), alt: '', onerror: (e) => e.target.classList.add('missing') })
    : h('span', { class: 'fm-icon missing' });
  const node = h('li', {
    class: `fm-tile${done ? ' done' : ''}${bumped ? ' bump' : ''}${entry.color ? ' goal' : ''}`,
    style: entry.color ? `--rarity: ${entry.color}` : null,
    tabindex: '0',
    'aria-label': `${entry.name}, ${entry.detail}`,
    'aria-describedby': 'fm-tip',
  },
  h('span', { class: 'fm-ring' },
    h('svg', { viewBox: '0 0 60 60', 'aria-hidden': 'true' },
      h('circle', { class: 'fm-ring-bg', cx: '30', cy: '30', r: '26' }),
      h('circle', {
        class: 'fm-ring-fill', cx: '30', cy: '30', r: '26',
        'stroke-dasharray': String(RING), 'stroke-dashoffset': String(RING * (1 - entry.ratio)),
      })),
    icon,
    done ? h('span', { class: 'fm-check', 'aria-hidden': 'true', text: '✓' }) : null),
  h('span', { class: 'fm-pct num', text: done ? t('common.ok') : pct(entry.ratio) }),
  h('span', { class: 'fm-count', text: entry.count }));
  node.addEventListener('mouseenter', () => showTip(node, entry));
  node.addEventListener('focus', () => showTip(node, entry));
  node.addEventListener('mouseleave', hideTip);
  node.addEventListener('blur', hideTip);
  return node;
}

async function load() {
  document.getElementById('fm-pin').title = t(onTop ? 'farm.pin.on' : 'farm.pin.off');
  const farm = await invoke('get_farm');
  const entries = entriesOf(farm);
  // Of what the window shows (the list's own figure counts the masked too).
  const completion = entries.length ? entries.reduce((sum, entry) => sum + entry.ratio, 0) / entries.length : 0;
  document.getElementById('fm-pct').textContent = entries.length ? pct(completion) : '—';
  document.getElementById('fm-pct').classList.toggle('done', entries.length > 0 && completion >= 1);
  document.getElementById('fm-bar').style.width = `${completion * 100}%`;
  const grid = document.getElementById('fm-grid');
  hideTip();
  if (!entries.length) {
    grid.replaceChildren(h('li', { class: 'fm-empty' },
      h('span', { text: t('farm.empty') }),
      h('button', { type: 'button', class: 'btn xs', onclick: () => invoke('show_farm_list') }, t('farm.choose'))));
    return;
  }
  // Unfinished first, closest to done first; finished ones at the end.
  const sorted = [...entries].sort((a, b) => (a.ratio >= 1) - (b.ratio >= 1) || b.ratio - a.ratio);
  grid.replaceChildren(...sorted.map(tile));
}

document.getElementById('fm-pin').addEventListener('click', (e) => {
  onTop = !onTop;
  e.currentTarget.setAttribute('aria-pressed', String(onTop));
  e.currentTarget.title = t(onTop ? 'farm.pin.on' : 'farm.pin.off');
  invoke('set_farm_on_top', { onTop });
});

listen('farm:changed', load);
I18N.onChange(load);
I18N.ready.then(load);
