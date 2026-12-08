'use strict';

// The recap window: drawing a fight (side list, tabs, curves). Loaded after the files before it in index.html; they share one scope.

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
