'use strict';

// The settings window: the display page and the heads-up display tutorial. Loaded after the files before it in index.html; they share one scope.

// ── Affichage ────────────────────────────────────────────────────────────

function layoutId(layout) {
  return LAYOUTS.find((l) => l.orientation === layout.orientation && l.direction === layout.direction)?.id || 'v-fwd';
}

/** Size of the OBS browser source that fits the whole overlay (matches the preview box). */
/** Mirrors counterMetrics() in ui/overlay/client.js (K1 mockup drawn at 48 px icons). */
function counterMetrics(iconSize) {
  const k = iconSize / 48;
  return {
    k,
    horizontalWidth: 136 * k,
    verticalWidth: 88 * k,
    verticalHeight: 2 * 7 * k + 1.2 * Math.max(8, 10 * k) + 1 + 1.2 * Math.max(10, 15 * k),
    deltaRoom: 6 + 1.2 * 15 * k + 14, // the "+N" dropping below (horizontal)
    // The heal and armour frames: beside the counter, or under it.
    supportWidth: 80 * k,
    supportHeight: 2 * 24 * k + 6 * k,
  };
}

function overlaySize(layout = state.layout) {
  const n = layout.maxVisibleCasts || 8;
  const icon = layout.iconSize || 32;
  const entry = icon + ENTRY_CHROME_PX;
  const lead = icon + CLASS_ICON_EXTRA_PX;
  const logLen = n * entry + (n - 1) * ENTRY_GAP_PX;
  const horizontal = layout.orientation === 'horizontal';
  const counterOn = layout.damageCounterEnabled !== false;
  const c = counterMetrics(icon);
  if (horizontal) {
    // Counter beside the class icon, "+N" room below.
    const counterW = counterOn ? c.horizontalWidth + CLASS_ICON_GAP_PX + c.supportWidth + CLASS_ICON_GAP_PX : 0;
    return {
      width: Math.ceil(EDGE_OFFSET_PX * 2 + lead + CLASS_ICON_GAP_PX + counterW + logLen),
      height: Math.ceil(EDGE_OFFSET_PX * 2 + Math.max(entry, lead) + (counterOn ? c.deltaRoom : 0)),
    };
  }
  // Icon, counter, heals and armour stacked beside the column, from its newest end.
  const leadW = counterOn ? Math.max(lead, c.verticalWidth) : lead;
  const leadH = lead + (counterOn ? CLASS_ICON_GAP_PX + c.verticalHeight + CLASS_ICON_GAP_PX + c.supportHeight : 0);
  return {
    width: Math.ceil(EDGE_OFFSET_PX * 2 + leadW + CLASS_ICON_GAP_PX + entry),
    height: Math.ceil(EDGE_OFFSET_PX * 2 + Math.max(logLen, leadH)),
  };
}

function renderLayoutPicker() {
  const picker = $('layout-picker');
  picker.innerHTML = '';
  const current = layoutId(state.layout);
  for (const def of LAYOUTS) {
    picker.append(el('button', {
      type: 'button', class: 'layout-option', 'aria-pressed': def.id === current ? 'true' : 'false',
      onclick: () => {
        const change = { orientation: def.orientation, direction: def.direction };
        if (def.iconSide) change.classIconSide = def.iconSide;
        state.layout = { ...state.layout, ...change };
        api.setComboLayout(change);
        renderLayout();
      },
    }, [
      el('div', { class: 'layout-glyph', 'aria-hidden': 'true', style: `flex-direction: ${def.flex}` },
        [el('span'), el('span'), el('span')]),
      el('span', { class: 'layout-name' }, [el('b', { text: t(def.label) }), el('small', { text: t(def.sub) })]),
    ]));
  }
}

function renderLayout() {
  const layout = state.layout;
  renderLayoutPicker();
  setSegmented($('class-icon-side'), layout.classIconSide || 'left');
  $('icon-size').value = layout.iconSize;
  $('icon-size-value').textContent = `${layout.iconSize} px`;
  $('cast-lifetime').value = layout.castLifetimeMs / 1000;
  $('cast-lifetime-value').textContent = formatLifetime(layout.castLifetimeMs);
  $('max-visible-value').textContent = layout.maxVisibleCasts;
  $('max-dec').disabled = layout.maxVisibleCasts <= state.maxVisibleRange.min;
  $('max-inc').disabled = layout.maxVisibleCasts >= state.maxVisibleRange.max;
  setSwitch($('preview-enabled'), layout.previewEnabled);
  setSwitch($('damage-counter-enabled'), layout.damageCounterEnabled !== false);
  setSwitch($('obs-enabled'), layout.obsEnabled !== false);
  setSegmented($('damage-counter-mode'), layout.damageCounterMode || 'turn');
  $('damage-counter-mode').hidden = layout.damageCounterEnabled === false;
  renderPreview();
}

