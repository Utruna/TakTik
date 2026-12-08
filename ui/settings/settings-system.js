'use strict';

// The settings window: OBS & diagnostic, live activity, updates. Loaded after the files before it in index.html; they share one scope.

// ── OBS & diagnostic ─────────────────────────────────────────────────────

const ICON_CHECK = '<path d="M20 6 9 17l-5-5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>';
const ICON_ALERT = '<path d="M12 7v6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M12 17h.01" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>';

function setDiagCard(id, { tone, label, value, title }) {
  const card = $(id);
  card.classList.toggle('warn', tone === 'warn');
  card.classList.toggle('bad', tone === 'bad');
  card.querySelector('.diag-icon').innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">${tone === 'ok' ? ICON_CHECK : ICON_ALERT}</svg>`;
  if (label !== undefined) card.querySelector('.diag-label').textContent = label;
  const valueEl = card.querySelector('.diag-value');
  valueEl.textContent = value;
  valueEl.title = title || value;
}

function setSideStatus(dotId, valueId, tone, text) {
  const dot = $(dotId);
  dot.className = `dot ${tone === 'ok' ? 'ok' : tone === 'bad' ? 'err' : 'warn'}`;
  const value = $(valueId);
  value.textContent = text;
  value.className = `status-value ${tone === 'ok' ? 'ok-text' : tone === 'bad' ? 'err-text' : 'warn-text'}`;
}

async function loadDiagnostics() {
  const diag = await api.getDiagnostics();
  state.diag = diag;

  setDiagCard('card-logs', diag.logsDirExists
    ? { tone: 'ok', value: t('diag.logs.found'), title: diag.logsDir }
    : { tone: 'bad', value: t('diag.logs.missing'), title: diag.logsDir });
  setSideStatus('side-logs-dot', 'side-logs-value', diag.logsDirExists ? 'ok' : 'bad', t(diag.logsDirExists ? 'side.logs.found' : 'side.logs.missing'));

  const clients = diag.overlayClients;
  if (diag.overlayError) {
    setDiagCard('card-obs', { tone: 'bad', label: t('diag.obs.offline'), value: diag.overlayError });
    setSideStatus('side-obs-dot', 'side-obs-value', 'bad', t('side.obs.down'));
  } else {
    setDiagCard('card-obs', {
      tone: clients > 0 ? 'ok' : 'warn',
      label: tn('diag.obs.clients', clients),
      value: t(clients > 0 ? 'diag.obs.connected' : 'diag.obs.notConnected'),
    });
    setSideStatus('side-obs-dot', 'side-obs-value', clients > 0 ? 'ok' : 'warn', t(clients > 0 ? 'side.obs.connected' : 'side.obs.notConnected'));
  }
  $('last-cast').textContent = formatAgo(diag.lastCastAt);

  $('overlay-url').textContent = diag.overlayUrl;
  $('obs-loader-path').textContent = diag.obsLoaderPath || t('obs.loader.unavailable');
  $('overlay-error').textContent = diag.overlayError ? t('obs.offline', { error: diag.overlayError }) : '';

  // Don't clobber what the user is actively typing.
  if (document.activeElement !== $('overlay-port-input')) $('overlay-port-input').value = diag.overlayPort;
  if (document.activeElement !== $('logs-dir-input')) $('logs-dir-input').value = diag.logsDir;

  renderWizardObsStatus();
}

I18N.ready.then(() => setInterval(loadDiagnostics, 2000));

$('obs-method').addEventListener('click', (e) => {
  const value = e.target.closest('button')?.dataset.value;
  if (!value) return;
  setSegmented($('obs-method'), value, 'aria-selected');
  for (const panel of document.querySelectorAll('.method-panel')) panel.hidden = panel.dataset.method !== value;
});

$('copy-url').addEventListener('click', (e) => state.diag && copyText(state.diag.overlayUrl, e.currentTarget));
$('copy-file').addEventListener('click', (e) => state.diag?.obsLoaderPath && copyText(state.diag.obsLoaderPath, e.currentTarget));
$('show-obs-loader').addEventListener('click', () => api.showObsLoader());

async function applyOverlayPort() {
  const input = $('overlay-port-input');
  if (!state.diag || (String(state.diag.overlayPort) === input.value.trim() && !state.diag.overlayError)) return;
  $('overlay-port-error').textContent = '';
  const result = await api.setOverlayPort(input.value.trim());
  input.classList.toggle('invalid', !result.ok);
  if (!result.ok) {
    $('overlay-port-error').textContent = I18N.error(result.error) || t('config.port.invalid');
    return;
  }
  showToast(t('config.port.changed'));
  await loadDiagnostics();
}

