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

/** Builds an element: h('span', { class: 'x', text: 'y' }, child…). */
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
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'text') node.textContent = value;
    else if (key === 'style') {
      for (const [prop, v] of Object.entries(value)) {
        // Custom properties ("--spell-tint") only go through setProperty.
        if (prop.startsWith('--')) node.style.setProperty(prop, v);
        else node.style[prop] = v;
      }
    }
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

const fmt = (n) => I18N.number(Math.round(n));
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

// ── Stats ────────────────────────────────────────────────────────────────────

// Three measures have spells behind them: damage ('dmg'), heals ('heal') and
// armour given ('armor'). Damage taken doesn't: its tab shows the damage detail.
// Their texts are keys of ui/i18n/texts.json.
const MODES = {
  dmg: {
    lines: 'hits', others: 'others', outside: null, units: 'recap.dmg.units', none: 'recap.dmg.none',
    best: 'recap.bestTurn', bestOfFight: 'recap.dmg.bestOfFight', spells: 'recap.dmg.spells',
    noTurn: 'recap.dmg.noTurn', noSpell: 'recap.dmg.noSpell', curve: 'recap.tab.dmg',
  },
  heal: {
    lines: 'heals', others: 'healOthers', outside: 'healOutside', units: 'recap.heal.units', none: 'recap.heal.none',
    best: 'recap.heal.best', bestOfFight: 'recap.heal.best', spells: 'recap.heal.spells',
    noTurn: 'recap.heal.noTurn', noSpell: 'recap.heal.noSpell', targets: 'recap.heal.targets', kind: 'recap.heal.kind', curve: 'recap.tab.heal',
  },
  armor: {
    lines: 'shields', others: 'shieldOthers', outside: 'shieldOutside', units: 'recap.armor.units', none: 'recap.armor.none',
    best: 'recap.armor.best', bestOfFight: 'recap.armor.best', spells: 'recap.armor.spells',
    noTurn: 'recap.armor.noTurn', noSpell: 'recap.armor.noSpell', targets: 'recap.armor.targets', kind: 'recap.armor.kind', curve: 'recap.tab.armor',
  },
};

/** A record's list (empty when absent: fights saved by an older version). */
const listOf = (record, key) => (key && record[key]) || [];
const spellTotal = (spell, mode) => sum(listOf(spell, MODES[mode].lines), (line) => line.amount);
const turnTotal = (turn, mode) => sum(turn.spells, (s) => spellTotal(s, mode)) + sum(listOf(turn, MODES[mode].others), (o) => o.amount);

/** Labelled amounts ("Vol de vie", "Marque Husse"…) added up by label. */
function byLabel(lists) {
  const totals = new Map();
  for (const item of lists.flat()) totals.set(item.label, (totals.get(item.label) || 0) + item.amount);
  return [...totals].map(([label, amount]) => ({ label, amount })).sort((a, b) => b.amount - a.amount);
}

/** One measure's detail: turn totals, best turn, spells, what no spell explains. */
function measureOf(fighter, mode) {
  const turns = fighter.turns;
  const totals = turns.map((t) => turnTotal(t, mode));
  const bestIndex = totals.reduce((best, total, i) => (total > totals[best] ? i : best), 0);
  const bySpell = new Map();
  for (const spell of turns.flatMap((t) => t.spells)) {
    const entry = bySpell.get(spell.name) || { name: spell.name, casts: 0, total: 0, crits: 0 };
    entry.casts += 1;
    entry.total += spellTotal(spell, mode);
    entry.crits += spell.crit ? 1 : 0;
    bySpell.set(spell.name, entry);
  }
  // Heals and armour landing outside the giver's turns (lifesteal, marks…) count too.
  const outside = listOf(fighter, MODES[mode].outside);
  const others = byLabel([...turns.map((t) => listOf(t, MODES[mode].others)), outside]);
  const best = turns.length && totals[bestIndex] > 0 ? { turn: turns[bestIndex], number: bestIndex + 1, total: totals[bestIndex] } : null;
  return {
    total: sum(totals) + sum(outside, (o) => o.amount),
    best,
    // Every spell cast for damage, the ones that did none (buffs, summons…)
    // last; only the ones that gave some for heals and armour.
    spellRows: [...bySpell.values()].filter((r) => mode === 'dmg' || r.total > 0)
      .sort((a, b) => b.total - a.total || b.casts - a.casts || I18N.spell(a.name).localeCompare(I18N.spell(b.name), I18N.locale)),
    others,
    othersTotal: sum(others, (o) => o.amount),
  };
}

/** Everything the window shows about one fighter, from its raw record. */
function statsOf(fighter) {
  const spells = fighter.turns.flatMap((t) => t.spells);
  const dmg = measureOf(fighter, 'dmg');
  const heal = measureOf(fighter, 'heal');
  const armor = measureOf(fighter, 'armor');

  const shares = (lines, key) => {
    const totals = new Map();
    for (const line of lines) if (line[key]) totals.set(line[key], (totals.get(line[key]) || 0) + line.amount);
    const all = sum([...totals.values()]) || 1;
    return [...totals].sort((a, b) => b[1] - a[1])
      .map(([name, total]) => ({ name, total, share: Math.round((100 * total) / all) }))
      .filter((e) => e.share > 0);
  };

  return {
    measures: { dmg, heal, armor },
    dmg: dmg.total,
    heal: heal.total,
    armor: armor.total,
    taken: fighter.taken,
    turnCount: fighter.turns.length,
    casts: spells.length,
    critShare: spells.length ? (100 * spells.filter((s) => s.crit).length) / spells.length : 0,
    best: dmg.best,
    elements: shares(spells.flatMap((s) => s.hits), 'element').map((e) => ({ ...e, color: ELEMENT_COLORS[e.name] })),
    // Who was healed / given armour.
    targets: {
      heal: shares(spells.flatMap((s) => listOf(s, 'heals')), 'target'),
      armor: shares(spells.flatMap((s) => listOf(s, 'shields')), 'target'),
      // Damage the spells did, per foe (what no spell explains has no target).
      dmg: shares(spells.flatMap((s) => s.hits), 'target'),
    },
  };
}

/** A best turn's tiles: its spells in order, then what no spell explains. */
function tilesOf(turn, mode) {
  const tiles = turn.spells.map((spell) => ({ spell }));
  const others = listOf(turn, MODES[mode].others);
  if (others.length) tiles.push({ others });
  return tiles;
}

function tipOf(tile, mode) {
  const m = MODES[mode];
  if (tile.others) {
    return {
      name: t('recap.othersLong'),
      total: fmt(sum(tile.others, (o) => o.amount)),
      line: tile.others.map((o) => `${labelName(o.label)} ${fmt(o.amount)}`).join(' · '),
    };
  }
  const { spell } = tile;
  const lines = listOf(spell, m.lines);
  const elements = [...new Set(lines.map((x) => x.element).filter(Boolean))];
  const targets = [...new Set(lines.map((x) => x.target))];
  const parts = [];
  if (lines.length > 1) parts.push(t('recap.tip.lines', { n: lines.length, units: t(m.units), list: lines.map((x) => fmt(x.amount)).join(' + ') }));
  if (mode === 'dmg' && elements.length) parts.push(elements.map(elementName).join(', '));
  if (targets.length) parts.push(targets.join(', '));
  return {
    name: I18N.spell(spell.name) + (spell.crit ? t('recap.tip.crit') : '') + (spell.summon ? t('recap.tip.summon') : ''),
    total: fmt(spellTotal(spell, mode)),
    line: lines.length ? parts.join(' · ') : t(m.none),
  };
}

// ── Rendering ────────────────────────────────────────────────────────────────

function spellTile(tile, color, size, extra = {}) {
  const img = tile.spell?.icon
    ? h('img', { class: 'rc-spell-img', src: assetUrl(tile.spell.icon), alt: '' })
    : h('span', { class: 'rc-spell-img blank', style: { '--spell-tint': rgba(color, 0.55) } });
  if (size) Object.assign(img.style, { width: `${size}px`, height: `${size}px` });
  return h(extra.tag || 'span', {
    class: `rc-spell${tile.others ? ' others' : ''}${extra.on ? ' on' : ''}`,
    style: tile.others ? undefined : { borderColor: rgb(color) },
    ...extra.attrs,
  }, img, tile.spell?.crit ? h('span', { class: 'rc-crit', 'aria-hidden': 'true' }) : null);
}

/**
 * The fight as if the allies had only ever hit one foe: spells that missed
 * it are dropped, and so is damage no spell explains (it has no target).
 */
function onlyTarget(fight, target) {
  const keep = (spell) => ({ ...spell, hits: listOf(spell, 'hits').filter((hit) => hit.target === target) });
  return {
    ...fight,
    fighters: fight.fighters.map((f) => ({
      ...f,
      turns: f.turns.map((t) => ({ ...t, others: [], spells: t.spells.map(keep).filter((sp) => sp.hits.length) })),
    })),
  };
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  node.append(...children);
  return node;
}

/**
 * Running total after each of the fighter's turns (their n-th turn is about
 * the n-th round), one line per fighter plus the group's.
 */