/** Casts shown in the preview: the tracked heroes' colors and classes, two casts each. */
function previewEntries(count) {
  const pool = state.previewPool;
  const tracked = state.heroes.filter((h) => state.tracked.has(h.characterName));
  const heroes = tracked.length ? tracked : state.heroes;
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    if (heroes.length) {
      const hero = heroes[Math.floor(i / 2) % heroes.length];
      const sample = pool.find((p) => p.class === hero.class) || pool[i % (pool.length || 1)];
      entries.push({ heroClass: hero.class, color: rgbToHex(hero.color), icon: sample?.icon });
    } else if (pool.length) {
      const sample = pool[i % pool.length];
      entries.push({ heroClass: sample.class, color: rgbToHex(sample.color), icon: sample.icon });
    } else {
      entries.push({ heroClass: null, color: PALETTE[i % PALETTE.length], icon: null });
    }
  }
  return entries;
}

function renderPreview() {
  const layout = state.layout;
  if (!layout.iconSize) return;
  const iconSize = layout.iconSize;
  const { width, height } = overlaySize(layout);
  const sizeText = `${width} × ${height}`;
  $('obs-size').textContent = `${sizeText} px`;
  for (const node of document.querySelectorAll('.obs-size-inline')) node.textContent = sizeText;

  if ($('view-affichage').hidden) return;

  const stage = $('preview-stage');
  const availW = stage.clientWidth - 28;
  const availH = stage.clientHeight - 28;
  const k = Math.min(1, availW / width, availH / height);

  const box = $('preview-box');
  box.style.width = `${Math.round(width * k)}px`;
  box.style.height = `${Math.round(height * k)}px`;
  const scale = $('preview-scale');
  scale.style.width = `${width}px`;
  scale.style.height = `${height}px`;
  scale.style.transform = `scale(${k})`;

  $('pv-overlay').dataset.side = layout.classIconSide || 'left';
  $('pv-overlay').dataset.direction = layout.direction;
  // Pinned like the overlay: on the class icon's side horizontally, on the
  // cast column's vertically, at the bottom when the list scrolls up.
  const vertical = layout.orientation === 'vertical';
  scale.style.justifyContent = (layout.classIconSide === 'right') !== vertical ? 'flex-end' : 'flex-start';
  scale.style.alignItems = vertical && layout.direction === 'bottom-to-top' ? 'flex-end' : 'flex-start';
  const flex = LAYOUTS.find((l) => l.id === layoutId(layout)).flex;
  const log = $('pv-log');
  log.style.flexDirection = flex;
  log.innerHTML = '';

  const entries = previewEntries(layout.maxVisibleCasts);
  for (const entry of entries) {
    const box = el('div', { class: 'pv-entry', style: `--c: ${entry.color}` });
    const src = assetUrl(entry.icon);
    const fill = el('div', { class: 'pv-fill', style: `width: ${iconSize}px; height: ${iconSize}px` });
    if (src) {
      const img = el('img', { src, alt: '', style: `width: ${iconSize}px; height: ${iconSize}px` });
      img.onerror = () => img.replaceWith(fill);
      box.append(img);
    } else {
      box.append(fill);
    }
    log.append(box);
  }

  // The class icon shows the class of the most recent cast (the last one).
  const lead = $('pv-lead');
  const leadSize = iconSize + CLASS_ICON_EXTRA_PX;
  lead.style.width = `${leadSize}px`;
  lead.style.height = `${leadSize}px`;
  lead.innerHTML = '';
  const emblem = classEmblem(entries[entries.length - 1]?.heroClass);
  if (emblem) lead.append(el('img', { src: emblem, alt: '' }));

  // K1 counter, in the colour of the most recent cast's hero.
  const counterOn = layout.damageCounterEnabled !== false;
  const horizontal = layout.orientation === 'horizontal';
  const overlay = $('pv-overlay');
  overlay.dataset.orientation = horizontal ? 'horizontal' : 'vertical';
  overlay.style.setProperty('--k', (iconSize / 48).toFixed(4));
  overlay.style.setProperty('--lead', `${leadSize}px`);
  const { r, g, b } = hexToRgb(entries[entries.length - 1]?.color ?? '#787878');
  overlay.style.setProperty('--td-rgb', `${r}, ${g}, ${b}`);
  overlay.style.setProperty('--td-light',
    [r, g, b].map((v) => Math.round(v + (255 - v) * 0.55)).join(', '));
  $('pv-damage').hidden = !counterOn;
  $('pv-support').hidden = !counterOn;
  $('pv-damage-tag').textContent = t(layout.damageCounterMode === 'fight' ? 'overlay.fight' : 'overlay.turn');
}

