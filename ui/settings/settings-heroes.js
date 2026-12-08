'use strict';

// The settings window: the heroes page. Loaded after the files before it in index.html; they share one scope.

// ── Héros ────────────────────────────────────────────────────────────────

async function refreshHeroes() {
  const s = await api.getState();
  state.heroes = s.heroes;
  state.tracked = new Set(s.trackedCharacterNames);
  renderHeroes();
  renderPreview();
}

function avatarFor(hero) {
  const emblem = classEmblem(hero.class);
  const initials = (classLabel(hero.class) || hero.characterName || '?').slice(0, 2);
  const avatar = el('div', { class: 'avatar', 'aria-hidden': 'true', style: `--ring: ${rgbToHex(hero.color)}` });
  if (emblem) {
    const img = el('img', { src: emblem, alt: '' });
    img.onerror = () => { avatar.textContent = initials; };
    avatar.append(img);
  } else {
    avatar.textContent = initials;
  }
  return avatar;
}

function heroRow(hero) {
  const active = state.tracked.has(hero.characterName);
  const className = classLabel(hero.class) || t('heroes.unknownClass');
  const alias = hero.name && hero.name !== hero.characterName ? ` · ${hero.name}` : '';

  const toggle = el('button', {
    type: 'button', class: 'switch', role: 'switch',
    'aria-checked': active ? 'true' : 'false',
    'aria-label': t('heroes.track', { name: hero.characterName }),
    onclick: () => {
      if (active) state.tracked.delete(hero.characterName); else state.tracked.add(hero.characterName);
      api.setTrackedHeroes([...state.tracked]);
      renderHeroes();
      renderPreview();
    },
  }, el('span'));

  return el('li', {}, el('div', { class: `hero-row${active ? '' : ' paused'}` }, [
    toggle,
    el('div', { class: 'hero-main' }, [
      avatarFor(hero),
      el('div', { class: 'hero-text' }, [
        el('span', { class: 'hero-name', text: hero.characterName, title: hero.characterName }),
        el('span', { class: 'hero-meta', text: `${className} · ${t(active ? 'heroes.tracked' : 'heroes.paused')}${alias}` }),
      ]),
    ]),
    el('button', {
      type: 'button', class: 'btn row',
      title: t('heroes.test.title'),
      onclick: () => api.sendTestCast(hero.characterName),
    }, [svg('<path d="M6 4l14 8-14 8z" fill="currentColor"/>', 12), el('span', { text: t('heroes.test') })]),
    el('button', {
      type: 'button', class: 'icon-btn', 'aria-label': t('heroes.edit', { name: hero.characterName }), title: t('common.edit'),
      onclick: () => openEditor(hero),
    }, svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>', 16,
      'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"')),
    el('button', {
      type: 'button', class: 'icon-btn', 'aria-label': t('heroes.remove', { name: hero.characterName }), title: t('common.remove'),
      onclick: () => removeHero(hero),
    }, svg('<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>', 16,
      'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"')),
  ]));
}