function renderCurve(team, mode, label) {
  const series = team.map(({ fighter }) => {
    let total = 0;
    return { name: fighter.name, color: fighter.color, points: fighter.turns.map((t) => (total += turnTotal(t, mode))) };
  });
  const rounds = Math.max(0, ...series.map((sr) => sr.points.length));
  const at = (sr, i) => sr.points[Math.min(i, sr.points.length - 1)] ?? 0;
  const group = { name: t('recap.team'), color: null, group: true,
    points: Array.from({ length: rounds }, (_, i) => sum(series, (sr) => at(sr, i))) };
  const lines = series.length > 1 ? [...series, group] : series;
  const top = Math.max(0, ...lines.map((sr) => sr.points.at(-1) ?? 0));
  if (rounds < 2 || !top) return null;

  const W = 640, H = 150, L = 8, R = 8, T = 10, B = 22;
  const x = (i) => L + ((W - L - R) * i) / (rounds - 1);
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const svg = svgEl('svg', { class: 'rc-curve-svg', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img',
    'aria-label': t('recap.curve.aria', { label }) });
  svg.append(svgEl('line', { x1: L, x2: W - R, y1: y(0), y2: y(0), class: 'rc-curve-axis' }));
  const step = Math.max(1, Math.ceil(rounds / 10));
  for (let i = 0; i < rounds; i += step) {
    svg.append(svgEl('text', { x: x(i), y: H - 6, class: 'rc-curve-tick', 'text-anchor': i === 0 ? 'start' : 'middle' }, String(i + 1)));
  }
  for (const sr of lines) {
    const stroke = sr.group ? '#e8eef0' : rgb(sr.color);
    svg.append(svgEl('polyline', {
      points: sr.points.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' '),
      fill: 'none', stroke, 'stroke-width': sr.group ? 2.5 : 1.8, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
      'stroke-dasharray': sr.group ? '5 4' : 'none', 'vector-effect': 'non-scaling-stroke', opacity: sr.group ? 0.9 : 1,
    }, svgEl('title', {}, t('recap.nameValue', { name: sr.name, value: fmt(sr.points.at(-1)) }))));
  }
  // Hover a turn: each line's running total there, and what that turn added.
  const guide = svgEl('line', { y1: T, y2: y(0), class: 'rc-curve-guide', visibility: 'hidden' });
  svg.append(guide);
  const tip = h('div', { class: 'rc-curve-tip', hidden: true });
  const plot = h('div', { class: 'rc-curve-plot' }, svg, tip);
  // Shows each line's running total at turn i (0-based), and what that turn added.
  const showTurn = (i) => {
    guide.setAttribute('x1', x(i));
    guide.setAttribute('x2', x(i));
    guide.setAttribute('visibility', 'visible');
    tip.replaceChildren(
      h('div', { class: 'rc-curve-tip-top', text: t('recap.turnN', { n: i + 1 }) }),
      ...[...lines].sort((p, q) => at(q, i) - at(p, i)).map((sr) => {
        const gained = at(sr, i) - (i ? at(sr, i - 1) : 0);
        return h('div', { class: 'rc-curve-tip-row' },
          h('span', { class: 'rc-swatch', style: { background: sr.group ? '#e8eef0' : rgb(sr.color) } }),
          h('span', { class: 'rc-curve-tip-name', text: sr.name }),
          h('span', { class: 'num', text: fmt(at(sr, i)) }),
          h('span', { class: 'rc-curve-tip-gain', text: gained ? `+${fmt(gained)}` : '' }));
      }));
    tip.hidden = false;
    // Beside the guide, flipped to its left in the right half so it stays inside.
    const ratio = x(i) / W;
    const left = ratio * svg.getBoundingClientRect().width;
    tip.style.left = ratio < 0.55 ? `${left + 12}px` : 'auto';
    tip.style.right = ratio < 0.55 ? 'auto' : `${svg.getBoundingClientRect().width - left + 12}px`;
  };
  // The turn picked with the slider stays shown (and drives the players' detail) when the mouse leaves.
  const picked = state.turn && state.turn <= rounds ? state.turn - 1 : null;
  const settle = () => (picked === null ? (tip.hidden = true, guide.setAttribute('visibility', 'hidden')) : showTurn(picked));
  plot.addEventListener('mousemove', (event) => {
    const box = svg.getBoundingClientRect();
    const ratio = (event.clientX - box.left) / box.width;
    showTurn(Math.min(rounds - 1, Math.max(0, Math.round(((ratio * W - L) / (W - L - R)) * (rounds - 1)))));
  });
  plot.addEventListener('mouseleave', settle);
  // A click pins the turn under the mouse (a second click on it lets go).
  plot.addEventListener('click', (event) => {
    const box = svg.getBoundingClientRect();
    const ratio = (event.clientX - box.left) / box.width;
    const turn = Math.min(rounds, Math.max(1, Math.round(((ratio * W - L) / (W - L - R)) * (rounds - 1)) + 1));
    state.turn = state.turn === turn ? null : turn;
    state.hover = 0;
    render();
  });

  // The slider: goes to a turn; its detail shows in the players' rows. "Meilleur tour" lets go.
  const slider = h('input', {
    type: 'range', class: 'rc-curve-slider', min: 1, max: rounds, step: 1, value: picked === null ? rounds : picked + 1,
    'aria-label': t('recap.curve.goto'), 'aria-valuetext': picked === null ? t('recap.curve.best') : t('recap.curve.turn', { n: picked + 1 }),
    oninput: () => showTurn(Number(slider.value) - 1),
    onchange: () => {
      state.turn = Number(slider.value);
      state.hover = 0;
      render();
      document.querySelector('.rc-curve-slider')?.focus();
    },
  });
  const reset = picked === null ? null : h('button', {
    type: 'button', class: 'btn sm', text: t('recap.bestTurn'),
    onclick: () => { state.turn = null; state.hover = 0; render(); },
  });
  settle();
  return h('section', { class: 'rc-curve', 'aria-label': t('recap.curve.section', { label }) },
    h('div', { class: 'rc-sec-head' },
      h('span', { class: 'cap' }, `${t('recap.curve.title', { label })} `, h('span', { class: 'cap-note', text: t('recap.curve.perTurn') })),
      h('span', { class: 'cap-note', text: t('recap.curve.max', { n: fmt(top) }) })),
    plot,
    h('div', { class: 'rc-curve-scrub' }, h('span', { class: 'cap-note', text: t('recap.turn') }), slider, reset),
    h('div', { class: 'rc-legend' }, lines.map((sr) => h('span', {},
      h('span', { class: 'rc-swatch', style: { background: sr.group ? '#e8eef0' : rgb(sr.color) } }),
      `${sr.name} ${fmt(sr.points.at(-1))}`))));
}

/** For searching: no case, no accents ("Bouftou Royal" ~ "bouftou royal"). */
const fold = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** The monster of this fight matching the search, if any (the first one when no search). */
function matchingFoe(fight) {
  const query = fold(state.search.trim());
  return query ? fight.foes.find((foe) => fold(foe).includes(query)) : fight.foes[0];
}

/** The fights the list shows: those against the searched monster. */
const visibleFights = () => (state.search.trim() ? state.fights.filter(matchingFoe) : state.fights);

/** A monster's name with the searched part highlighted. */
function highlighted(name) {
  const query = fold(state.search.trim());
  const at = query ? fold(name).indexOf(query) : -1;
  if (at < 0) return [name];
  return [name.slice(0, at), h('mark', { text: name.slice(at, at + query.length) }), name.slice(at + query.length)];
}

function renderFarmEntry() {
  const entry = document.getElementById('farm-entry');
  const { items, completion } = state.farm;
  entry.setAttribute('aria-current', state.view === 'farm' ? 'page' : 'false');
  entry.onclick = () => { state.view = 'farm'; render(); };
  entry.replaceChildren(
    h('span', { class: 'rc-farm-entry-top' },
      h('span', { class: 'rc-farm-entry-title', text: t('nav.farm') }),
      items.length ? h('span', { class: 'num', text: pct(completion * 100) }) : null),
    items.length
      ? h('span', { class: 'rc-farm-track' }, h('span', { style: { width: `${completion * 100}%` } }))
      : h('span', { class: 'rc-fight-meta', text: t('recap.farm.entryEmpty') }));
}

function renderSide() {
  renderFarmEntry();
  const list = document.getElementById('fight-list');
  list.replaceChildren();
  if (!state.fights.length) {
    list.append(h('li', {}, h('p', { class: 'rc-side-empty', text: t('recap.noFights') })));
    return;
  }
  const fights = visibleFights();
  if (!fights.length) {
    list.append(h('li', {}, h('p', { class: 'rc-side-empty', text: t('recap.noMatch', { name: state.search.trim() }) })));
    return;
  }
  for (const fight of fights) {
    if (typeof fight.id === 'string' && fight === fights.find((f) => typeof f.id === 'string')) {
      list.append(h('li', { class: 'rc-fights-cap' }, h('span', { class: 'cap', text: t('recap.savedCap') })));
    }
    const team = sum(fight.fighters, (f) => statsOf(f).dmg);
    const { start, end } = fightTimes(fight);
    const title = fight.foes[0] || (fight.live ? t('recap.fightLive') : t('recap.fight'));
    const match = matchingFoe(fight);
    const armed = state.armed === fight.id;
    list.append(h('li', {}, h('button', {
      type: 'button',
      class: 'rc-fight',
      'aria-current': state.view === 'fights' && fight.id === state.fightId ? 'page' : 'false',
      onclick: () => selectFight(fight.id),
    },
    h('span', { class: 'rc-fight-top' },
      h('span', { class: 'rc-fight-foe' }, ...(match === fight.foes[0] ? highlighted(title) : [title])),
      fight.live ? h('span', { class: 'rc-live', text: t('recap.live') })
        : fight.isNew ? h('span', { class: 'rc-dot-new', 'aria-label': t('nav.recapNew') })
          : fight.saved ? h('span', { class: 'rc-saved-mark', title: t('recap.saved') }, SAVED()) : null),
    // Found among the other monsters: says which.
    match && match !== fight.foes[0] ? h('span', { class: 'rc-fight-match' }, t('recap.with'), ...highlighted(match)) : null,
    h('span', { class: 'rc-fight-meta' },
      `${when(start)} · ${fight.live ? t('recap.ongoing') : duration(end - start, true)} · `,
      h('span', { class: 'num', text: fmt(team) }))),
    // The fight being played can't go.
    fight.live ? null : h('button', {
      type: 'button',
      class: `rc-del${armed ? ' armed' : ''}`,
      title: armed ? t('recap.del.confirmTitle') : t('recap.del.title'),
      'aria-label': armed ? t('recap.del.confirmAria', { name: title }) : t('recap.del.aria', { name: title }),
      onclick: () => (armed ? deleteFight(fight.id) : armDelete(fight.id)),
    }, TRASH(), armed ? t('recap.del.armed') : null)));
  }
}

function renderMain() {
  const main = document.getElementById('main');
  main.replaceChildren();
  if (state.view === 'farm') {
    renderFarm(main);
    return;
  }
  const fight = state.fights.find((f) => f.id === state.fightId);
  if (!fight) {
    main.append(h('div', { class: 'rc-empty' },
      h('strong', { text: t('recap.empty.title') }),
      h('span', { text: t('recap.empty.text') })));
    return;
  }

  const tab = TABS.find((t) => t.key === state.tab);
  // One foe's damage alone: only on the damage tabs, and only a foe of this fight.
  const canTarget = tab.key === 'dmg' || tab.key === 'taken';
  if (state.target && !fight.foes.includes(state.target)) state.target = null;
  const shown = canTarget && state.target ? onlyTarget(fight, state.target) : fight;
  // The whole group, followed heroes or not: the players who aren't carry a
  // "non suivi" tag but count like the others.
  const team = shown.fighters.map((f) => ({ fighter: f, stats: statsOf(f) }))
    .sort((a, b) => b.stats[tab.key] - a.stats[tab.key]);
  const teamTotal = sum(team, (x) => x.stats[tab.key]);
  const max = Math.max(1, ...team.map((x) => x.stats[tab.key]));

  // Header.
  const { start, end } = fightTimes(fight);
  const more = fight.foes.slice(1, 4);
  // The group's turns (rounds), not every fighter's: monsters play too.
  const rounds = Math.max(0, ...team.map((x) => x.stats.turnCount));
  const meta = fight.live
    ? [tn('recap.meta.live', rounds, { time: time(start), duration: duration(end - start) })]
    : [tn('recap.meta.done', rounds, { start: when(start), end: time(end), duration: duration(end - start) })];
  if (fight.victory) {
    meta.push(' · ', h('span', { class: 'rc-victory', title: t('recap.victory.title'), text: t('recap.victory') }),
      ' ', h('span', { class: 'rc-deduced', text: t('recap.deduced') }));
  } else if (!fight.live) {
    meta.push(' · ', h('span', { class: 'rc-defeat', title: t('recap.defeat.title'), text: t('recap.defeat') }),
      ' ', h('span', { class: 'rc-deduced', text: t('recap.deduced') }));
  }
  main.append(h('div', { class: 'rc-head' },
    h('div', { class: 'rc-head-text' },
      h('h1', {}, fight.foes[0] || t('recap.fight'), more.length ? h('span', { class: 'rc-more-foes', text: ` + ${more.join(', ')}` }) : null),
      state.saveError ? h('p', { class: 'error', role: 'alert', text: state.saveError }) : null,
      h('span', { class: 'rc-head-meta' }, ...meta)),
    h('div', { class: 'rc-head-total' },
      h('span', { class: 'cap', text: `${t(`recap.teamTotal.${tab.key}`)}${canTarget && state.target ? ` · ${state.target}` : ''}` }),
      h('span', { class: 'num', text: fmt(teamTotal) }))));

  // Tabs and, always at the far right, the save button.
  main.append(h('div', { class: 'rc-bar' },
    h('div', { class: 'segmented rc-tabs', role: 'tablist', 'aria-label': t('recap.measure') },
      TABS.map((x) => h('button', {
        type: 'button', role: 'tab', 'aria-selected': String(x.key === state.tab),
        onclick: () => { state.tab = x.key; render(); },
      }, h('span', { class: 'rc-tab-dot', style: { background: x.dot } }), tabLabel(x.key)))),
    h('div', { class: 'rc-bar-end' }, targetPicker(fight, canTarget), saveButton(fight))));

  // Running total, turn after turn.
  const mode = modeOf(tab);
  if (tab.key !== 'taken') {
    const curve = renderCurve(team, mode, t(MODES[mode].curve));
    if (curve) main.append(curve);
  }

  // Rows.
  const rows = h('ul', { class: 'rc-rows' });
  team.forEach((x, i) => rows.append(renderRow(x, i, tab, teamTotal, max)));
  main.append(rows);

  // Best turn of the fight, while no row is open.
  if (!team.some((x) => x.fighter.name === state.open)) {
    const bestOf = (x) => x.stats.measures[mode].best;
    const best = team.filter(bestOf).sort((a, b) => bestOf(b).total - bestOf(a).total)[0];
    if (best) {
      const color = best.fighter.color;
      const turn = bestOf(best);
      main.append(h('button', {
        type: 'button',
        class: 'rc-moment',
        'aria-label': t('recap.moment.aria', { name: best.fighter.name }),
        onclick: () => {
          state.open = best.fighter.name;
          state.hover = 0;
          render();
          document.querySelector('.rc-row.open')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        },
      },
        h('div', { class: 'rc-moment-text' },
          h('span', { class: 'cap', text: t(MODES[mode].bestOfFight) }),
          h('span', { text: t('recap.moment.who', { name: best.fighter.name, n: turn.number }) }),
          h('span', { class: 'num', style: { color: rgb(color) }, text: fmt(turn.total) })),
        h('div', { class: 'rc-spells' }, tilesOf(turn.turn, mode).map((tile) => spellTile(tile, color, 40))),
        h('span', { class: 'rc-moment-hint', text: t('recap.moment.hint', { name: best.fighter.name }) })));
    }
  }

  const loot = renderLoot(fight);
  if (loot) main.append(loot);
}

