'use strict';

// The recap window: loading the data, searching by monster, then start-up. Loaded after the files before it in index.html; they share one scope.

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
