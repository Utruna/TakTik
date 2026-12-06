'use strict';

// The pages' language (src-tauri/src/i18n.rs decides which: chosen in the
// settings, or the game's). Every text is in ui/i18n/texts.json, its
// languages side by side: { "key": { "fr": "…", "en": "…" } }. A missing
// translation falls back to English, then French.
//
//   <script src="../i18n/i18n.js"></script>
//
// In the HTML: data-i18n="key" (text), data-i18n-html="key" (trusted markup
// from the dictionaries), data-i18n-title / -placeholder / -aria-label / -alt.
// In the scripts: t('key', { name: 'x' }) for "… {name} …", tn('key', n) for
// plurals ("key.one" / "key.other", n available as {n}), I18N.item(name) and
// I18N.spell(name) for a French game name in the app's language.
//
// A page re-renders itself on I18N.onChange(callback).

(function () {
  const SCRIPT_URL = document.currentScript.src;
  /** key -> { language: text }, from texts.json. */
  let TEXTS = {};
  const LOCALES = { fr: 'fr-FR', en: 'en-US', es: 'es-ES' };
  let lang = 'fr';
  let names = { spells: {}, items: {} };
  const listeners = [];

  const fill = (text, vars) => (vars
    ? text.replace(/\{(\w+)\}/g, (match, key) => (vars[key] === undefined || vars[key] === null ? match : String(vars[key])))
    : text);

  /** The text for `key` in the app's language (French if it has none). */
  const lookup = (key) => {
    const texts = TEXTS[key];
    return texts && (texts[lang] ?? texts.en ?? texts.fr);
  };

  function t(key, vars) {
    const text = lookup(key);
    if (text === undefined) {
      console.warn(`[i18n] Missing text: ${key}`);
      return key;
    }
    return fill(text, vars);
  }

  /** A text that depends on a count: "key.one" or "key.other". */
  function tn(key, n, vars = {}) {
    const form = new Intl.PluralRules(LOCALES[lang] || lang).select(n) === 'one' ? 'one' : 'other';
    return t(`${key}.${form}`, { n: number(n), ...vars });
  }

  /**
   * A message of the app's (an error…), which the Rust side writes in French,
   * in the app's language: the "error.*" text whose French it is, its "{x}"
   * parts kept (and translated too when they're messages, " · " between them).
   * Unknown: left as it is.
   */
  let errorPatterns = null;
  function error(message) {
    const text = String(message ?? '');
    if (!text || lang === 'fr') return text;
    if (!errorPatterns?.length) {
      const escape = (part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      errorPatterns = Object.entries(TEXTS).filter(([key, texts]) => key.startsWith('error.') && texts.fr).map(([key, texts]) => {
        const names = [...texts.fr.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
        const source = texts.fr.split(/\{\w+\}/).map(escape).join('(.+?)');
        return { key, names, re: new RegExp(`^${source}$`) };
      })
        // The most literal first: "{name} : {error}" would match a lot.
        .sort((a, b) => a.names.length - b.names.length);
    }
    for (const { key, names, re } of errorPatterns) {
      const match = text.match(re);
      if (!match) continue;
      const vars = Object.fromEntries(names.map((name, i) => [name, match[i + 1].split(' · ').map(error).join(' · ')]));
      return t(key, vars);
    }
    return text;
  }

  /** Whether the dictionaries hold this key (for optional texts). */
  const has = (key) => lookup(key) !== undefined;

  /** A whole number as the language writes it ("1 234" / "1,234"). */
  const number = (n, options) => Number(n).toLocaleString(LOCALES[lang] || lang, options);

  /** Translates the page's static texts (or those under `root`). */
  function apply(root = document) {
    const each = (attr, set) => root.querySelectorAll(`[${attr}]`).forEach((node) => set(node, node.getAttribute(attr)));
    each('data-i18n', (node, key) => { node.textContent = t(key); });
    each('data-i18n-html', (node, key) => { node.innerHTML = t(key); });
    for (const attr of ['title', 'placeholder', 'aria-label', 'alt']) {
      each(`data-i18n-${attr}`, (node, key) => node.setAttribute(attr, t(key)));
    }
    if (root === document) {
      document.documentElement.lang = lang;
      const title = document.querySelector('title[data-i18n]');
      if (title) document.title = t(title.getAttribute('data-i18n'));
    }
  }

  async function loadNames(invoke) {
    try {
      names = lang === 'fr' ? { spells: {}, items: {} } : await invoke('get_names', { lang });
    } catch {
      names = { spells: {}, items: {} };
    }
  }

  async function setLang(next, invoke) {
    lang = next || 'fr';
    if (invoke) await loadNames(invoke);
    apply();
  }

  /** Reads the app's language (in the app's windows), then keeps up with it. */
  async function init() {
    try {
      TEXTS = await (await fetch(new URL('texts.json', SCRIPT_URL))).json();
    } catch (error) {
      console.error('[i18n] texts.json unreadable', error);
    }
    const tauri = window.__TAURI__;
    if (!tauri) {
      apply();
      return;
    }
    const { invoke } = tauri.core;
    try {
      await setLang((await invoke('get_language')).lang, invoke);
    } catch {
      apply();
    }
    tauri.event.listen('language:changed', async (event) => {
      await setLang(event.payload.lang, invoke);
      listeners.forEach((listener) => listener(lang));
    });
    tauri.event.listen('names:changed', async () => {
      await loadNames(invoke);
      listeners.forEach((listener) => listener(lang));
    });
  }

  window.I18N = {
    t,
    tn,
    has,
    number,
    error,
    apply,
    /** For the OBS overlay, which isn't a Tauri window: its config says the language. */
    setLang: (next) => setLang(next, null),
    get lang() { return lang; },
    get locale() { return LOCALES[lang] || lang; },
    /** An item's / spell's name in the app's language, from its French name. */
    item: (name) => (name && names.items?.[name]) || name,
    spell: (name) => (name && names.spells?.[name]) || name,
    onChange: (listener) => listeners.push(listener),
    ready: init(),
  };
  window.t = t;
  window.tn = tn;
}());
