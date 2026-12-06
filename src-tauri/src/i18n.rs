//! The app's language: French, English or Spanish, chosen in the
//! settings or, on "auto", the language the game writes its log in (see
//! log_reader's LogEvent::Language) — before any is seen, the system's.
//!
//! The pages translate themselves (ui/i18n); this is for what the Rust side
//! writes: the tray menu, window titles, dialogs. A language is added with its
//! column in `TEXTS`, its code in `UI_LANGUAGES` and its texts in
//! ui/i18n/texts.json. The messages the commands return (errors…) stay in
//! French: the pages translate them (I18N.error).

use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};

use crate::app_state::{AppState, LockExt};

/// The languages the app is translated into, French first (the fallback).
pub const UI_LANGUAGES: [&str; 3] = ["fr", "en", "es"];

/// What the settings hold: "auto" or one of UI_LANGUAGES.
pub const AUTO: &str = "auto";

/// A language the app speaks, or None.
fn supported(lang: &str) -> Option<&'static str> {
    UI_LANGUAGES.iter().copied().find(|code| *code == lang)
}

/// The app's language for a game or system language: itself when the app
/// speaks it, else English (a Portuguese player reads English sooner than French).
fn closest(lang: &str) -> &'static str {
    let code = lang.split(['-', '_']).next().unwrap_or_default().to_ascii_lowercase();
    supported(&code).unwrap_or("en")
}

/// The system's language ("fr-FR" -> "fr"), if it can be told.
fn system() -> Option<String> {
    sys_locale::get_locale()
}

/// The language the app shows: the one chosen, else the game's, else the
/// system's.
pub fn effective(setting: &str, game: Option<&str>) -> &'static str {
    if let Some(lang) = supported(setting) {
        return lang;
    }
    match game {
        Some(game) => closest(game),
        None => system().map_or("fr", |lang| closest(&lang)),
    }
}

/// The language the app shows right now.
pub fn current(app: &AppHandle) -> &'static str {
    let Some(state) = app.try_state::<AppState>() else { return "fr" };
    let core = state.core.lock_safe();
    effective(core.settings.language(), core.settings.game_language())
}

/// Every string the Rust side shows, one column per language of UI_LANGUAGES.
const TEXTS: &[(&str, [&str; 3])] = &[
    ("tray.open", ["Ouvrir les réglages", "Open settings", "Abrir los ajustes"]),
    ("tray.recap", ["Récap des combats", "Fight recap", "Resumen de combates"]),
    ("tray.ingame", ["Affichage tête haute", "Heads-up display", "Superposición en el juego"]),
    ("tray.updates", ["Vérifier les mises à jour", "Check for updates", "Buscar actualizaciones"]),
    ("tray.whatsnew", ["Nouveautés", "What's new", "Novedades"]),
    ("tray.quit", ["Quitter", "Quit", "Salir"]),
    ("title.settings", ["Réglages — Taktik", "Settings — Taktik", "Ajustes — Taktik"]),
    ("title.recap", ["Récap des combats — Taktik", "Fight recap — Taktik", "Resumen de combates — Taktik"]),
    ("title.farm", ["Suivi du farm — Taktik", "Farm tracker — Taktik", "Seguimiento del farmeo — Taktik"]),
    ("title.whatsnew", ["Nouveautés — Taktik", "What's new — Taktik", "Novedades — Taktik"]),
    ("title.ingame", ["Taktik — tête haute", "Taktik — heads-up", "Taktik — superposición"]),
    ("dialog.port.title", ["Port de l'overlay indisponible", "Overlay port unavailable", "Puerto del overlay no disponible"]),
    ("dialog.port.body", ["Impossible de démarrer le serveur overlay sur le port {port} ({error}).\nChange le port dans les réglages, panneau Diagnostic.", "Couldn't start the overlay server on port {port} ({error}).\nChange the port in the settings, Diagnostics panel.", "No se pudo iniciar el servidor del overlay en el puerto {port} ({error}).\nCambia el puerto en los ajustes, panel Diagnóstico."]),
    ("dialog.logsDir", ["Choisir le dossier de logs Wakfu", "Choose the Wakfu logs folder", "Elegir la carpeta de logs de Wakfu"]),
    ("dialog.update.title", ["Mises à jour", "Updates", "Actualizaciones"]),
    ("dialog.update.dev", ["Recherche de mise à jour indisponible en développement (build non packagé).", "Checking for updates is unavailable in development (unpackaged build).", "La búsqueda de actualizaciones no está disponible en desarrollo (build sin empaquetar)."]),
    ("dialog.update.upToDate", ["Tu es déjà à jour (v{version}).", "You're up to date (v{version}).", "Ya tienes la última versión (v{version})."]),
    ("dialog.update.available.title", ["Mise à jour disponible", "Update available", "Actualización disponible"]),
    ("dialog.update.available.body", ["Une nouvelle version ({version}) est disponible.\n\nTélécharger maintenant ? L'installation se fera au redémarrage de l'application.", "A new version ({version}) is available.\n\nDownload it now? It installs when the app restarts.", "Hay una nueva versión ({version}) disponible.\n\n¿Descargarla ahora? Se instalará al reiniciar la app."]),
    ("dialog.update.download", ["Télécharger", "Download", "Descargar"]),
    ("dialog.update.later", ["Plus tard", "Later", "Más tarde"]),
    ("dialog.update.ready.title", ["Mise à jour prête", "Update ready", "Actualización lista"]),
    ("dialog.update.ready.body", ["La mise à jour vers la version {version} est prête.\n\nRedémarre l'application pour l'installer.", "The update to version {version} is ready.\n\nRestart the app to install it.", "La actualización a la versión {version} está lista.\n\nReinicia la app para instalarla."]),
    ("dialog.update.restart", ["Redémarrer maintenant", "Restart now", "Reiniciar ahora"]),
    ("dialog.update.error", ["Erreur lors de la recherche de mise à jour.\n\n{message}", "Error while checking for updates.\n\n{message}", "Error al buscar actualizaciones.\n\n{message}"]),
];