/**
 * What the account(s) writing the log picked up at the end of the fight. The
 * game writes it as "Vous avez ramassé…", never naming the hero: it's shown
 * for the fight, with the user's own characters (those the log gave XP).
 */
function renderLoot(fight) {
  const items = fight.loot || [];
  if (!items.length && !fight.kamas) return null;
  const own = fight.fighters.filter((f) => f.local).map((f) => f.name);
  const pieces = items.reduce((n, item) => n + item.quantity, 0);
  const farmed = new Set(state.farm.items.map((item) => item.name));
  return h('section', { class: 'rc-loot', 'aria-label': t('recap.loot.aria') },
    h('div', { class: 'rc-loot-head' },
      h('div', { class: 'rc-loot-title' },
        h('span', { class: 'cap', text: t('recap.loot') }),
        h('span', { class: 'rc-loot-who', text: own.length ? t('recap.loot.by', { names: own.join(', ') }) : t('recap.loot.byYou') })),
      h('div', { class: 'rc-loot-sums' },
        items.length ? h('span', {}, h('span', { class: 'num', text: fmt(pieces) }), tn('recap.loot.items', pieces)) : null,
        fight.kamas ? h('span', { class: 'rc-loot-kamas' }, h('span', { class: 'num', text: fmt(fight.kamas) }), ' kamas') : null)),
    items.length ? h('ul', { class: 'rc-loot-items' }, items.map((item) => h('li', {}, h('button', {
      type: 'button',
      class: `rc-loot-item${farmed.has(item.name) ? ' farmed' : ''}`,
      title: `${fmt(item.quantity)} × ${I18N.item(item.name)} · ${farmed.has(item.name) ? t('recap.loot.inFarm') : t('recap.loot.toFarm')}`,
      onclick: () => pickForFarm(item),
    },
    itemIcon(item),
    h('span', { class: 'rc-loot-qty num', text: `${fmt(item.quantity)}×` }),
    h('span', { class: 'rc-loot-name', text: I18N.item(item.name) }),
    farmed.has(item.name) ? h('span', { class: 'rc-loot-farm', text: t('farm.cap') }) : h('span', { class: 'rc-loot-add', 'aria-hidden': 'true', text: '+' }))))) : null,
    items.length ? h('p', { class: 'rc-loot-hint', text: t('recap.loot.hint') }) : null);
}

/** A looted item clicked: the farm list opens with it picked, the quantity to fill. */
function pickForFarm(item) {
  Object.assign(farmPick, { query: '', results: [], index: 0, target: '' });
  state.farmError = null;
  state.view = 'farm';
  render(true);
  chooseItem({ name: item.name, icon: item.icon });
}

/** An item's icon, or a hatched square when it has none (yet). */
function itemIcon(item, size = 32) {
  const img = item.icon
    ? h('img', { class: 'rc-loot-img', src: assetUrl(item.icon), alt: '', onerror: (e) => e.target.classList.add('missing') })
    : h('span', { class: 'rc-loot-img missing' });
  if (size !== 32) Object.assign(img.style, { width: `${size}px`, height: `${size}px` });
  return img;
}

// ── Farm list ────────────────────────────────────────────────────────────────

/** The game's rarities, by code (Ankama's public game data). */
const RARITY_COLORS = ['#9ca3af', '#e5e7eb', '#4ade80', '#fb923c', '#facc15', '#c084fc', '#38bdf8', '#f472b6'];
/** Their French names, as the app stores them (src-tauri/src/catalog.rs RARITIES). */
const RARITY_FR = ['Commun', 'Inhabituel', 'Rare', 'Mythique', 'Légendaire', 'Relique', 'Souvenir', 'Épique'];
const rarityOf = (code) => (RARITY_COLORS[code]
  ? { label: t(`rarity.${code}`), color: RARITY_COLORS[code] }
  : { label: t('rarity.unknown', { code }), color: '#9ca3af' });
/** A rarity the app named in French, in the app's language. */
const rarityNamed = (fr) => (RARITY_FR.includes(fr) ? t(`rarity.${RARITY_FR.indexOf(fr)}`) : fr);
/** An item to craft as the list shows it: "2 × Item (Légendaire)". */
function goalLabel(goal) {
  if (!goal.name) return goal.label;
  return `${goal.quantity > 1 ? `${goal.quantity} × ` : ''}${I18N.item(goal.name)} (${rarityOf(goal.rarity).label})`;
}
/** The items to craft an item of the list is farmed for. */
function sourcesOf(item) {
  const goals = (item.goalIds || []).map((id) => (state.farm.goals || []).find((goal) => goal.id === id)).filter(Boolean);
  return goals.length ? goals.map(goalLabel) : item.sources || [];
}

/**
 * The item picker: suggestions and the one highlighted, the item chosen and,
 * when it's crafted, its versions (one per rarity), the one picked and what
 * it takes.
 */
const farmPick = {
  query: '', results: [], index: 0, chosen: null, target: '',
  variants: [], variantId: null, decompose: true, plan: { items: [], steps: [] }, owned: new Set(), already: new Map(),
};
let searchSeq = 0;
let planSeq = 0;

function renderFarm(main) {
  const { items, completion } = state.farm;
  const done = items.filter((item) => item.have >= item.target).length;
  main.append(h('div', { class: 'rc-head' },
    h('div', { class: 'rc-head-text' },
      h('h1', { text: t('nav.farm') }),
      state.farmError ? h('p', { class: 'error', role: 'alert', text: state.farmError }) : null,
      state.farm.writeError ? h('p', { class: 'error', role: 'alert', text: I18N.error(state.farm.writeError) }) : null,
      h('span', { class: 'rc-head-meta', text: items.length
        ? `${tn('recap.farm.count', items.length)} · ${tn('recap.farm.doneCount', done)} · ${t('recap.farm.counted')}`
        : t('recap.farm.lead') })),
    h('div', { class: 'rc-farm-head-end' },
      items.length ? h('div', { class: 'rc-head-total' },
        h('span', { class: 'cap', text: t('recap.farm.completion') }),
        h('span', { class: 'num', style: { color: completion >= 1 ? 'var(--accent)' : undefined }, text: pct(completion * 100) })) : null,
      h('button', {
        type: 'button', class: 'btn sm', title: t('recap.farm.tracker.title'),
        onclick: () => invoke('show_farm'),
      }, t('recap.farm.tracker')))));

  if (items.length) {
    main.append(h('div', { class: 'rc-farm-total' }, h('span', { style: { width: `${completion * 100}%` } })));
  }

  // Adding an item.
  const input = h('input', {
    type: 'search', class: 'input sm', id: 'farm-item', placeholder: t('recap.farm.search'),
    'aria-label': t('recap.farm.itemAria'), spellcheck: 'false', autocomplete: 'off',
    role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': String(farmPick.results.length > 0), 'aria-controls': 'farm-suggest',
    value: farmPick.chosen ? shownName(farmPick.chosen) : farmPick.query,
    oninput: (e) => {
      if (farmPick.chosen) Object.assign(farmPick, { chosen: null, variants: [], variantId: null, plan: { items: [], steps: [] }, owned: new Set() });
      drawRecipe();
      searchItems(e.target.value);
    },
    onkeydown: (e) => {
      const { results } = farmPick;
      if (e.key === 'ArrowDown' && results.length) { farmPick.index = (farmPick.index + 1) % results.length; drawSuggest(); e.preventDefault(); }
      else if (e.key === 'ArrowUp' && results.length) { farmPick.index = (farmPick.index - 1 + results.length) % results.length; drawSuggest(); e.preventDefault(); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        if (results.length) chooseItem(results[farmPick.index]);
        else if (farmPick.chosen) addFarmItem();
      } else if (e.key === 'Escape') { farmPick.results = []; drawSuggest(); }
    },
  });
  const quantity = h('input', {
    type: 'number', class: 'input sm rc-farm-qty', id: 'farm-target', min: '1', step: '1', placeholder: t('recap.farm.qty'),
    'aria-label': t('recap.farm.qtyAria'), value: farmPick.target,
    oninput: (e) => { farmPick.target = e.target.value; if (pickedVariant()?.craftable) refreshPlan(); },
    onkeydown: (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (pickedVariant()?.craftable) addRecipe();
      else addFarmItem();
    },
  });
  main.append(h('div', { class: 'rc-farm-add' },
    h('div', { class: 'rc-farm-pick' }, input, h('ul', { class: 'rc-suggest', id: 'farm-suggest', role: 'listbox', 'aria-label': t('recap.farm.items'), hidden: true })),
    quantity,
    h('button', {
      type: 'button', class: 'btn sm primary', id: 'farm-add-item',
      onclick: () => (pickedVariant()?.craftable ? addRecipe() : addFarmItem()),
    }, t('common.add'))));
  main.append(h('div', { id: 'farm-recipe' }));
  drawSuggest();
  drawRecipe();
  main.append(h('div', { id: 'farm-import' }));
  drawImport();

  // What came from an imported build, together under it; the rest after.
  // Builds and the outside are drop zones: goals and items move by drag and drop.
  const builds = state.farm.builds || [];
  for (const build of builds) main.append(renderBuild(build));
  const goals = (state.farm.goals || []).filter((goal) => !goal.build);
  const alone = items.filter((item) => !item.goalIds?.length && !item.build);
  if (goals.length || alone.length || builds.length) {
    main.append(h('section', { class: 'rc-drop-zone rc-outside', 'data-drop-build': '' },
      goals.length || builds.length ? h('span', { class: 'cap', text: builds.length ? t('recap.farm.outCraft') : t('recap.farm.toCraft') }) : null,
      renderGoals(goals),
      alone.length || builds.length ? h('span', { class: 'cap', text: builds.length ? t('recap.farm.outOther') : t('recap.farm.other') }) : null,
      farmRows(alone, { drag: true })));
  }
  const resources = items.filter((item) => item.goalIds?.length);
  if (resources.length) {
    main.append(h('label', { class: 'rc-farm-toggle' },
      h('input', {
        type: 'checkbox', checked: state.showAllResources,
        onchange: (e) => {
          state.showAllResources = e.target.checked;
          try { localStorage.setItem('farm.showAll', e.target.checked ? '1' : ''); } catch { /* private mode */ }
          render(true);
        },
      }),
      t('recap.farm.global', { n: resources.length })));
    if (state.showAllResources) main.append(farmRows(resources, { sort: true }));
  }
}

const EYE = (open) => icon(open
  ? '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"></path><circle cx="12" cy="12" r="3"></circle>'
  : '<path d="M3 3l18 18"></path><path d="M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4"></path><path d="M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6"></path><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"></path>', 15);

