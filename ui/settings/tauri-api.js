'use strict';

// The settings page talks to the app only through `window.settingsAPI`; this
// maps it onto the app's Tauri commands (src-tauri/src/commands.rs) and events.

(() => {
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;

  /** Subscribes to an app event; returns the unsubscribe function. */
  function on(eventName, callback) {
    const unlisten = listen(eventName, (event) => callback(event.payload));
    return () => { unlisten.then((stop) => stop()); };
  }

  window.settingsAPI = {
    getState: () => invoke('get_state'),
    setTrackedHeroes: (characterNames) => invoke('set_tracked_heroes', { characterNames }),
    setComboLayout: (layout) => invoke('set_combo_layout', { layout }),
    addHero: (hero, options) => invoke('add_hero', { hero, options }),
    updateHero: (characterName, changes) => invoke('update_hero', { characterName, changes }),
    setOnboardingDone: () => invoke('set_onboarding_done'),
    setHeroColor: (characterName, color) => invoke('set_hero_color', { characterName, color }),
    removeHero: (characterName) => invoke('remove_hero', { characterName }),
    getDiagnostics: () => invoke('get_diagnostics'),
    setOverlayPort: (port) => invoke('set_overlay_port', { port }),
    setLogsDir: (dir) => invoke('set_logs_dir', { dir }),
    browseLogsDir: () => invoke('browse_logs_dir'),
    showObsLoader: () => invoke('show_obs_loader'),
    sendTestCast: (characterName) => invoke('send_test_cast', { characterName }),
    onDebugEvent: (callback) => on('debug:event', callback),
    getLaunchAtLogin: () => invoke('get_launch_at_login'),
    setLaunchAtLogin: (enabled) => invoke('set_launch_at_login', { enabled }),
    getAppVersion: () => invoke('get_app_version'),
    showWhatsNew: () => invoke('show_whats_new'),
    openDonateLink: () => invoke('open_donate_link'),
    getLanguage: () => invoke('get_language'),
    setLanguage: (language) => invoke('set_language', { language }),
    showRecap: () => invoke('show_recap'),
    showFarmList: () => invoke('show_farm_list'),
    hasUnseenFights: () => invoke('has_unseen_fights'),
    onUnseenFights: (callback) => on('recap:unseen', callback),
    getPackStatus: () => invoke('get_pack_status'),
    onPackChanged: (callback) => on('pack:changed', callback),
    getIngameOverlay: () => invoke('get_ingame_overlay'),
    setIngameOverlay: (enabled) => invoke('set_ingame_overlay', { enabled }),
    setIngameOverlayOnlyOverWakfu: (only) => invoke('set_ingame_overlay_only_over_wakfu', { only }),
    onIngameStatus: (callback) => on('ingame:status', callback),
    onLayoutChanged: (callback) => on('layout:changed', callback),
    onHeroesChanged: (callback) => on('heroes:changed', callback),
    checkForUpdates: () => invoke('check_for_updates'),
    onUpdateStatus: (callback) => {
      const stop = on('update:status', callback);
      // The window only exists while open: catch up on the last check's result.
      invoke('get_update_status').then((status) => { if (status) callback(status); });
      return stop;
    },
  };
})();