window.addEventListener('resize', renderPreview);

$('class-icon-side').addEventListener('click', (e) => {
  const value = e.target.closest('button')?.dataset.value;
  if (!value) return;
  state.layout.classIconSide = value;
  api.setComboLayout({ classIconSide: value });
  renderLayout();
});

// `input` keeps the label and preview live while dragging; the setting itself
// is only persisted/broadcast on `change` (pointer release), so a drag doesn't
// write the file once per pixel.
$('icon-size').addEventListener('input', (e) => {
  state.layout.iconSize = Number(e.target.value);
  $('icon-size-value').textContent = `${state.layout.iconSize} px`;
  renderPreview();
});
$('icon-size').addEventListener('change', () => api.setComboLayout({ iconSize: state.layout.iconSize }));

$('cast-lifetime').addEventListener('input', (e) => {
  state.layout.castLifetimeMs = Number(e.target.value) * 1000;
  $('cast-lifetime-value').textContent = formatLifetime(state.layout.castLifetimeMs);
});
$('cast-lifetime').addEventListener('change', () => api.setComboLayout({ castLifetimeMs: state.layout.castLifetimeMs }));

function stepMaxVisible(delta) {
  const { min, max } = state.maxVisibleRange;
  const value = Math.max(min, Math.min(max, state.layout.maxVisibleCasts + delta));
  if (value === state.layout.maxVisibleCasts) return;
  state.layout.maxVisibleCasts = value;
  api.setComboLayout({ maxVisibleCasts: value });
  renderLayout();
}
$('max-dec').addEventListener('click', () => stepMaxVisible(-1));
$('max-inc').addEventListener('click', () => stepMaxVisible(1));

$('preview-enabled').addEventListener('click', () => {
  state.layout.previewEnabled = !state.layout.previewEnabled;
  api.setComboLayout({ previewEnabled: state.layout.previewEnabled });
  setSwitch($('preview-enabled'), state.layout.previewEnabled);
});

$('damage-counter-enabled').addEventListener('click', () => {
  state.layout.damageCounterEnabled = state.layout.damageCounterEnabled === false;
  api.setComboLayout({ damageCounterEnabled: state.layout.damageCounterEnabled });
  renderLayout();
});

$('obs-enabled').addEventListener('click', () => {
  state.layout.obsEnabled = state.layout.obsEnabled === false;
  api.setComboLayout({ obsEnabled: state.layout.obsEnabled });
  renderLayout();
});

$('damage-counter-mode').addEventListener('click', (e) => {
  const value = e.target.closest('button')?.dataset.value;
  if (!value) return;
  state.layout.damageCounterMode = value;
  api.setComboLayout({ damageCounterMode: value });
  renderLayout();
});

$('copy-size').addEventListener('click', (e) => {
  const { width, height } = overlaySize();
  copyText(`${width}x${height}`, e.currentTarget);
});

// Overlay en jeu: the app's own always-on-top window (src-tauri/src/ingame_window.rs).
function renderIngame(status) {
  state.ingame = status;
  setSwitch($('ingame-enabled'), status.enabled);
  setSwitch($('ingame-only-wakfu'), status.onlyOverWakfu && status.canTellWakfu);
  $('ingame-only-wakfu').disabled = !status.canTellWakfu;
  $('ingame-only-wakfu-hint').hidden = status.canTellWakfu;
  $('ingame-options').hidden = !status.enabled || !status.online;
  const offline = status.enabled && !status.online
    ? t('display.ingame.offline')
    : '';
  $('ingame-error').textContent = offline;
  // Its twin in the assistant's "Mode joueur" step.
  setSwitch($('wz-ingame'), status.enabled);
  $('wz-ingame-error').textContent = offline;
  if (!$('wizard').hidden && wizard.step === 4) renderWizardChecks();
}

