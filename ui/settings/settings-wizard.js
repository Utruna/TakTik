'use strict';

// The settings window: the first-launch assistant. Loaded after the files before it in index.html; they share one scope.

// ── Assistant de premier lancement ───────────────────────────────────────

const WIZARD_LAST_STEP = 4;
// mode: where the casts are shown — 'obs' (Mode streamer) or 'hud' (Mode joueur).
const wizard = { step: 1, name: '', cls: '', heroName: null, mode: null, tested: false };

function wizardStepLabels() {
  return [t('wizard.label.hero'), t('wizard.label.mode'), t(wizard.mode === 'hud' ? 'wizard.label.hud' : 'wizard.label.obs'), t('wizard.label.test')];
}

function openWizard() {
  Object.assign(wizard, { step: 1, name: '', cls: '', heroName: null, mode: null, tested: false });
  $('wz-name').value = '';
  $('wz-error').textContent = '';
  $('wz-mode-error').textContent = '';
  hideToast();
  $('wizard').hidden = false;
  renderWizard();
  $('wz-name').focus();
}

async function closeWizard() {
  await api.setOnboardingDone();
  $('wizard').hidden = true;
  await refreshHeroes();
  location.hash = '#heros';
  showView('heros');
}

function renderWizardClasses() {
  const grid = $('wz-classes');
  grid.innerHTML = '';
  for (const [slug, label] of classes()) {
    const emblem = classEmblem(slug);
    const mark = emblem ? el('img', { src: emblem, alt: '' }) : el('span', { text: label.slice(0, 2) });
    grid.append(el('button', {
      type: 'button', class: 'class-option', role: 'radio',
      'aria-checked': wizard.cls === slug ? 'true' : 'false',
      onclick: () => { wizard.cls = slug; renderWizardClasses(); },
    }, [mark, el('span', { text: label })]));
  }
}

function renderWizardModes() {
  for (const option of $('wz-modes').querySelectorAll('[data-mode]')) {
    option.setAttribute('aria-checked', String(option.dataset.mode === wizard.mode));
  }
}

function renderWizardObsStatus() {
  if ($('wizard').hidden || !state.diag) return;
  const connected = state.diag.overlayClients > 0;
  $('wz-obs').classList.toggle('connected', connected);
  $('wz-obs-text').textContent = t(connected ? 'wizard.obs.connected' : 'wizard.obs.waiting');
  $('wz-url').textContent = state.diag.overlayUrl;
  if (wizard.step === 4) renderWizardChecks();
}

function renderWizardChecks() {
  const hud = wizard.mode === 'hud';
  const connected = state.diag?.overlayClients > 0;
  const shown = state.ingame.enabled && state.ingame.online;
  const checks = [
    { ok: Boolean(wizard.heroName), label: t(wizard.heroName ? 'wizard.check.hero' : 'wizard.check.noHero') },
    hud
      ? { ok: shown, label: t(shown ? 'wizard.check.hudOn' : 'wizard.check.hudOff') }
      : { ok: connected, label: t(connected ? 'wizard.check.obsOn' : 'wizard.check.obsOff') },
    { ok: wizard.tested, label: t(wizard.tested ? 'wizard.check.tested' : 'wizard.check.notTested') },
  ];
  const list = $('wz-checks');
  list.innerHTML = '';
  for (const check of checks) {
    list.append(el('li', { class: check.ok ? 'ok' : '' }, [
      el('span', { class: 'tick' }, svg('<path d="M20 6 9 17l-5-5"/>', 12,
        'fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"')),
      el('span', { text: check.label }),
    ]));
  }
}