/** "Masquer" / "Afficher": kept out of the farm window, or back in it. */
function eyeButton(kind, key, hidden, label) {
  return h('button', {
    type: 'button', class: `rc-eye${hidden ? ' off' : ''}`, 'aria-pressed': String(hidden),
    title: hidden ? t('recap.eye.hiddenTitle') : t('recap.eye.title'),
    'aria-label': t(hidden ? 'recap.eye.show' : 'recap.eye.hide', { label }),
    onclick: () => farmAction('farm_set_hidden', { kind, key, hidden: !hidden }),
  }, EYE(!hidden));
}

/**
 * Rows of the list: progress, editable count and target, "masquer", remove.
 * `sort`: unfinished first, the closest to done on top (the global list);
 * else the list's own order, which `drag` lets the user change.
 */
function farmRows(items, { sort = false, drag = false } = {}) {
  const ratio = (item) => Math.min(1, item.have / item.target);
  const sorted = sort
    ? [...items].sort((a, b) => (ratio(a) >= 1) - (ratio(b) >= 1) || ratio(b) - ratio(a) || I18N.item(a.name).localeCompare(I18N.item(b.name), I18N.locale))
    : items;
  return h('ul', { class: 'rc-farm-list', 'data-list': drag ? 'item' : null }, sorted.map((item) => {
    const r = ratio(item);
    const numberField = (key, label) => h('input', {
      type: 'number', min: key === 'target' ? '1' : '0', step: '1', class: 'input sm rc-farm-num',
      'aria-label': `${label} · ${I18N.item(item.name)}`, value: String(item[key]),
      onchange: (e) => updateFarmItem(item.name, key, e.target.value),
      onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
    });
    return h('li', {
      class: `rc-farm-item${r >= 1 ? ' done' : ''}${item.hidden ? ' is-hidden' : ''}`,
      'data-drag-kind': drag ? 'item' : null, 'data-key': drag ? item.name : null,
    },
      drag ? h('span', { class: 'rc-grip', 'aria-hidden': 'true', title: t('recap.drag') }) : null,
      itemIcon(item, 40),
      h('div', { class: 'rc-farm-body' },
        h('div', { class: 'rc-farm-line' },
          h('span', { class: 'rc-farm-name', text: I18N.item(item.name) }),
          h('span', { class: 'rc-farm-pct num', text: r >= 1 ? t('recap.farm.finished') : pct(r * 100) })),
        h('div', { class: 'rc-farm-track big' }, h('span', { style: { width: `${r * 100}%` } })),
        sourcesOf(item).length ? h('span', { class: 'rc-farm-for', text: t('recap.farm.for', { names: sourcesOf(item).join(', ') }) }) : null),
      // On its own but craftable: one click to farm what it takes instead
      // (its rarest version); its recipe to pick another.
      item.craftable ? h('div', { class: 'rc-farm-switch' },
        h('button', {
          type: 'button', class: 'btn xs', title: t('recap.farm.craft.title'),
          onclick: () => farmAction('farm_craft_item', { name: item.name }),
        }, t('recap.farm.craft')),
        h('button', {
          type: 'button', class: 'rc-link', title: t('recap.farm.recipe.title'),
          onclick: () => openRecipeOf(item),
        }, t('recap.farm.recipe'))) : null,
      h('div', { class: 'rc-farm-counts' },
        numberField('have', t('recap.farm.have')), h('span', { class: 'rc-farm-sep', text: '/' }), numberField('target', t('recap.farm.target'))),
      eyeButton('item', item.name, item.hidden, I18N.item(item.name)),
      h('button', {
        type: 'button', class: 'rc-farm-del', title: t('recap.farm.remove.title'), 'aria-label': t('recap.farm.remove.aria', { name: I18N.item(item.name) }),
        onclick: () => removeFarmItem(item.name),
      }, TRASH()));
  }));
}

/** "Recette" on an item of the list: picked in the field above, its recipe shown. */
function openRecipeOf(item) {
  Object.assign(farmPick, { query: '', results: [], index: 0, target: '' });
  document.getElementById('main').scrollTo({ top: 0, behavior: 'smooth' });
  chooseItem({ name: item.name, icon: item.icon });
}

/** The suggestions under the item field, redrawn alone (typing keeps going). */
function drawSuggest() {
  const list = document.getElementById('farm-suggest');
  const input = document.getElementById('farm-item');
  if (!list || !input) return;
  const { results } = farmPick;
  list.hidden = !results.length;
  input.setAttribute('aria-expanded', String(results.length > 0));
  const query = fold(farmPick.query.trim());
  list.replaceChildren(...results.map((item, i) => {
    const shown = shownName(item);
    const at = query ? fold(shown).indexOf(query) : -1;
    const name = at < 0 ? [shown]
      : [shown.slice(0, at), h('mark', { text: shown.slice(at, at + query.length) }), shown.slice(at + query.length)];
    const already = state.farm.items.some((f) => f.name === item.name);
    return h('li', {
      role: 'option', class: i === farmPick.index ? 'on' : null, 'aria-selected': String(i === farmPick.index),
      // Before the field loses focus (the click would otherwise land on a redrawn page).
      onmousedown: (e) => { e.preventDefault(); chooseItem(item); },
    },
    h('span', { class: 'rc-farm-suggest-item' }, itemIcon(item, 24), h('span', { class: 'rc-suggest-name' }, ...name)),
    already ? h('span', { class: 'rc-suggest-count', text: t('recap.farm.inList') }) : null);
  }));
}

/** An item's name in the app's language (the search gives it; else the names table). */
const shownName = (item) => item.shownName || I18N.item(item.name);

async function searchItems(query) {
  farmPick.query = query;
  const seq = ++searchSeq;
  const results = query.trim() ? await invoke('search_items', { query }) : [];
  if (seq !== searchSeq) return; // a later keystroke already asked
  farmPick.results = results;
  farmPick.index = 0;
  drawSuggest();
}

async function chooseItem(item) {
  farmPick.chosen = item;
  farmPick.results = [];
  farmPick.variants = [];
  farmPick.plan = { items: [], steps: [] };
  farmPick.owned = new Set();
  farmPick.already = new Map();
  state.farmError = null;
  document.querySelector('.rc-head-text .error')?.remove();
  const input = document.getElementById('farm-item');
  if (input) input.value = shownName(item);
  drawSuggest();
  drawRecipe();
  const variants = await invoke('item_recipes', { name: item.name });
  if (farmPick.chosen !== item) return; // another item was chosen meanwhile
  farmPick.variants = variants;
  // The rarest version that has a recipe: what one usually crafts.
  const craftable = variants.filter((v) => v.craftable);
  farmPick.variantId = craftable.length ? craftable[craftable.length - 1].id : null;
  const listed = state.farm.items.find((f) => f.name === item.name);
  if (!farmPick.target) farmPick.target = variants.length ? '1' : listed ? String(listed.target) : '';
  const quantity = document.getElementById('farm-target');
  if (quantity) quantity.value = farmPick.target;
  await refreshPlan();
  quantity?.focus();
  quantity?.select();
}

const pickedVariant = () => farmPick.variants.find((v) => v.id === farmPick.variantId) || null;
const pickedQuantity = () => Math.max(1, Math.floor(Number(farmPick.target)) || 1);
/** How many of a resource the user said they have already. */
const alreadyOf = (item) => Math.min(item.quantity, farmPick.already.get(item.id) || 0);
/** The resources still to farm, with what's left of each. */
const leftToFarm = () => farmPick.plan.items.filter((item) => alreadyOf(item) < item.quantity);

/** What the picked version takes, for the quantity typed, minus the steps no longer needed. */
async function refreshPlan() {
  const seq = ++planSeq;
  const variant = pickedVariant();
  const plan = variant?.craftable
    ? await invoke('craft_plan', { id: variant.id, quantity: pickedQuantity(), decompose: farmPick.decompose, owned: [...farmPick.owned] })
    : { items: [], steps: [] };
  if (seq !== planSeq) return;
  farmPick.plan = plan;
  drawRecipe();
}

/** A step to craft clicked: no longer needed (already had), or needed again. */
function toggleOwned(id) {
  if (farmPick.owned.has(id)) farmPick.owned.delete(id);
  else farmPick.owned.add(id);
  refreshPlan();
}

/** The item being crafted, then the steps on the way: each can be marked "plus besoin". */
function stepChip(item) {
  const { label, color } = rarityOf(item.rarity);
  return h('li', {}, h('button', {
    type: 'button',
    class: `rc-loot-item rc-recipe-item${item.owned ? ' owned' : ''}`,
    style: { '--rarity': color },
    'aria-pressed': String(item.owned),
    title: `${fmt(item.quantity)} × ${I18N.item(item.name)} · ${label} — ${item.owned ? t('recap.step.owned') : t('recap.step.need')}`,
    onclick: () => toggleOwned(item.id),
  },
  itemIcon(item),
  h('span', { class: 'rc-loot-qty num', text: `${fmt(item.quantity)}×` }),
  h('span', { class: 'rc-loot-name', text: I18N.item(item.name) }),
  h('span', { class: `rc-owned-mark${item.owned ? '' : ' off'}`, text: item.owned ? t('recap.step.ownedMark') : t('recap.step.needMark') })));
}

/** A resource: what it takes, and a field for how many are already had. */
function resourceRow(item) {
  const { label, color } = rarityOf(item.rarity);
  const already = alreadyOf(item);
  const left = item.quantity - already;
  const leftText = (n) => (n > 0 ? t('recap.res.left', { n: fmt(n) }) : t('common.ok'));
  return h('li', { class: `rc-res${left <= 0 ? ' owned' : ''}`, style: { '--rarity': color }, title: `${I18N.item(item.name)} · ${label}` },
    itemIcon(item),
    h('span', { class: 'rc-res-name', text: I18N.item(item.name) }),
    h('span', { class: 'rc-res-need num', text: `${fmt(item.quantity)}×` }),
    h('label', { class: 'rc-res-have' }, t('recap.res.already'),
      h('input', {
        type: 'number', min: '0', step: '1', class: 'input sm', value: already ? String(already) : '', placeholder: '0',
        'aria-label': t('recap.res.alreadyAria', { name: I18N.item(item.name) }),
        oninput: (e) => {
          const n = Math.max(0, Math.floor(Number(e.target.value)) || 0);
          farmPick.already.set(item.id, n);
          // Only this row and the button change: the field keeps the focus.
          const row = e.target.closest('.rc-res');
          const rest = item.quantity - Math.min(n, item.quantity);
          row.classList.toggle('owned', rest <= 0);
          row.querySelector('.rc-res-left').textContent = leftText(rest);
          drawRecipeButton();
        },
      })),
    h('span', { class: 'rc-res-left num', text: leftText(left) }));
}

/** The main button, under the resources: how many are left to farm. */
function drawRecipeButton() {
  const button = document.getElementById('farm-add-goal');
  if (!button) return;
  const toFarm = leftToFarm();
  const variant = pickedVariant();
  button.disabled = !toFarm.length;
  button.textContent = toFarm.length
    ? tn('recap.recipe.farm', toFarm.length, { qty: fmt(pickedQuantity()), name: shownName(farmPick.chosen), rarity: rarityOf(variant.rarity).label })
    : t('recap.recipe.all');
}

/**
 * Under the field, for an item that has a recipe: its rarities to pick from,
 * the "break down" box, then what to craft (the item, the steps on the way)
 * and the resources to farm, with how many are already had. Redrawn alone.
 */
