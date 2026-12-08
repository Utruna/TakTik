'use strict';

// The settings window: language, then start-up. Loaded after the files before it in index.html; they share one scope.

// ── Langue ───────────────────────────────────────────────────────────────

const LANGUAGE_NAMES = { fr: 'Français', en: 'English', es: 'Español' };

/**
 * The language pickers (the sidebar's and the assistant's): short names, the
 * detail of "Auto" (the game's language, once known) in their tooltip.
 */
async function renderLanguagePicker() {
  const info = await api.getLanguage();
  const game = info.game && I18N.has(`lang.name.${info.game}`) ? t(`lang.name.${info.game}`) : null;
  const tip = info.setting === 'auto' ? (game ? t('lang.auto.game', { game }) : t('lang.auto')) : t('lang.title');
  document.querySelectorAll('select[data-lang-picker]').forEach((select) => {
    select.replaceChildren(
      el('option', { value: 'auto', text: t('lang.autoShort') }),
      // The international code (FR, EN, ES): fits the narrowest sidebar.
      ...info.languages.map((code) => el('option', { value: code, text: code.toUpperCase(), title: LANGUAGE_NAMES[code] || code })),
    );
    select.value = info.setting;
    select.closest('label').title = tip;
    select.setAttribute('aria-label', `${t('lang.title')} · ${tip}`);
  });
}

document.querySelectorAll('select[data-lang-picker]').forEach((select) => {
  select.addEventListener('change', async (e) => {
    await api.setLanguage(e.target.value);
    renderLanguagePicker();
  });
});

/** Everything the scripts wrote, again in the new language (the HTML is redone by I18N). */
function rerender() {
  applyPlatformLabels();
  renderLanguagePicker();
  renderHeroes();
  renderLayout();
  renderIngame(state.ingame);
  renderPackStatus();
  if (lastUpdateStatus) renderUpdateStatus(lastUpdateStatus);
  if (!debugLog.querySelector('li:not(.empty)')) showEmptyDebugLog();
  if (!$('wizard').hidden) renderWizard();
  loadDiagnostics();
}

// ── Init ─────────────────────────────────────────────────────────────────

async function init() {
  await I18N.ready;
  applyPlatformLabels();
  renderLanguagePicker();
  renderPackStatus();
  I18N.onChange(rerender);
  const s = await api.getState();
  state.heroes = s.heroes;
  state.tracked = new Set(s.trackedCharacterNames);
  state.layout = { ...s.comboLayout };
  state.classIcons = s.classIcons || {};
  state.previewPool = s.previewPool || [];

  if (s.iconSizeRange) {
    $('icon-size').min = s.iconSizeRange.min;
    $('icon-size').max = s.iconSizeRange.max;
  }
  if (s.castLifetimeRange) {
    $('cast-lifetime').min = s.castLifetimeRange.min / 1000;
    $('cast-lifetime').max = s.castLifetimeRange.max / 1000;
  }
  if (s.maxVisibleCastsRange) {
    state.maxVisibleRange = { min: s.maxVisibleCastsRange.min, max: s.maxVisibleCastsRange.max };
  }

  showView(location.hash.slice(1));
  renderHeroes();
  renderLayout();
  setSegmented($('obs-method'), 'url', 'aria-selected');
  showEmptyDebugLog();
  api.onDebugEvent(addDebugEntry);
  renderLaunchAtLogin(await api.getLaunchAtLogin());
  renderIngame(await api.getIngameOverlay());
  api.onIngameStatus(renderIngame);
  // A hero added from the recap window.
  api.onHeroesChanged(refreshHeroes);
  // The in-game window's counter switch changes the layout too.
  api.onLayoutChanged((layout) => {
    state.layout = { ...state.layout, ...layout };
    renderLayout();
  });
  $('app-version').textContent = `v${await api.getAppVersion()}`;
  await loadDiagnostics();

  if (s.showOnboarding) openWizard();
}

init();