function heroEditor() {
  const draft = state.draft;
  const isNew = state.editing === NEW_HERO;
  const idSuffix = isNew ? 'new' : 'edit';

  const nameInput = el('input', {
    id: `name-${idSuffix}`, type: 'text', class: 'input', placeholder: t('wizard.name.placeholder'), spellcheck: 'false',
  });
  nameInput.value = draft.characterName;
  nameInput.addEventListener('input', () => { draft.characterName = nameInput.value; });

  const classSelect = el('select', { id: `cls-${idSuffix}`, class: 'input' }, [
    el('option', { value: '', text: t('common.choose') }),
    ...classes().map(([slug, label]) => el('option', { value: slug, text: label })),
  ]);
  classSelect.value = draft.class || '';
  classSelect.addEventListener('change', () => { draft.class = classSelect.value; });

  const error = el('p', { class: 'error' });

  const currentHex = draft.color.toLowerCase();
  const isCustom = !PALETTE.includes(currentHex);
  const swatches = PALETTE.map((c) => el('button', {
    type: 'button', class: 'swatch', style: `--c: ${c}`,
    'aria-label': t('heroes.color.aria', { color: c }), 'aria-pressed': c === currentHex ? 'true' : 'false',
    onclick: () => pickColor(c),
  }));
  const custom = el('button', {
    type: 'button', class: 'swatch custom', style: isCustom ? `--c: ${currentHex}` : null,
    'aria-label': t('heroes.color.custom'), title: t('heroes.color.custom'),
    'aria-pressed': isCustom ? 'true' : 'false',
    onclick: () => {
      const input = $('custom-color-input');
      input.value = draft.color;
      input.onchange = () => pickColor(input.value);
      input.click();
    },
  }, svg('<path d="M12 5v14M5 12h14"/>', 12, 'fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"'));

  async function save() {
    error.textContent = '';
    const characterName = draft.characterName.trim();
    if (!characterName) { error.textContent = t('heroes.error.name'); nameInput.focus(); return; }
    if (!draft.class) { error.textContent = t('heroes.error.class'); classSelect.focus(); return; }

    if (isNew) {
      const ok = await api.addHero({ characterName, class: draft.class, color: hexToRgb(draft.color) });
      if (!ok) { error.textContent = t('heroes.error.exists'); return; }
    } else {
      const ok = await api.updateHero(state.editing, { characterName, class: draft.class });
      if (!ok) { error.textContent = t('heroes.error.exists'); return; }
    }
    closeEditor();
    await refreshHeroes();
  }

  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });

  return el('li', {}, el('div', { class: 'hero-edit' }, [
    el('div', { class: 'hero-edit-grid' }, [
      el('div', { class: 'field tight' }, [
        el('label', { for: `name-${idSuffix}`, class: 'sub-label', text: t('heroes.name') }),
        nameInput,
      ]),
      el('div', { class: 'field tight' }, [
        el('label', { for: `cls-${idSuffix}`, class: 'sub-label', text: t('wizard.class') }),
        el('div', { class: 'select-wrap' }, [
          classSelect,
          svg('<path d="m6 9 6 6 6-6"/>', 16, 'fill="none" stroke="#a0b0b7" stroke-width="2" stroke-linecap="round"'),
        ]),
      ]),
    ]),
    error,
    el('div', { class: 'hero-edit-foot' }, [
      el('div', { class: 'swatches', role: 'group', 'aria-label': t('heroes.color') }, [
        el('span', { class: 'sub-label', text: t('heroes.color'), style: 'margin-right: 4px' }),
        ...swatches,
        custom,
      ]),
      el('div', { class: 'hero-edit-actions' }, [
        el('button', { type: 'button', class: 'btn ghost done', text: t('common.cancel'), onclick: () => { closeEditor(); renderHeroes(); } }),
        el('button', { type: 'button', class: 'btn primary done', text: t(isNew ? 'common.add' : 'common.done'), onclick: save }),
      ]),
    ]),
  ]));
}

async function pickColor(hex) {
  state.draft.color = hex;
  // Color changes on an existing hero apply right away, like the rest of the page.
  if (state.editing !== NEW_HERO) {
    await api.setHeroColor(state.editing, hexToRgb(hex));
    const hero = state.heroes.find((h) => h.characterName === state.editing);
    if (hero) hero.color = hexToRgb(hex);
    renderPreview();
  }
  const focused = document.activeElement?.id;
  renderHeroes();
  if (focused) $(focused)?.focus();
}

function openEditor(hero) {
  if (hero) {
    state.editing = hero.characterName;
    state.draft = { characterName: hero.characterName, class: hero.class || '', color: rgbToHex(hero.color) };
  } else {
    const used = new Set(state.heroes.map((h) => rgbToHex(h.color)));
    state.editing = NEW_HERO;
    state.draft = { characterName: '', class: '', color: PALETTE.find((c) => !used.has(c)) || PALETTE[0] };
  }
  renderHeroes();
  $(hero ? 'name-edit' : 'name-new')?.focus();
}

function closeEditor() {
  state.editing = null;
  state.draft = null;
}

async function removeHero(hero) {
  const index = state.heroes.findIndex((h) => h.characterName === hero.characterName);
  const wasTracked = state.tracked.has(hero.characterName);
  await api.removeHero(hero.characterName);
  if (state.editing === hero.characterName) closeEditor();
  await refreshHeroes();
  const className = classLabel(hero.class);
  showToast(t('heroes.removed', { name: `${hero.characterName}${className ? ` — ${className}` : ''}` }), {
    undo: async () => {
      await api.addHero(hero, { index, tracked: wasTracked });
      await refreshHeroes();
    },
  });
}

function renderHeroes() {
  const list = $('hero-list');
  list.innerHTML = '';
  if (state.editing === NEW_HERO) list.append(heroEditor());
  for (const hero of state.heroes) {
    list.append(hero.characterName === state.editing ? heroEditor() : heroRow(hero));
  }
  if (!state.heroes.length && state.editing !== NEW_HERO) {
    list.append(el('li', { class: 'empty-state', text: t('heroes.empty') }));
  }
}

$('add-hero-btn').addEventListener('click', () => openEditor(null));