function drawRecipe() {
  const box = document.getElementById('farm-recipe');
  if (!box) return;
  const { chosen, variants, plan } = farmPick;
  const variant = pickedVariant();
  if (!chosen || !variants.length) {
    box.replaceChildren();
    return;
  }
  const rarity = variant ? rarityOf(variant.rarity) : null;
  const head = h('div', { class: 'rc-recipe-head' },
    h('span', { class: 'cap', text: t('recap.recipe.rarity') }),
    h('div', { class: 'rc-rarities', role: 'radiogroup', 'aria-label': t('recap.recipe.rarity') }, variants.map((v) => {
      const { label, color } = rarityOf(v.rarity);
      const on = v.id === farmPick.variantId;
      return h('button', {
        type: 'button', role: 'radio', 'aria-checked': String(on), class: `rc-rarity${on ? ' on' : ''}${v.craftable ? '' : ' drop'}`,
        style: { '--rarity': color }, title: `${t('recap.level', { rarity: label, level: v.level })}${v.craftable ? '' : t('recap.recipe.noRecipeTag')}`,
        onclick: () => { farmPick.variantId = v.id; refreshPlan(); },
      }, h('span', { class: 'rc-rarity-dot' }), label);
    })),
    variant?.craftable ? h('label', { class: 'rc-recipe-opt' },
      h('input', {
        type: 'checkbox', checked: farmPick.decompose,
        onchange: (e) => { farmPick.decompose = e.target.checked; refreshPlan(); },
      }),
      t('recap.recipe.decompose')) : null);

  if (!variant?.craftable) {
    box.replaceChildren(h('section', { class: 'rc-recipe', 'aria-label': t('recap.recipe.versions', { name: shownName(chosen) }) }, head,
      h('p', { class: 'rc-recipe-none', text: variant
        ? t('recap.recipe.none', { rarity: rarity.label })
        : t('recap.recipe.pick') })));
    return;
  }
  // The item itself first, then the crafted steps on the way.
  const final = { id: variant.id, name: chosen.name, icon: chosen.icon, rarity: variant.rarity, quantity: pickedQuantity() };
  box.replaceChildren(h('section', { class: 'rc-recipe', 'aria-label': t('recap.recipe.aria', { name: shownName(chosen) }) }, head,
    h('p', { class: 'rc-recipe-sub cap' }, t('recap.farm.toCraft'), h('span', { class: 'cap-note', text: plan.steps.length ? t('recap.recipe.clickOwned') : '' })),
    h('ul', { class: 'rc-loot-items rc-recipe-items' },
      h('li', {}, h('div', { class: 'rc-loot-item rc-recipe-item final', style: { '--rarity': rarity.color }, title: `${shownName(chosen)} · ${rarity.label}` },
        itemIcon(final),
        h('span', { class: 'rc-loot-qty num', text: `${fmt(final.quantity)}×` }),
        h('span', { class: 'rc-loot-name', text: shownName(chosen) }),
        h('span', { class: 'rc-final-mark', text: rarity.label }))),
      plan.steps.map(stepChip)),
    h('p', { class: 'rc-recipe-sub cap' }, farmPick.decompose ? t('recap.recipe.resources') : t('recap.recipe.ingredients'),
      h('span', { class: 'cap-note', text: t('recap.recipe.haveHint') })),
    plan.items.length ? h('ul', { class: 'rc-res-list' }, plan.items.map(resourceRow)) : h('p', { class: 'rc-loot-hint', text: t('recap.recipe.nothing') }),
    h('div', { class: 'rc-recipe-actions' },
      h('button', { type: 'button', class: 'btn sm primary', id: 'farm-add-goal', onclick: addRecipe }),
      h('button', {
        type: 'button', class: 'rc-link', title: t('recap.recipe.asIs.title'),
        onclick: addFarmItem,
      }, t('recap.recipe.asIs')))));
  drawRecipeButton();
}

/** The item to craft becomes a goal: its resources left to farm join the list. */
async function addRecipe() {
  const { chosen } = farmPick;
  const variant = pickedVariant();
  const toFarm = leftToFarm();
  if (!chosen || !variant?.craftable || !toFarm.length) return;
  const quantity = pickedQuantity();
  const label = `${quantity > 1 ? `${quantity} × ` : ''}${chosen.name} (${RARITY_FR[variant.rarity] ?? variant.rarity})`;
  try {
    await invoke('farm_add_goal', {
      label,
      name: chosen.name,
      rarity: variant.rarity,
      quantity,
      items: toFarm.map((item) => ({ name: item.name, quantity: item.quantity, have: alreadyOf(item) })),
    });
    state.farmError = null;
    resetPick();
  } catch (err) {
    state.farmError = I18N.error(err);
  }
  await load(true);
  document.getElementById('farm-item')?.focus();
}

/** A list action of the app's, then the list redrawn. */
async function farmAction(command, args) {
  try {
    await invoke(command, args);
    state.farmError = null;
  } catch (err) {
    state.farmError = I18N.error(err);
  }
  load(true);
}

async function removeGoal(id) {
  try {
    await invoke('farm_remove_goal', { id });
    state.farmError = null;
  } catch (err) {
    state.farmError = I18N.error(err);
  }
  load(true);
}

/** The items to craft, above the resources: how far each is, what it takes (unfolded), "plus besoin". */
/** Wakfu's level brackets: 1-20, then 15 levels each (216-230…). */
function bracketOf(level) {
  if (!level) return null;
  if (level <= 20) return '1-20';
  const low = Math.floor((level - 6) / 15) * 15 + 6;
  return `${low}-${low + 14}`;
}

/** "Niv. 230 · tranche 216-230 · Zenith": what's known of an imported build. */
function buildMeta(build) {
  return [build.level ? t('recap.build.level', { n: build.level }) : null, build.level ? t('recap.build.bracket', { range: bracketOf(build.level) }) : null, build.site || null]
    .filter(Boolean).join(' · ');
}

/** Builds folded by a click on their head, kept from one opening to the next. */
const closedBuilds = new Set((() => { try { return JSON.parse(localStorage.getItem('farm.closedBuilds')) || []; } catch { return []; } })());

function toggleBuild(url) {
  if (closedBuilds.has(url)) closedBuilds.delete(url);
  else closedBuilds.add(url);
  try { localStorage.setItem('farm.closedBuilds', JSON.stringify([...closedBuilds])); } catch { /* private mode */ }
  render(true);
}

/** An imported build: its name, level, bracket and site, its link, and what came from it. */
function renderBuild(build) {
  const goals = (state.farm.goals || []).filter((goal) => goal.build === build.url);
  const alone = state.farm.items.filter((item) => item.build === build.url && !item.goalIds?.length);
  const done = build.completion >= 1;
  const closed = closedBuilds.has(build.url);
  const count = goals.length + alone.length;
  return h('section', {
    class: `rc-build${done ? ' done' : ''}${closed ? ' closed' : ''}${build.hidden ? ' is-hidden' : ''}`,
    'aria-label': `${t('recap.build')} ${build.name}`,
  },
    h('div', {
      class: 'rc-build-head', role: 'button', tabindex: '0', 'aria-expanded': String(!closed),
      title: closed ? t('recap.build.expand') : t('recap.build.collapse'),
      // The head folds the build; its buttons do their own thing.
      onclick: (e) => { if (!e.target.closest('button')) toggleBuild(build.url); },
      onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); toggleBuild(build.url); } },
    },
      h('span', { class: 'rc-goal-chevron', 'aria-hidden': 'true', text: '▸' }),
      h('div', { class: 'rc-build-text' },
        h('span', { class: 'cap' }, t('recap.build'), build.hidden ? h('span', { class: 'rc-hidden-tag', text: t('recap.build.hiddenTag') }) : null),
        h('strong', { class: 'rc-build-name', text: build.name || t('recap.build.unnamed') }),
        h('span', { class: 'rc-build-meta', text: [buildMeta(build), closed ? tn('recap.farm.count', count) : null].filter(Boolean).join(' · ') })),
      h('span', { class: 'rc-build-pct num', text: done ? t('recap.build.complete') : pct(build.completion * 100) }),
      h('div', { class: 'rc-farm-switch' },
        eyeButton('build', build.url, build.hidden, t('recap.eye.build', { name: build.name })),
        h('button', {
          type: 'button', class: 'btn xs', title: t('recap.build.resync.title'),
          onclick: () => resyncBuild(build),
        }, t('recap.build.resync')),
        h('button', {
          type: 'button', class: 'btn xs', title: t('recap.build.link.title'),
          onclick: () => invoke('open_build_link', { url: build.url }).catch((err) => { state.farmError = I18N.error(err); render(true); }),
        }, t('recap.build.link')),
        h('button', {
          type: 'button', class: 'btn xs', title: t('recap.build.remove.title'),
          onclick: () => farmAction('farm_remove_build', { url: build.url }),
        }, t('recap.noLongerNeeded')))),
    h('div', { class: 'rc-farm-track big' }, h('span', { style: { width: `${build.completion * 100}%` } })),
    closed ? null : h('div', { class: 'rc-drop-zone', 'data-drop-build': build.url },
      renderGoals(goals),
      farmRows(alone, { drag: true }),
      count ? null : h('p', { class: 'rc-drop-hint', text: t('recap.build.dropHint') })));
}

/** Goals (items to craft): draggable, foldable to show their resources, hideable. */
function renderGoals(goals) {
  return h('ul', { class: 'rc-goal-list', 'data-list': 'goal' }, goals.map((goal) => {
      const { color, label } = rarityOf(goal.rarity);
      const done = goal.completion >= 1;
      const open = state.openGoals.has(goal.id);
      const ready = goal.resources.filter((r) => r.have >= r.need).length;
      const name = goalLabel(goal);
      return h('li', {
        class: `rc-goal${done ? ' done' : ''}${open ? ' open' : ''}${goal.hidden ? ' is-hidden' : ''}`,
        style: { '--rarity': color }, 'data-drag-kind': 'goal', 'data-key': String(goal.id),
      },
        h('div', { class: 'rc-goal-head' },
          h('span', { class: 'rc-grip', 'aria-hidden': 'true', title: t('recap.drag') }),
          h('button', {
            type: 'button', class: 'rc-goal-fold', 'aria-expanded': String(open),
            'aria-label': t(open ? 'recap.goal.collapse' : 'recap.goal.expand', { name }), title: `${name} · ${label}`,
            onclick: () => {
              if (open) state.openGoals.delete(goal.id);
              else state.openGoals.add(goal.id);
              render(true);
            },
          },
          h('span', { class: 'rc-goal-chevron', 'aria-hidden': 'true', text: '▸' }),
          itemIcon(goal, 40),
          h('div', { class: 'rc-farm-body' },
            h('div', { class: 'rc-farm-line' },
              h('span', { class: 'rc-farm-name', text: name }),
              h('span', { class: 'rc-farm-pct num', text: done ? t('recap.goal.ready') : pct(goal.completion * 100) })),
            h('div', { class: 'rc-farm-track big' }, h('span', { style: { width: `${goal.completion * 100}%` } })),
            h('span', { class: 'rc-farm-for', text: tn('recap.goal.gathered', goal.resources.length, { ready }) }))),
          h('div', { class: 'rc-farm-switch' },
            eyeButton('goal', String(goal.id), goal.hidden, name),
            h('button', {
              type: 'button', class: 'btn xs', title: t('recap.goal.toItem.title'),
              onclick: () => farmAction('farm_goal_to_item', { id: goal.id }),
            }, t('recap.goal.toItem')),
            h('button', {
              type: 'button', class: 'btn xs', title: t('recap.goal.remove.title'),
              onclick: () => removeGoal(goal.id),
            }, t('recap.noLongerNeeded')))),
        open ? h('ul', { class: 'rc-goal-res' }, goal.resources.map((res) => {
          const r = Math.min(1, res.have / res.need);
          return h('li', { class: `rc-goal-res-item${r >= 1 ? ' done' : ''}` },
            itemIcon(res, 28),
            h('span', { class: 'rc-res-name', text: res.version ? `${I18N.item(res.name)} (${rarityNamed(res.version)})` : I18N.item(res.name) }),
            h('div', { class: 'rc-farm-track' }, h('span', { style: { width: `${r * 100}%` } })),
            h('input', {
              type: 'number', min: '0', step: '1', class: 'input sm rc-farm-num', value: String(res.have),
              'aria-label': `${t('recap.farm.have')} · ${I18N.item(res.name)}`, title: t('recap.goal.have.title'),
              onchange: (e) => updateFarmItem(res.name, 'have', e.target.value),
              onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
            }),
            h('span', { class: 'rc-goal-need num', text: `/ ${fmt(res.need)}` }));
        })) : null);
    }));
}

// ── Drag and drop in the farm list ───────────────────────────────────────────

