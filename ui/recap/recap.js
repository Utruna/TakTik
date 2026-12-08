'use strict';

// The "Récap des combats" window. The app sends each fight's raw record
// (src-tauri/src/fight_recap.rs: turns, spells, hits); everything shown is
// worked out here.

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

const CLASS_SLUGS = [
  'feca', 'osamodas', 'enutrof', 'sram', 'xelor', 'ecaflip', 'eniripsa', 'iop', 'cra', 'sadida',
  'sacrieur', 'pandawa', 'roublard', 'zobal', 'ouginak', 'steamer', 'eliotrope', 'huppermage', 'bellaphone',
];
const classLabel = (slug) => (CLASS_SLUGS.includes(slug) ? t(`class.${slug}`) : undefined);
// The record names elements in French (src-tauri/src/fight_recap.rs ELEMENTS).
const ELEMENT_COLORS = {
  Feu: '#f97316', Eau: '#38bdf8', Terre: '#b08850', Air: '#a3e635', Neutre: '#9ca3af', Lumière: '#fde68a', Stasis: '#a78bfa',
};
const ELEMENT_KEYS = { Feu: 'fire', Eau: 'water', Terre: 'earth', Air: 'air', Neutre: 'neutral', Lumière: 'light', Stasis: 'stasis' };
const elementName = (name) => (ELEMENT_KEYS[name] ? t(`element.${ELEMENT_KEYS[name]}`) : name);
/** What a heal, armour or damage no spell explains is labelled with: a spell's name, or one of these. */
const LABEL_KEYS = { Autres: 'recap.others', Armure: 'recap.label.armor', Soins: 'recap.label.heal', 'Vol de vie': 'recap.label.lifesteal' };
const labelName = (label) => (LABEL_KEYS[label] ? t(LABEL_KEYS[label]) : I18N.spell(label));
const TABS = [
  { key: 'dmg', dot: '#e8eef0' },
  { key: 'heal', dot: '#ff5c8a' },
  { key: 'armor', dot: '#34d27b' },
  { key: 'taken', dot: '#8fa1a9' },
];
const tabLabel = (key) => t(`recap.tab.${key}`);
const OTHER_PLAYER_COLOR = '#6f8089';
// The settings page's hero palette (ui/settings/settings.js PALETTE).
const UNTRACKED_PALETTE = ['#4a90e2', '#43d1c1', '#22c55e', '#facc15', '#f2994a', '#e53935', '#d946ef', '#9b8cff']
  .map((hex) => ({ r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) }));
const REFRESH_MS = 1000;
/** How long the bin waits for its second click. */
const DELETE_ARMED_MS = 4000;

const state = {
  fights: [],
  fightId: null,
  tab: 'dmg',
  open: null, // name of the expanded row
  hover: 0, // spell of its best turn under the mouse
  search: '', // monster searched for in the fight list
  target: null, // foe whose damage alone is shown (null: all of them)
  turn: null, // turn picked with the curve's slider (null: each player's best)
  armed: null, // fight whose bin waits for its second click
  saveError: null,
  // or 'farm': the farm list instead of a fight (the window opened from the main one's "Liste de farm").
  view: window.__RECAP_VIEW__ === 'farm' ? 'farm' : 'fights',
  farm: { completion: 0, items: [] },
  farmError: null,
  pendingRender: false, // a redraw put off while a field of the page is being typed in
  openGoals: new Set(), // items to craft unfolded in the farm list
  showAllResources: (() => { try { return localStorage.getItem('farm.showAll') === '1'; } catch { return false; } })(),
};

// ── Helpers ──────────────────────────────────────────────────────────────────

const pct = (x) => t('common.percent', { n: Math.round(x) });
const sum = (list, f = (x) => x) => list.reduce((a, x) => a + f(x), 0);
const time = (ms) => new Date(ms).toLocaleTimeString(I18N.locale, { hour: '2-digit', minute: '2-digit' });
/** The time, with the day when it isn't today ("12/10 21:04"). */
function when(ms) {
  const today = new Date().toDateString() === new Date(ms).toDateString();
  return today ? time(ms) : `${new Date(ms).toLocaleDateString(I18N.locale, { day: '2-digit', month: '2-digit' })} ${time(ms)}`;
}
const rgb = (color) => (color ? `rgb(${color.r}, ${color.g}, ${color.b})` : OTHER_PLAYER_COLOR);
const rgba = (color, alpha) => (color ? `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha})` : `rgba(111, 128, 137, ${alpha})`);

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When the fight started and ended (or its latest line, while it goes on).
 * From the log's own stamps when there are some (ms since midnight): they're
 * the fight's real times even if the log was read late.
 */
function fightTimes(fight) {
  if (fight.startedClock == null) {
    return { start: fight.startedAt, end: fight.endedAt ?? Date.now() };
  }
  // A fight saved on an earlier day: counted from that day.
  const now = fight.savedAt ?? Date.now();
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  let start = midnight + fight.startedClock;
  if (start > now + 60000) start -= DAY_MS; // started the day before
  const endClock = fight.endedClock ?? fight.startedClock;
  return { start, end: start + ((endClock - fight.startedClock + DAY_MS) % DAY_MS) };
}

function duration(ms, short = false) {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  if (short) return m ? `${Math.round(s / 60)} min` : `${s} s`;
  return m ? `${m} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`;
}

const CROWN = () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-label', t('recap.first'));
  svg.innerHTML = '<path d="M3 8l4.5 3.5L12 5l4.5 6.5L21 8l-2 11H5z"></path>';
  return svg;
};
const TRASH = () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<path d="M4 7h16"></path><path d="M10 11v6M14 11v6"></path><path d="M6 7l1 13h10l1-13"></path><path d="M9 7V4h6v3"></path>';
  return svg;
};
const icon = (paths, size = 14) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = paths;
  return svg;
};
const SAVE = () => icon('<path d="M5 3h11l3 3v15H5z"></path><path d="M8 3v5h7V3"></path><path d="M8 21v-7h8v7"></path>');
const SAVED = () => icon('<path d="M6 3h12v18l-6-4-6 4z"></path>', 12);
const CHEVRON = () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', '#6f8089');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('class', 'rc-chevron');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<path d="m9 6 6 6-6 6"></path>';
  return svg;
};