/// A string in this language (French when it has no translation).
pub fn tr(lang: &str, key: &str) -> &'static str {
    let column = UI_LANGUAGES.iter().position(|code| *code == lang).unwrap_or(0);
    TEXTS.iter().find(|(k, _)| *k == key).map_or("", |(_, texts)| texts[column])
}

/// A string in the app's current language.
pub fn t(app: &AppHandle, key: &str) -> &'static str {
    tr(current(app), key)
}

/// A string in the app's current language, its "{name}" parts filled in.
pub fn tf(app: &AppHandle, key: &str, vars: &[(&str, &str)]) -> String {
    fill(t(app, key), vars)
}

/// "{name}" parts replaced by their values.
pub fn fill(text: &str, vars: &[(&str, &str)]) -> String {
    vars.iter().fold(text.to_string(), |text, (name, value)| text.replace(&format!("{{{name}}}"), value))
}

/// The tray menu's entries, kept to rename them when the language changes.
pub struct TrayTexts(pub Vec<(&'static str, tauri::menu::MenuItem<tauri::Wry>)>);

/// The language may have changed (chosen, or the game's): renames what the
/// Rust side wrote and tells every page and overlay.
pub fn apply(app: &AppHandle) {
    let lang = current(app);
    if let Some(texts) = app.try_state::<TrayTexts>() {
        for (key, item) in &texts.0 {
            let _ = item.set_text(tr(lang, key));
        }
    }
    if let Some(item) = app.try_state::<crate::ingame_window::IngameMenuItem>() {
        let _ = item.0.set_text(tr(lang, "tray.ingame"));
    }
    for (label, key) in [
        (crate::app_state::SETTINGS_WINDOW, "title.settings"),
        (crate::app_state::RECAP_WINDOW, "title.recap"),
        (crate::app_state::FARM_WINDOW, "title.farm"),
        (crate::whats_new::WHATS_NEW_WINDOW, "title.whatsnew"),
        (crate::ingame_window::INGAME_WINDOW, "title.ingame"),
    ] {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.set_title(tr(lang, key));
        }
    }
    let _ = app.emit("language:changed", json!({ "lang": lang }));
    if let Some(state) = app.try_state::<AppState>() {
        let layout = state.core.lock_safe().settings.combo_layout();
        state.hub.broadcast_config(&state.overlay_config(&layout));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_chosen_language_wins_then_the_games() {
        assert_eq!(effective("en", Some("fr")), "en");
        assert_eq!(effective("fr", Some("en")), "fr");
        assert_eq!(effective(AUTO, Some("en")), "en");
        assert_eq!(effective(AUTO, Some("fr")), "fr");
        // Not translated yet: English.
        assert_eq!(effective(AUTO, Some("es")), "es");
    }

    #[test]
    fn every_string_is_translated() {
        for (key, texts) in TEXTS {
            assert!(texts.iter().all(|text| !text.is_empty()), "{key}");
        }
        assert_eq!(tr("en", "tray.quit"), "Quit");
        assert_eq!(tr("xx", "tray.quit"), "Quitter");
    }

    fn page_texts() -> serde_json::Map<String, serde_json::Value> {
        serde_json::from_str(include_str!("../../ui/i18n/texts.json")).expect("ui/i18n/texts.json")
    }

    #[test]
    fn every_page_text_is_in_every_language() {
        for (key, texts) in page_texts() {
            for lang in UI_LANGUAGES {
                let text = texts.get(lang).and_then(serde_json::Value::as_str);
                assert!(text.is_some_and(|t| !t.is_empty()), "{key} has no {lang}");
            }
        }
    }

    /// Every t('key') / tn('key', n) / data-i18n="key" of the pages is in
    /// texts.json (keys built at run time, like `class.${slug}`, aren't seen).
    #[test]
    fn every_key_the_pages_use_exists() {
        let texts = page_texts();
        let ui = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../ui");
        let calls = regex::Regex::new(r#"\b(t|tn)\(\s*'([\w.]+)'|data-i18n(?:-[a-z-]+)?="([\w.]+)""#).unwrap();
        let mut missing = Vec::new();
        for dir in ["settings", "recap", "farm", "whatsnew"] {
            for entry in std::fs::read_dir(ui.join(dir)).unwrap().flatten() {
                let path = entry.path();
                if !matches!(path.extension().and_then(|e| e.to_str()), Some("js" | "html")) {
                    continue;
                }
                let source = std::fs::read_to_string(&path).unwrap();
                for found in calls.captures_iter(&source) {
                    let (key, plural) = match (found.get(2), found.get(3)) {
                        (Some(key), _) => (key.as_str(), &found[1] == "tn"),
                        (None, Some(key)) => (key.as_str(), false),
                        _ => continue,
                    };
                    let known = if plural {
                        texts.contains_key(&format!("{key}.one")) && texts.contains_key(&format!("{key}.other"))
                    } else {
                        texts.contains_key(key)
                    };
                    if !known {
                        missing.push(format!("{}: {key}", path.display()));
                    }
                }
            }
        }
        assert!(missing.is_empty(), "missing texts:\n{}", missing.join("\n"));
    }
}