/**
 * A goal or an item farmed as such, grabbed: a copy of its row follows the
 * pointer while a gap shows where it will land — in a build or out of any —
 * the rows around sliding out of its way. Dropped, the app moves it.
 */
const dragState = { active: false, pending: null, justDropped: false };
const DRAG_START_PX = 6;
const FLIP_MS = 180;

/** Moves rows (or the gap), each sliding from where it was. */
function flip(mutate) {
  const main = document.getElementById('main');
  const rows = [...main.querySelectorAll('[data-drag-kind]')];
  const before = new Map(rows.map((row) => [row, row.getBoundingClientRect()]));
  mutate();
  for (const row of rows) {
    const from = before.get(row);
    const to = row.getBoundingClientRect();
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    if (!dx && !dy) continue;
    row.style.transition = 'none';
    row.style.transform = `translate(${dx}px, ${dy}px)`;
    requestAnimationFrame(() => {
      row.style.transition = `transform ${FLIP_MS}ms cubic-bezier(.2, .7, .3, 1)`;
      row.style.transform = '';
    });
  }
}

function onDragDown(e) {
  if (e.button !== 0) return;
  const row = e.target.closest('[data-drag-kind]');
  // Fields and buttons of the row keep their own use.
  if (!row || e.target.closest('input, .btn, .rc-link, .rc-eye, .rc-farm-del, .rc-goal-res')) return;
  dragState.pending = { row, x: e.clientX, y: e.clientY };
  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', onDragUp, { once: true });
}

function startDrag() {
  const { row, x, y } = dragState.pending;
  const rect = row.getBoundingClientRect();
  const ghost = row.cloneNode(true);
  ghost.classList.add('rc-drag-ghost');
  Object.assign(ghost.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px` });
  document.body.append(ghost);
  row.classList.add('rc-drag-gap');
  document.getElementById('main').classList.add('rc-dragging');
  Object.assign(dragState, {
    active: true, row, ghost, rect, kind: row.dataset.dragKind, key: row.dataset.key,
    offset: { x: x - rect.left, y: y - rect.top },
    from: { zone: row.closest('[data-drop-build]'), next: row.nextElementSibling },
  });
}

function onDragMove(e) {
  if (!dragState.active) {
    const p = dragState.pending;
    if (!p || Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_START_PX) return;
    startDrag();
  }
  e.preventDefault();
  const { ghost, rect, offset, row, kind } = dragState;
  // The row follows the pointer, a little tilted.
  const dx = e.clientX - offset.x - rect.left;
  const dy = e.clientY - offset.y - rect.top;
  const tilt = Math.max(-2, Math.min(2, (e.movementX || 0) * 0.15));
  ghost.style.transform = `translate(${dx}px, ${dy}px) rotate(${tilt}deg) scale(1.02)`;

  // Near the top or bottom of the page: it scrolls.
  const main = document.getElementById('main');
  const box = main.getBoundingClientRect();
  if (e.clientY < box.top + 60) main.scrollBy(0, -14);
  else if (e.clientY > box.bottom - 60) main.scrollBy(0, 14);

  // The zone under the pointer, and where in its list the gap goes.
  const zone = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-drop-build]');
  main.querySelectorAll('.rc-drop-zone.over').forEach((z) => { if (z !== zone) z.classList.remove('over'); });
  const list = zone?.querySelector(`[data-list="${kind}"]`);
  if (!list) return;
  zone.classList.add('over');
  const others = [...list.children].filter((child) => child !== row && child.dataset.dragKind);
  const next = others.find((child) => {
    const r = child.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2;
  }) || null;
  if (row.parentElement === list && row.nextElementSibling === next) return;
  flip(() => list.insertBefore(row, next));
}

function onDragUp() {
  window.removeEventListener('pointermove', onDragMove);
  dragState.pending = null;
  if (!dragState.active) return;
  const { row, ghost, kind, key, from } = dragState;
  const main = document.getElementById('main');
  main.classList.remove('rc-dragging');
  main.querySelectorAll('.rc-drop-zone.over').forEach((z) => z.classList.remove('over'));
  // The copy settles into the gap, then the row is back.
  const to = row.getBoundingClientRect();
  const r = dragState.rect;
  ghost.style.transition = `transform ${FLIP_MS}ms cubic-bezier(.2, .7, .3, 1), box-shadow ${FLIP_MS}ms`;
  ghost.style.transform = `translate(${to.left - r.left}px, ${to.top - r.top}px)`;
  ghost.classList.add('settling');
  const zone = row.closest('[data-drop-build]');
  const next = row.nextElementSibling?.dataset.dragKind ? row.nextElementSibling : null;
  const moved = zone !== from.zone || row.nextElementSibling !== from.next;
  setTimeout(() => {
    ghost.remove();
    row.classList.remove('rc-drag-gap');
    dragState.active = false;
    // The click that ends a drag doesn't fold or open anything.
    dragState.justDropped = true;
    setTimeout(() => { dragState.justDropped = false; }, 0);
    if (moved) {
      farmAction('farm_move', { kind, key, build: zone?.dataset.dropBuild || null, before: next?.dataset.key || null });
    } else if (state.pendingRender) {
      render();
    }
  }, FLIP_MS);
}

document.getElementById('main').addEventListener('pointerdown', onDragDown);
document.getElementById('main').addEventListener('click', (e) => {
  if (dragState.justDropped) { e.stopPropagation(); e.preventDefault(); }
}, true);

// ── Importing a build from a builder's link ──────────────────────────────────

/**
 * The link field, then the build read: its equipment to tick, each to craft
 * (its resources) or to farm as such. A build already in the list (same
 * link, whatever its form) is synced: the choices made last time come back,
 * what's new in it is flagged, what left it is listed, and validating
 * replaces what came from it. Kept while the page redraws.
 */
const buildImport = { link: '', loading: false, error: null, build: null };

/** What a build of the list held last time: its goals and its items farmed as such. */
function previousOf(url) {
  return {
    goals: (state.farm.goals || []).filter((goal) => goal.build === url),
    items: state.farm.items.filter((item) => item.build === url && !item.goalIds?.length),
  };
}

/** Ticks and modes: as last time for a known build, everything otherwise. */
function prefill(build) {
  const known = (state.farm.builds || []).find((b) => b.url === build.url);
  build.known = !!known;
  build.removed = [];
  for (const item of build.items) {
    item.checked = item.known;
    item.mode = item.craftable ? 'craft' : 'item';
    item.isNew = false;
  }
  if (!known) return;
  const before = previousOf(build.url);
  for (const item of build.items.filter((i) => i.known)) {
    const crafted = before.goals.some((g) => g.name === item.name && g.rarity === item.rarity);
    const farmed = before.items.some((f) => f.name === item.name);
    if (crafted && item.craftable) item.mode = 'craft';
    else if (farmed) item.mode = 'item';
    else if (known.skipped?.includes(item.id)) item.checked = false;
    else item.isNew = true;
  }
  // What the list has from it that the build no longer holds.
  build.removed = [
    ...before.goals.filter((g) => !build.items.some((i) => i.name === g.name && i.rarity === g.rarity)).map(goalLabel),
    ...before.items.filter((f) => !build.items.some((i) => i.name === f.name)).map((f) => I18N.item(f.name)),
  ];
}

function drawImport() {
  const box = document.getElementById('farm-import');
  if (!box) return;
  const { build } = buildImport;
  const field = h('input', {
    type: 'url', class: 'input sm', id: 'farm-import-link', value: buildImport.link, spellcheck: 'false', autocomplete: 'off',
    placeholder: t('recap.import.placeholder'), 'aria-label': t('recap.import.aria'),
    oninput: (e) => { buildImport.link = e.target.value; },
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); importBuild(); } },
  });
  const head = h('div', { class: 'rc-import-head' },
    h('span', { class: 'cap', text: t('recap.import.title') }),
    h('div', { class: 'rc-farm-add' },
      h('div', { class: 'rc-farm-pick' }, field),
      h('button', { type: 'button', class: 'btn sm', disabled: buildImport.loading, onclick: () => importBuild() }, buildImport.loading ? t('recap.import.loading') : t('recap.import.go'))),
    buildImport.error ? h('p', { class: 'error', role: 'alert', text: buildImport.error }) : null);
  if (!build) {
    box.replaceChildren(h('section', { class: 'rc-import' }, head));
    return;
  }
  const picked = build.items.filter((item) => item.checked && item.known);
  const rows = build.items.map((item) => {
    const { label, color } = rarityOf(item.rarity);
    // In the list from elsewhere (a known build's own items are its).
    const listed = !build.known && ((state.farm.goals || []).some((g) => g.name === item.name && g.rarity === item.rarity)
      || state.farm.items.some((f) => f.name === item.name && !f.goalIds?.length));
    const modes = item.craftable
      ? h('div', { class: 'segmented rc-import-mode', role: 'radiogroup', 'aria-label': t('recap.import.for', { name: I18N.item(item.name) }) },
        [['craft', t('recap.import.craft')], ['item', t('recap.import.item')]].map(([mode, text]) => h('button', {
          type: 'button', role: 'radio', 'aria-checked': String(item.mode === mode),
          onclick: () => { item.mode = mode; drawImport(); },
        }, text)))
      : h('span', { class: 'rc-import-drop', text: item.known ? t('recap.import.noRecipe') : '' });
    return h('li', { class: `rc-import-item${item.checked ? '' : ' off'}${item.known ? '' : ' unknown'}`, style: { '--rarity': color } },
      h('input', {
        type: 'checkbox', checked: item.checked && item.known, disabled: !item.known,
        'aria-label': t('recap.import.pick', { name: item.name ? I18N.item(item.name) : t('recap.import.itemN', { id: item.id }) }),
        onchange: (e) => { item.checked = e.target.checked; drawImport(); },
      }),
      itemIcon(item, 32),
      h('div', { class: 'rc-import-text' },
        h('span', { class: 'rc-import-name' },
          h('span', { class: 'rc-import-label', text: item.known ? `${item.count > 1 ? `${item.count} × ` : ''}${I18N.item(item.name)}` : t('recap.import.unknownItem', { id: item.id }) }),
          // Outside the label: a long name doesn't cut it off.
          item.isNew ? h('span', { class: 'rc-new-tag', text: t('nav.recapNew') }) : null),
        h('span', { class: 'rc-import-meta', text: item.known
          ? `${t('recap.level', { rarity: label, level: item.level })}${listed ? t('recap.import.listed') : ''}`
          : build.packReady === false ? t('recap.import.waitPack')
            : t('recap.import.unknown') })),
      item.known ? modes : null);
  });
  const count = tn('recap.farm.count', picked.length);
  box.replaceChildren(h('section', { class: `rc-import${build.known ? ' resync' : ''}` }, head,
    h('div', { class: 'rc-import-build' },
      build.known ? h('span', { class: 'rc-resync-tag', text: t('recap.import.resync') }) : null,
      h('strong', { text: build.name || t('recap.build.unnamed') }),
      h('span', { class: 'rc-import-meta', text: ` · ${[buildMeta(build), tn('recap.import.gear', build.items.length)].filter(Boolean).join(' · ')}` }),
      h('div', { class: 'rc-import-tools' },
        h('button', { type: 'button', class: 'rc-link', onclick: () => { build.items.forEach((i) => { i.checked = true; }); drawImport(); } }, t('recap.import.all')),
        h('button', { type: 'button', class: 'rc-link', onclick: () => { build.items.forEach((i) => { i.checked = false; }); drawImport(); } }, t('recap.import.none')))),
    build.packReady === false ? h('p', { class: 'rc-import-note removed', text: t('recap.import.packNote') }) : null,
    build.known ? h('p', { class: 'rc-import-note', text: t('recap.import.knownNote') }) : null,
    build.removed?.length ? h('p', { class: 'rc-import-note removed', text: t('recap.import.removed', { names: build.removed.join(', ') }) }) : null,
    h('ul', { class: 'rc-import-list' }, rows),
    h('div', { class: 'rc-recipe-actions' },
      h('button', { type: 'button', class: 'btn sm primary', disabled: !picked.length, onclick: addImported },
        !picked.length ? t('recap.import.tick')
          : build.known ? t('recap.import.update', { count }) : t('recap.import.add', { count })),
      h('button', { type: 'button', class: 'rc-link', onclick: () => { buildImport.build = null; buildImport.error = null; drawImport(); } }, t('recap.import.close')))));
}

async function importBuild(link = null) {
  const url = (link || document.getElementById('farm-import-link')?.value || buildImport.link).trim();
  if (!url || buildImport.loading) return;
  Object.assign(buildImport, { link: url, loading: true, error: null, build: null });
  drawImport();
  try {
    const build = await invoke('import_build', { url });
    prefill(build);
    buildImport.build = build;
    // The canonical link, as the list knows it.
    buildImport.link = build.url;
  } catch (err) {
    buildImport.error = I18N.error(err);
  }
  buildImport.loading = false;
  drawImport();
}

/** "Resynchroniser" on a build of the list: read again, its import opened. */
function resyncBuild(build) {
  document.getElementById('farm-import')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  importBuild(build.url);
}

async function addImported() {
  const { build } = buildImport;
  if (!build) return;
  const items = build.items.filter((item) => item.checked && item.known)
    .map((item) => ({ id: item.id, mode: item.mode, quantity: item.count }));
  // Left unticked: unticked again at the next sync.
  const skipped = build.items.filter((item) => item.known && !item.checked).map((item) => item.id);
  try {
    await invoke('farm_import', { items, build: { url: build.url, name: build.name, site: build.site, level: build.level, skipped } });
    Object.assign(buildImport, { link: '', build: null, error: null });
    state.farmError = null;
  } catch (err) {
    buildImport.error = I18N.error(err);
  }
  await load(true);
}

function resetPick() {
  Object.assign(farmPick, {
    query: '', results: [], index: 0, chosen: null, target: '',
    variants: [], variantId: null, plan: { items: [], steps: [] }, owned: new Set(), already: new Map(),
  });
}

async function addFarmItem() {
  const typed = document.getElementById('farm-item')?.value.trim() || '';
  // An item picked from the list, else exactly what was typed if the pack knows it.
  let name = farmPick.chosen?.name;
  if (!name && typed) {
    const found = await invoke('search_items', { query: typed });
    name = found.find((item) => fold(shownName(item)) === fold(typed) || fold(item.name) === fold(typed))?.name;
  }
  const target = Math.floor(Number(document.getElementById('farm-target')?.value || farmPick.target));
  if (!name) { state.farmError = t('recap.farm.err.pick'); render(true); return; }
  if (!(target >= 1)) { state.farmError = t('recap.farm.err.qty'); render(true); document.getElementById('farm-target')?.focus(); return; }
  try {
    await invoke('farm_add', { name, target });
    state.farmError = null;
    resetPick();
  } catch (err) {
    state.farmError = I18N.error(err);
  }
  await load(true);
  document.getElementById('farm-item')?.focus();
}

async function updateFarmItem(name, key, value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 0) { load(true); return; }
  try {
    await invoke('farm_update', { name, target: key === 'target' ? n : null, have: key === 'have' ? n : null });
    state.farmError = null;
  } catch (err) {
    state.farmError = I18N.error(err);
  }
  load(true);
}

async function removeFarmItem(name) {
  try {
    await invoke('farm_remove', { name });
    state.farmError = null;
  } catch (err) {
    state.farmError = I18N.error(err);
  }
  load(true);
}

/** Chooses the foe whose damage alone is shown (damage tabs only). */
function targetPicker(fight, canTarget) {
  if (!canTarget || fight.foes.length < 2) return null;
  const select = h('select', {
    class: 'input sm rc-target', 'aria-label': t('recap.target.aria'),
    onchange: () => { state.target = select.value || null; state.hover = 0; render(); },
  }, h('option', { value: '', text: t('recap.target.all') }),
    fight.foes.map((foe) => h('option', { value: foe, text: foe, selected: foe === state.target })));
  return select;
}

/** Keeps the fight after the app quits (the bin, in the list, removes it). */
function saveButton(fight) {
  if (fight.saved) {
    return h('span', {
      class: 'rc-save done',
      title: t('recap.save.doneTitle'),
    }, SAVED(), t('recap.saved'));
  }
  return h('button', {
    type: 'button',
    class: 'btn xs rc-save',
    // Still there while the fight goes on, so it never moves.
    disabled: fight.live,
    title: fight.live ? t('recap.save.live') : t('recap.save.title'),
    onclick: () => saveFight(fight.id),
  }, SAVE(), t('recap.save'));
}

/** The measure whose spells a tab shows: its own, damage on "Subis". */
const modeOf = (tab) => (MODES[tab.key] ? tab.key : 'dmg');

/** What a player not among the heroes is: one of the user's own (XP earned), or another player. */
const untrackedLabel = (fighter) => (fighter.local ? t('recap.untracked.own') : t('recap.untracked'));

/** The class line: deduced classes say so. */
function classLine(fighter) {
  const label = classLabel(fighter.class);
  if (!label) return t('heroes.unknownClass');
  return fighter.classGuessed ? t('recap.classGuessed', { label }) : label;
}

function renderRow({ fighter, stats }, index, tab, teamTotal, max) {
  const untracked = !fighter.hero;
  const open = state.open === fighter.name;
  const value = stats[tab.key];
  const first = index === 0 && value > 0;
  const color = fighter.color;
  const avg = stats.turnCount ? value / stats.turnCount : 0;
  let sub = tn('recap.row.turns', stats.turnCount, { avg: fmt(avg) });
  const support = MODES[tab.key]?.kind ? stats.measures[tab.key] : null; // heals or armour
  if (tab.key === 'dmg' && stats.best) {
    sub += t('recap.row.dmgBest', { total: fmt(stats.best.total), turn: stats.best.number, casts: stats.casts, crit: pct(stats.critShare) });
  } else if (support?.best) {
    sub += t('recap.row.supportBest', { total: fmt(support.best.total), turn: support.best.number, count: support.spellRows.length, kind: t(MODES[tab.key].kind) });
  }

  // Not followed: the same ring, dashed.
  const avatar = h('span', {
    class: `rc-avatar${untracked ? ' untracked' : ''}`, 'aria-hidden': 'true',
    style: untracked ? { outlineColor: rgb(color) } : { boxShadow: `0 0 0 2px #182127, 0 0 0 4px ${rgb(color)}` },
  }, fighter.classIcon ? h('img', { src: `../${fighter.classIcon}`, alt: '' })
    : (classLabel(fighter.class) || fighter.name || '?').slice(0, 2));

  const li = h('li', { class: `rc-row${untracked ? ' untracked' : ''}${open ? ' open' : ''}`, style: open ? { borderColor: rgb(color) } : undefined },
    h('button', {
      type: 'button', class: 'rc-row-btn', 'aria-expanded': String(open),
      'aria-label': t('recap.nameValue', { name: `${fighter.name}${untracked ? ` (${untrackedLabel(fighter).toLowerCase()})` : ''}`, value: fmt(value) }),
      onclick: () => {
        state.open = open ? null : fighter.name;
        state.hover = 0;
        render();
      },
    },
    h('span', { class: 'rc-rank' }, first ? CROWN() : h('span', { class: 'num', text: String(index + 1) })),
    avatar,
    h('span', { class: 'rc-who' },
      h('span', { class: 'rc-who-name', text: fighter.name }),
      h('span', { class: 'rc-who-class' },
        classLine(fighter),
        untracked ? h('span', { class: `rc-tag${fighter.local ? ' local' : ''}`, text: untrackedLabel(fighter) }) : null)),
    h('span', { class: 'rc-measure' },
      h('span', { class: 'rc-measure-line' },
        h('span', { class: 'rc-track' }, h('span', { style: { width: `${((100 * value) / max).toFixed(1)}%`, background: rgb(color) } })),
        h('span', { class: 'num rc-value', text: fmt(value) }),
        h('span', { class: 'rc-share', text: pct(teamTotal ? (100 * value) / teamTotal : 0) })),
      h('span', { class: 'rc-sub', text: sub })),
    CHEVRON()));

  if (open) li.append(renderDetail(fighter, stats, modeOf(tab)));
  return li;
}

