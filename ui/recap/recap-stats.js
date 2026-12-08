'use strict';

// The recap window: figures worked out from a fight's record. Loaded after the files before it in index.html; they share one scope.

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