$('overlay-port-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
$('overlay-port-input').addEventListener('change', applyOverlayPort);

async function applyLogsDir() {
  const input = $('logs-dir-input');
  if (!state.diag || state.diag.logsDir === input.value) return;
  $('logs-dir-error').textContent = '';
  const result = await api.setLogsDir(input.value);
  input.classList.toggle('invalid', !result.ok);
  if (!result.ok) {
    $('logs-dir-error').textContent = I18N.error(result.error) || t('config.logsDir.invalid');
    return;
  }
  showToast(t('config.logsDir.changed'));
  await loadDiagnostics();
}

$('logs-dir-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
$('logs-dir-input').addEventListener('change', applyLogsDir);
$('logs-dir-browse').addEventListener('click', async () => {
  const picked = await api.browseLogsDir();
  if (!picked) return;
  $('logs-dir-input').value = picked;
  await applyLogsDir();
});

function renderLaunchAtLogin({ available, enabled, reason }) {
  setSwitch($('launch-at-login'), enabled);
  $('launch-at-login').disabled = !available;
  $('launch-at-login-hint').hidden = available;
  if (reason) $('launch-at-login-hint').textContent = I18N.error(reason);
}

$('launch-at-login').addEventListener('click', async (e) => {
  const enabled = e.currentTarget.getAttribute('aria-checked') !== 'true';
  renderLaunchAtLogin(await api.setLaunchAtLogin(enabled));
});

// ── Activité en temps réel ───────────────────────────────────────────────

const MAX_DEBUG_ENTRIES = 50;
const debugLog = $('debug-log');

function debugEntryView(entry) {
  const heroClass = classLabel(entry.heroClass);
  const who = heroClass ? `${entry.characterName} (${heroClass})` : entry.characterName;
  const spell = entry.spellName ? ` · ${I18N.spell(entry.spellName)}` : '';
  switch (entry.status) {
    case 'broadcast':
      return entry.iconMissing
        ? { tone: 'err', kind: t('activity.kind.error'), msg: t('activity.noIcon', { cast: `${who}${spell}` }) }
        : { tone: 'ok', kind: t('activity.kind.shown'), msg: `${who}${spell}` };
    case 'test':
      return { tone: 'ok', kind: t('activity.kind.test'), msg: `${who}${spell}` };
    case 'ignored-untracked':
      return { tone: 'muted', kind: t('activity.kind.ignored'), msg: t('activity.paused', { name: entry.characterName }) };
    case 'ignored-unmatched':
      return { tone: 'muted', kind: t('activity.kind.ignored'), msg: t('activity.untracked', { name: entry.characterName }) };
    default:
      return { tone: 'muted', kind: entry.status, msg: who };
  }
}

function showEmptyDebugLog() {
  debugLog.innerHTML = '';
  debugLog.append(el('li', { class: 'empty', text: t('activity.waiting') }));
}

function addDebugEntry(entry) {
  debugLog.querySelector('.empty')?.remove();
  const view = debugEntryView(entry);
  const time = new Date(entry.timestamp || Date.now()).toLocaleTimeString(I18N.locale);
  debugLog.prepend(el('li', { class: view.tone }, [
    el('span', { class: 't', text: time }),
    el('span', { class: 'k', text: view.kind }),
    el('span', { class: 'm', text: view.msg }),
  ]));
  while (debugLog.children.length > MAX_DEBUG_ENTRIES) debugLog.lastChild.remove();

  if (entry.status === 'broadcast' && state.diag) {
    state.diag.lastCastAt = entry.timestamp || Date.now();
    $('last-cast').textContent = formatAgo(state.diag.lastCastAt);
  }
}

$('clear-debug-log').addEventListener('click', showEmptyDebugLog);

// ── Mises à jour ─────────────────────────────────────────────────────────

const UPDATE_STATUS_LABELS = {
  checking: () => t('update.checking'),
  available: (p) => t('update.available', { version: p.version }),
  'not-available': () => t('update.upToDate'),
  downloading: (p) => t('update.downloading', { n: Math.round(p.percent || 0) }),
  downloaded: (p) => t('update.downloaded', { version: p.version }),
  error: () => t('update.error'),
};

/** The last status shown, to show it again in another language. */
let lastUpdateStatus = null;

function renderUpdateStatus(payload) {
  lastUpdateStatus = payload;
  const label = UPDATE_STATUS_LABELS[payload.status];
  const text = label ? label(payload) : '';
  $('update-status').textContent = text;
  $('update-status').title = payload.status === 'error' ? (payload.message || '') : text;
  $('update-check-btn').disabled = payload.status === 'checking' || payload.status === 'downloading';
}

$('update-check-btn').addEventListener('click', () => api.checkForUpdates());
$('app-version').addEventListener('click', () => api.showWhatsNew());
$('open-changelog').addEventListener('click', () => api.showWhatsNew());
$('open-donate').addEventListener('click', () => api.openDonateLink().catch(() => {}));
// Not Ankama's: said at the bottom of every page.
document.querySelectorAll('main.view').forEach((view) => {
  const note = document.createElement('p');
  note.className = 'legal-note';
  note.dataset.i18n = 'legal.note';
  view.append(note);
});

// The icon pack (spells, items, recipes): its version, or where its download
// stands, so a user can tell why items show unknown.
let packTimer = null;
async function renderPackStatus() {
  clearTimeout(packTimer);
  const pack = await api.getPackStatus();
  const el = $('pack-status');
  if (!el || !pack) return;
  const version = pack.version ? pack.version.slice(0, 8) : null;
  let text;
  let tone = '';
  if (pack.busy) {
    text = t('pack.busy');
  } else if (pack.error) {
    text = version ? t('pack.failedWithVersion', { version }) : t('pack.failed');
    tone = 'warn';
  } else if (!pack.items) {
    text = t('pack.noItems');
    tone = 'warn';
  } else {
    text = t(pack.checked ? 'pack.upToDate' : 'pack.version', { version });
    tone = 'ok';
  }
  el.textContent = text;
  el.className = `pack-status ${tone}`;
  el.title = pack.error || '';
  // While it moves, the line follows.
  if (pack.busy || pack.error || !pack.items) packTimer = setTimeout(renderPackStatus, 5000);
}
api.onPackChanged(renderPackStatus);

$('open-recap').addEventListener('click', () => api.showRecap());
$('open-farm').addEventListener('click', () => api.showFarmList());
api.hasUnseenFights().then((unseen) => { $('recap-new').hidden = !unseen; });
api.onUnseenFights((unseen) => { $('recap-new').hidden = !unseen; });
I18N.ready.then(() => api.onUpdateStatus(renderUpdateStatus));