/** In a player's detail, when not among the heroes: says so, and offers to add them. */
function followBanner(fighter) {
  const text = t(fighter.local ? 'recap.follow.own' : 'recap.follow.other', { name: fighter.name });
  const button = h('button', {
    type: 'button',
    class: `btn sm${fighter.local ? ' primary' : ''}`,
    onclick: async () => {
      button.disabled = true;
      await invoke('follow_fighter', { characterName: fighter.name, class: fighter.class || null });
      load();
    },
  }, t('recap.follow.add'));
  return h('div', { class: `rc-follow${fighter.local ? ' local' : ''}` }, h('span', { text }), button);
}

function renderDetail(fighter, stats, mode) {
  const color = fighter.color;
  const detail = h('div', { class: 'rc-detail' });
  if (!fighter.hero) detail.append(followBanner(fighter));
  const m = MODES[mode];
  // A turn picked on the curve replaces the best turn.
  const chosen = state.turn ? fighter.turns[state.turn - 1] : null;
  const measure = chosen
    ? { ...stats.measures[mode], best: { turn: chosen, number: state.turn, total: turnTotal(chosen, mode), picked: true } }
    : stats.measures[mode];

  // Best turn, with each spell's damage (or heals) on hover.
  const bestSection = h('section', { 'aria-label': t('recap.bestTurn') });
  if (measure.best) {
    const tiles = tilesOf(measure.best.turn, mode);
    const tileTotal = (tile) => (tile.others ? sum(tile.others, (o) => o.amount) : spellTotal(tile.spell, mode));
    // Starts on the first spell that did something (a turn often opens on a buff).
    const hover = state.hover || Math.max(0, tiles.findIndex((tile) => tileTotal(tile) > 0));
    const tip = h('div', { class: 'rc-tip', 'aria-live': 'polite' });
    const showTip = (i) => {
      state.hover = i;
      const t = tipOf(tiles[i], mode);
      tip.replaceChildren(
        h('div', { class: 'rc-tip-top' }, h('span', { text: t.name }), h('span', { class: 'num', text: t.total })),
        h('span', { class: 'rc-tip-line', text: t.line }));
      buttons.forEach((b, j) => b.classList.toggle('on', j === i));
    };
    const buttons = tiles.map((tile, i) => spellTile(tile, color, 0, {
      tag: 'button',
      attrs: {
        type: 'button',
        'aria-label': tile.others ? t('recap.others') : I18N.spell(tile.spell.name) + (tile.spell.crit ? t('recap.critAria') : ''),
        onmouseenter: () => showTip(i),
        onfocus: () => showTip(i),
        onclick: () => showTip(i),
      },
    }));
    bestSection.append(
      h('div', { class: 'rc-sec-head' },
        h('span', { class: 'cap', text: measure.best.picked ? t('recap.turnN', { n: measure.best.number }) : t('recap.bestN', { label: t(m.best), n: measure.best.number }) }),
        h('span', { class: 'num', style: { color: rgb(color), fontSize: '16px' }, text: fmt(measure.best.total) })),
      tiles.length ? h('div', { class: 'rc-spells' }, buttons) : h('p', { class: 'rc-none', text: t('recap.noCast') }),
      tiles.length ? tip : null);
    if (tiles.length) showTip(Math.min(hover, tiles.length - 1));
  } else {
    bestSection.append(h('span', { class: 'cap', text: t(m.best) }),
      h('p', { class: 'rc-none', text: t(m.noTurn) }));
  }
  detail.append(bestSection);

  // The fight's spells.
  const rowsMax = Math.max(1, ...measure.spellRows.map((r) => r.total), measure.othersTotal);
  const spellSection = h('section', { 'aria-label': t(m.spells) },
    h('span', { class: 'cap', text: t(m.spells) }));
  if (!measure.spellRows.length && !measure.othersTotal) spellSection.append(h('p', { class: 'rc-none', text: t(m.noSpell) }));
  for (const row of measure.spellRows) {
    const casts = tn('recap.casts', row.casts);
    if (!row.total) {
      spellSection.append(h('div', { class: 'rc-spell-row none' },
        h('div', { class: 'rc-spell-row-top' }, h('span', { text: I18N.spell(row.name) }), h('span', { class: 'rc-spell-row-sub', text: t('recap.noDamage', { casts }) }))));
      continue;
    }
    spellSection.append(h('div', { class: 'rc-spell-row' },
      h('div', { class: 'rc-spell-row-top' }, h('span', { text: I18N.spell(row.name) }), h('span', { class: 'num', text: fmt(row.total) })),
      h('span', { class: 'rc-track' }, h('span', { style: { width: `${((100 * row.total) / rowsMax).toFixed(1)}%`, background: rgb(color) } })),
      h('span', { class: 'rc-spell-row-sub', text: t('recap.spellSub', { casts, avg: fmt(row.total / row.casts), crit: pct((100 * row.crits) / row.casts) }) })));
  }
  if (measure.othersTotal) {
    spellSection.append(h('div', { class: 'rc-spell-row others' },
      h('div', { class: 'rc-spell-row-top' }, h('span', { text: t('recap.others') }), h('span', { class: 'num', text: fmt(measure.othersTotal) })),
      h('span', { class: 'rc-track' }, h('span', { style: { width: `${((100 * measure.othersTotal) / rowsMax).toFixed(1)}%`, background: '#5b6c74' } })),
      // What's behind it, by name: "Vol de vie 12 000 · Marque Husse 3 400".
      h('span', { class: 'rc-spell-row-sub', text: measure.others.map((o) => `${labelName(o.label)} ${fmt(o.amount)}`).join(' · ') })));
  }
  detail.append(spellSection);

  // Elements (who was healed / given armour, on those tabs), defence and support.
  const elemSection = h('section', { 'aria-label': m.targets ? t('recap.targetsDefense', { label: t(m.targets) }) : t('recap.elementsDefense') });
  if (m.targets) {
    const targets = stats.targets[mode];
    elemSection.append(h('span', { class: 'cap', text: t(m.targets) }));
    if (!targets.length) elemSection.append(h('p', { class: 'rc-none', text: t('recap.noTarget') }));
    for (const target of targets) {
      elemSection.append(h('div', { class: 'rc-def' },
        h('span', { class: 'rc-def-label', text: target.name }),
        h('span', { class: 'num', text: `${fmt(target.total)} · ${pct(target.share)}` })));
    }
  } else if (stats.elements.length) {
    elemSection.append(
      h('span', { class: 'cap' }, `${t('recap.elements')} `, h('span', { class: 'cap-note', text: t('recap.approx') })),
      h('div', { class: 'rc-elems', role: 'img', 'aria-label': stats.elements.map((e) => `${elementName(e.name)} ${pct(e.share)}`).join(', ') },
        stats.elements.map((e) => h('span', { style: { width: `${e.share}%`, background: e.color } }))),
      h('div', { class: 'rc-legend' }, stats.elements.map((e) => h('span', {},
        h('span', { class: 'rc-swatch', style: { background: e.color } }), `${elementName(e.name)} ${pct(e.share)}`))));
  } else {
    elemSection.append(h('span', { class: 'cap', text: t('recap.elements') }), h('p', { class: 'rc-none', text: t('recap.noElement') }));
  }
  // Which foes the spells hit, and how hard (the target filter shows one alone).
  if (mode === 'dmg' && !state.target && stats.targets.dmg.length > 1) {
    elemSection.append(h('span', { class: 'cap', style: { marginTop: '6px' } }, `${t('recap.hitTargets')} `, h('span', { class: 'cap-note', text: t('recap.bySpells') })));
    for (const target of stats.targets.dmg) {
      elemSection.append(h('div', { class: 'rc-def' },
        h('span', { class: 'rc-def-label', text: target.name }),
        h('span', { class: 'num', text: `${fmt(target.total)} · ${pct(target.share)}` })));
    }
  }
  elemSection.append(h('span', { class: 'cap', style: { marginTop: '6px' }, text: t('recap.defense') }));
  for (const [label, value, swatch] of [
    [t('recap.healGiven'), stats.heal, '#ff5c8a'], [t('recap.armorGiven'), stats.armor, '#34d27b'], [t('recap.dmgTaken'), stats.taken, '#8fa1a9'],
  ]) {
    elemSection.append(h('div', { class: 'rc-def' },
      h('span', { class: 'rc-def-label' }, h('span', { class: 'rc-swatch', style: { background: swatch } }), label),
      h('span', { class: 'num', text: fmt(value) })));
  }
  detail.append(elemSection);
  return detail;
}

