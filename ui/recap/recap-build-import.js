'use strict';

// The recap window: importing a build from a builder's link. Loaded after the files before it in index.html; they share one scope.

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