function renderWizard() {
  const steps = $('wizard-steps');
  steps.innerHTML = '';
  wizardStepLabels().forEach((label, i) => {
    const n = i + 1;
    const done = n < wizard.step;
    const current = n === wizard.step;
    steps.append(el('li', { class: done ? 'done' : current ? 'current' : '', 'aria-current': current ? 'step' : 'false' }, [
      el('span', { class: 'mark', text: done ? '✓' : String(n) }),
      el('span', { text: label }),
    ]));
  });

  // Step 3 has one version per mode.
  for (const section of document.querySelectorAll('.wizard-step')) {
    section.hidden = Number(section.dataset.step) !== wizard.step
      || Boolean(section.dataset.mode && section.dataset.mode !== wizard.mode);
  }
  $('wz-back').style.visibility = wizard.step > 1 ? 'visible' : 'hidden';
  $('wz-next').hidden = wizard.step === WIZARD_LAST_STEP;
  $('wz-finish').hidden = wizard.step !== WIZARD_LAST_STEP;

  const { width, height } = overlaySize();
  $('wz-w').textContent = width;
  $('wz-h').textContent = height;
  $('wz-test-lead').textContent = t(wizard.mode === 'hud' ? 'wizard.test.lead.hud' : 'wizard.test.lead.obs');

  if (wizard.step === 1) renderWizardClasses();
  if (wizard.step === 2) renderWizardModes();
  if (wizard.step === 3 && wizard.mode === 'hud') renderHudTuto($('wz-hud-tuto'));
  if (wizard.step === 4) renderWizardChecks();
  renderWizardObsStatus();
}

/** Step 1 → 2: adds the hero (or updates the one added earlier in this run). */
async function saveWizardHero() {
  const name = $('wz-name').value.trim();
  $('wz-error').textContent = '';
  if (!name) { $('wz-error').textContent = t('wizard.error.name'); $('wz-name').focus(); return false; }
  if (!wizard.cls) { $('wz-error').textContent = t('wizard.error.class'); return false; }

  if (wizard.heroName) {
    const ok = await api.updateHero(wizard.heroName, { characterName: name, class: wizard.cls });
    if (!ok) { $('wz-error').textContent = t('heroes.error.exists'); return false; }
  } else if (state.heroes.some((h) => h.characterName === name)) {
    // Already in the roster (assistant re-run): just make sure it's tracked with that class.
    await api.updateHero(name, { class: wizard.cls });
    if (!state.tracked.has(name)) await api.setTrackedHeroes([...state.tracked, name]);
  } else {
    const used = new Set(state.heroes.map((h) => rgbToHex(h.color)));
    const color = PALETTE.find((c) => !used.has(c)) || PALETTE[0];
    const ok = await api.addHero({ characterName: name, class: wizard.cls, color: hexToRgb(color) });
    if (!ok) { $('wz-error').textContent = t('heroes.error.exists'); return false; }
  }
  wizard.heroName = name;
  await refreshHeroes();
  return true;
}

/** Step 2 → 3: a mode is chosen; "Mode joueur" turns the in-game window on. */
async function saveWizardMode() {
  if (!wizard.mode) { $('wz-mode-error').textContent = t('wizard.error.mode'); return false; }
  if (wizard.mode === 'hud' && !state.ingame.enabled) renderIngame(await api.setIngameOverlay(true));
  return true;
}

$('wz-next').addEventListener('click', async () => {
  if (wizard.step === 1 && !(await saveWizardHero())) return;
  if (wizard.step === 2 && !(await saveWizardMode())) return;
  wizard.step = Math.min(WIZARD_LAST_STEP, wizard.step + 1);
  renderWizard();
});
$('wz-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('wz-next').click(); });
$('wz-back').addEventListener('click', () => {
  wizard.step = Math.max(1, wizard.step - 1);
  renderWizard();
});
for (const option of $('wz-modes').querySelectorAll('[data-mode]')) {
  option.addEventListener('click', () => {
    wizard.mode = option.dataset.mode;
    $('wz-mode-error').textContent = '';
    renderWizard();
  });
}
$('wz-copy').addEventListener('click', (e) => state.diag && copyText(state.diag.overlayUrl, e.currentTarget));
$('wz-test').addEventListener('click', async () => {
  await api.sendTestCast(wizard.heroName);
  wizard.tested = true;
  renderWizardChecks();
});
$('wz-finish').addEventListener('click', closeWizard);
$('wizard-skip').addEventListener('click', closeWizard);
$('rerun-wizard').addEventListener('click', openWizard);