/**
 * Redraws. While a field of the page has the focus (the farm list's), the
 * page waits until it's left — a fight's live updates would otherwise wipe
 * what's being typed. `force`: the page itself asked.
 */
function render(force = false) {
  renderSide();
  const active = document.activeElement;
  // Nor while something is being dragged in the farm list.
  if (!force && (dragState.active || (active?.matches('input') && document.getElementById('main').contains(active)))) {
    state.pendingRender = true;
    return;
  }
  state.pendingRender = false;
  renderMain();
}

document.getElementById('main').addEventListener('focusout', () => {
  // Once the focus has settled (it may move to another field of the page).
  setTimeout(() => { if (state.pendingRender) render(); }, 0);
});

// ── Data ─────────────────────────────────────────────────────────────────────

function selectFight(id) {
  state.view = 'fights';
  state.fightId = id;
  state.saveError = null;
  state.open = null;
  state.hover = 0;
  state.turn = null;
  const fight = state.fights.find((f) => f.id === id);
  if (fight?.isNew) {
    fight.isNew = false;
    invoke('mark_fight_seen', { id });
  }
  render();
}

async function saveFight(id) {
  try {
    await invoke('save_fight', { id });
    state.saveError = null;
  } catch (err) {
    state.saveError = I18N.error(err);
  }
  load();
}

let disarmTimer = null;
function armDelete(id) {
  state.armed = id;
  clearTimeout(disarmTimer);
  disarmTimer = setTimeout(() => { state.armed = null; renderSide(); }, DELETE_ARMED_MS);
  renderSide();
  document.querySelector('.rc-del.armed')?.focus();
}

async function deleteFight(id) {
  clearTimeout(disarmTimer);
  state.armed = null;
  const index = visibleFights().findIndex((f) => f.id === id);
  const fight = state.fights.find((f) => f.id === id);
  if (typeof id === 'string') await invoke('delete_saved_fight', { savedId: fight.savedId });
  else await invoke('delete_fight', { id });
  state.fights = state.fights.filter((f) => f.id !== id);
  if (state.fightId !== id) {
    renderSide();
    return;
  }
  // The deleted fight was on screen: show its neighbour in the list.
  const rest = visibleFights();
  const next = rest[Math.min(index, rest.length - 1)] || state.fights[0];
  state.fightId = null;
  if (next) selectFight(next.id);
  else render();
}

// ── Search by monster, with the monsters met as suggestions ─────────────────

const search = document.getElementById('fight-search');
const suggest = document.getElementById('fight-suggest');
let suggestIndex = -1; // suggestion picked with the arrow keys

function applySearch() {
  state.search = search.value;
  // Shows the first fight found if the one on screen isn't among them.
  const fights = visibleFights();
  if (fights.length && !fights.some((f) => f.id === state.fightId)) selectFight(fights[0].id);
  else renderSide();
}

/** Every monster of the session's fights, with how many fights it was in: most met first. */
function knownFoes() {
  const counts = new Map();
  for (const fight of state.fights) {
    for (const foe of new Set(fight.foes)) counts.set(foe, (counts.get(foe) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], I18N.locale));
}

function closeSuggest() {
  suggestIndex = -1;
  suggest.hidden = true;
  search.setAttribute('aria-expanded', 'false');
  search.removeAttribute('aria-activedescendant');
}

function renderSuggest() {
  const query = fold(search.value.trim());
  const foes = knownFoes().filter(([foe]) => fold(foe).includes(query));
  if (!foes.length) {
    closeSuggest();
    return;
  }
  suggestIndex = Math.min(suggestIndex, foes.length - 1);
  suggest.replaceChildren(...foes.map(([foe, count], i) => h('li', {
    id: `foe-${i}`,
    role: 'option',
    class: i === suggestIndex ? 'on' : undefined,
    'aria-selected': String(i === suggestIndex),
    'data-foe': foe,
    // Before the field loses focus (which closes the list).
    onmousedown: (event) => { event.preventDefault(); pickFoe(foe); },
  }, h('span', { class: 'rc-suggest-name' }, ...highlighted(foe)),
  h('span', { class: 'rc-suggest-count', text: tn('recap.fightsCount', count) }))));
  suggest.hidden = false;
  search.setAttribute('aria-expanded', 'true');
  if (suggestIndex >= 0) {
    search.setAttribute('aria-activedescendant', `foe-${suggestIndex}`);
    suggest.children[suggestIndex].scrollIntoView({ block: 'nearest' });
  } else search.removeAttribute('aria-activedescendant');
}

function pickFoe(foe) {
  search.value = foe;
  applySearch();
  closeSuggest();
}

search.addEventListener('input', () => {
  suggestIndex = -1;
  applySearch();
  if (document.activeElement === search) renderSuggest();
});
search.addEventListener('focus', renderSuggest);
search.addEventListener('click', () => { if (suggest.hidden) renderSuggest(); });
search.addEventListener('blur', closeSuggest);
search.addEventListener('keydown', (event) => {
  const count = suggest.hidden ? 0 : suggest.children.length;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!count) {
      renderSuggest();
      return;
    }
    const step = event.key === 'ArrowDown' ? 1 : -1;
    suggestIndex = (suggestIndex + step + count + (suggestIndex < 0 && step < 0 ? 1 : 0)) % count;
    renderSuggest();
  } else if (event.key === 'Enter' && count && suggestIndex >= 0) {
    event.preventDefault();
    pickFoe(suggest.children[suggestIndex].dataset.foe);
  } else if (event.key === 'Escape' && count) {
    event.preventDefault(); // keeps the text (Escape on a search field clears it)
    closeSuggest();
  }
});

/**
 * Gives the players who aren't heroes a colour of their own for the fight,
 * like the heroes have: the settings page's palette, minus the colours the
 * fight's heroes already use, in order of appearance.
 */
function colourUntracked(fight) {
  const key = (c) => `${c.r},${c.g},${c.b}`;
  const used = new Set(fight.fighters.filter((f) => f.color).map((f) => key(f.color)));
  const free = UNTRACKED_PALETTE.filter((c) => !used.has(key(c)));
  const pool = free.length ? free : UNTRACKED_PALETTE;
  fight.fighters.filter((f) => !f.color).forEach((f, i) => { f.color = pool[i % pool.length]; });
}

/** `force`: redraw the page even if one of its fields has the focus. */
async function load(force = false) {
  await I18N.ready;
  const { fights, farm } = await invoke('get_recap');
  fights.forEach(colourUntracked);
  state.fights = fights;
  if (farm) state.farm = farm;
  if (state.view === 'farm') {
    render(force);
    return;
  }
  if (!fights.some((f) => f.id === state.fightId)) {
    // Newest first: show the latest fight.
    if (fights.length) selectFight(fights[0].id);
    else render();
    return;
  }
  const current = fights.find((f) => f.id === state.fightId);
  if (current.isNew) {
    current.isNew = false;
    invoke('mark_fight_seen', { id: current.id });
  }
  render();
}

// Redraws while a fight goes on, at most once a second (hits come in bursts).
let refreshTimer = null;
// The main window's "Liste de farm", the recap being open already.
listen('recap:view', (e) => {
  state.view = e.payload === 'farm' ? 'farm' : 'fights';
  render(true);
});

listen('recap:changed', () => {
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    load();
  }, REFRESH_MS);
});
// Another language: every text again (names included).
I18N.onChange(() => render(true));
load();
