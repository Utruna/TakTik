'use strict';

// The recap window: the farm list. Loaded after the files before it in index.html; they share one scope.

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