const toggleIngame = async () => renderIngame(await api.setIngameOverlay(!state.ingame.enabled));
$('ingame-enabled').addEventListener('click', toggleIngame);
$('wz-ingame').addEventListener('click', toggleIngame);
$('ingame-only-wakfu').addEventListener('click', async () => {
  renderIngame(await api.setIngameOverlayOnlyOverWakfu(!state.ingame.onlyOverWakfu));
});

// ── Tuto de l'affichage tête haute ───────────────────────────────────────

/**
 * A copy of the tutorial (#hud-tuto-tpl) in `host`, its example casts drawn
 * from the tracked heroes. Pointing at a numbered step highlights its part
 * of the control bar.
 */
function renderHudTuto(host) {
  const tuto = $('hud-tuto-tpl').content.firstElementChild.cloneNode(true);
  // A template's content is out of the page's reach: translate the copy.
  I18N.apply(tuto);
  // The overlay as the game shows it (same look as the Affichage preview),
  // laid out with the user's settings, at a size that fits the scene.
  const iconSize = 32;
  const entries = previewEntries(5);
  const overlay = tuto.querySelector('.tuto-overlay');
  for (const entry of entries) {
    const src = assetUrl(entry.icon);
    const style = `width: ${iconSize}px; height: ${iconSize}px`;
    overlay.querySelector('.pv-log').append(el('div', { class: 'pv-entry', style: `--c: ${entry.color}` },
      src ? el('img', { src, alt: '', style }) : el('div', { class: 'pv-fill', style })));
  }
  const last = entries[entries.length - 1];
  const lead = overlay.querySelector('.pv-lead');
  const leadSize = iconSize + CLASS_ICON_EXTRA_PX;
  lead.style.cssText = `width: ${leadSize}px; height: ${leadSize}px`;
  const emblem = classEmblem(last?.heroClass);
  if (emblem) lead.append(el('img', { src: emblem, alt: '' }));
  overlay.dataset.side = state.layout.classIconSide || 'left';
  overlay.style.setProperty('--k', (iconSize / 48).toFixed(4));
  overlay.style.setProperty('--lead', `${leadSize}px`);
  const { r, g, b } = hexToRgb(last?.color ?? '#787878');
  overlay.style.setProperty('--td-rgb', `${r}, ${g}, ${b}`);
  overlay.style.setProperty('--td-light', [r, g, b].map((v) => Math.round(v + (255 - v) * 0.55)).join(', '));
  overlay.querySelector('.pv-damage').hidden = state.layout.damageCounterEnabled === false;
  overlay.querySelector('.pv-support').hidden = state.layout.damageCounterEnabled === false;
  const fight = state.layout.damageCounterMode === 'fight';
  overlay.querySelector('.td-tag').textContent = t(fight ? 'overlay.fight' : 'overlay.turn');
  const modes = tuto.querySelectorAll('.tuto-modes > span');
  modes[0].classList.toggle('on', !fight);
  modes[1].classList.toggle('on', fight);

  const highlight = (part) => {
    for (const node of tuto.querySelectorAll('[data-part]')) node.classList.toggle('hl', node.dataset.part === part);
  };
  for (const step of tuto.querySelectorAll('.tuto-steps li')) {
    step.addEventListener('mouseenter', () => highlight(step.dataset.part));
    step.addEventListener('mouseleave', () => highlight(null));
  }
  host.replaceChildren(tuto);
}

function openHudTuto() {
  renderHudTuto($('modal-hud-tuto'));
  $('hud-tuto-modal').hidden = false;
  $('hud-tuto-ok').focus();
}
const closeHudTuto = () => { $('hud-tuto-modal').hidden = true; };

$('open-hud-tuto').addEventListener('click', openHudTuto);
$('hud-tuto-close').addEventListener('click', closeHudTuto);
$('hud-tuto-ok').addEventListener('click', closeHudTuto);
$('hud-tuto-modal').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeHudTuto(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('hud-tuto-modal').hidden) closeHudTuto(); });
