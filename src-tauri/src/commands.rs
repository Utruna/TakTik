//! What the settings window can ask of the app (ui/settings/tauri-api.js
//! exposes these as `window.settingsAPI`).

use crate::app_state::LockExt;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::oneshot;

use crate::app_state::{push_debug_event, AppState, LogReaderThread, FARM_WINDOW, RECAP_WINDOW, SETTINGS_WINDOW};
use crate::log_reader::now_ms;
use crate::settings::{
    parse_port, DEFAULT_CAST_LIFETIME_MS, DEFAULT_ICON_SIZE, DEFAULT_MAX_VISIBLE_CASTS, MAX_CAST_LIFETIME_MS,
    MAX_ICON_SIZE, MAX_MAX_VISIBLE_CASTS, MIN_CAST_LIFETIME_MS, MIN_ICON_SIZE, MIN_MAX_VISIBLE_CASTS,
};
use crate::{autostart, icon_pack, ingame_window, loader_page, updates, whats_new};

fn overlay_url(port: u16) -> String {
    format!("http://localhost:{port}")
}

#[tauri::command]
pub fn get_state(state: State<AppState>) -> Value {
    let core = state.core.lock_safe();
    let settings = &core.settings;
    json!({
        "heroes": settings.heroes(),
        "trackedCharacterNames": settings.tracked_character_names(),
        "comboLayout": settings.combo_layout(),
        "iconSizeRange": { "min": MIN_ICON_SIZE, "max": MAX_ICON_SIZE, "default": DEFAULT_ICON_SIZE },
        "castLifetimeRange": {
            "min": MIN_CAST_LIFETIME_MS, "max": MAX_CAST_LIFETIME_MS, "default": DEFAULT_CAST_LIFETIME_MS,
        },
        "maxVisibleCastsRange": {
            "min": MIN_MAX_VISIBLE_CASTS, "max": MAX_MAX_VISIBLE_CASTS, "default": DEFAULT_MAX_VISIBLE_CASTS,
        },
        "classIcons": state.catalog().class_icons,
        "previewPool": state.catalog().preview_pool,
        // First launch only: an existing roster means the app was already set
        // up before the assistant existed.
        "showOnboarding": !settings.onboarding_done() && settings.heroes().is_empty(),
    })
}

#[tauri::command]
pub fn set_tracked_heroes(state: State<AppState>, character_names: Vec<Value>) {
    state.core.lock_safe().settings.set_tracked_heroes(&character_names);
}

#[tauri::command]
pub fn set_combo_layout(state: State<AppState>, layout: Map<String, Value>) {
    state.change_combo_layout(&layout);
}

#[tauri::command]
pub fn add_hero(state: State<AppState>, hero: Value, options: Option<Value>) -> bool {
    let options = options.unwrap_or(Value::Null);
    let index = options.get("index").and_then(Value::as_u64).map(|i| i as usize);
    let tracked = options.get("tracked").and_then(Value::as_bool).unwrap_or(true);
    state.core.lock_safe().settings.add_hero(&hero, index, tracked)
}

/// The settings page's hero colours (ui/settings/settings.js PALETTE).
const HERO_PALETTE: [(u8, u8, u8); 8] = [
    (0x4a, 0x90, 0xe2), (0x43, 0xd1, 0xc1), (0x22, 0xc5, 0x5e), (0xfa, 0xcc, 0x15),
    (0xf2, 0x99, 0x4a), (0xe5, 0x39, 0x35), (0xd9, 0x46, 0xef), (0x9b, 0x8c, 0xff),
];

/// The recap's "Ajouter à mes héros": a player of the fight becomes a tracked
/// hero, with the class the recap worked out and the first colour no hero has.
#[tauri::command]
pub fn follow_fighter(app: AppHandle, state: State<AppState>, character_name: String, class: Option<String>) -> bool {
    let added = {
        let mut core = state.core.lock_safe();
        let used: Vec<Value> = core.settings.heroes().iter().filter_map(|h| h.get("color").cloned()).collect();
        let (r, g, b) = HERO_PALETTE
            .iter()
            .copied()
            .find(|&(r, g, b)| !used.contains(&json!({ "r": r, "g": g, "b": b })))
            .unwrap_or(HERO_PALETTE[0]);
        let hero = json!({ "characterName": character_name, "class": class, "color": { "r": r, "g": g, "b": b } });
        core.settings.add_hero(&hero, None, true)
    };
    if added {
        let _ = app.emit_to(SETTINGS_WINDOW, "heroes:changed", ());
    }
    added
}

#[tauri::command]
pub fn update_hero(state: State<AppState>, character_name: String, changes: Value) -> bool {
    state.core.lock_safe().settings.update_hero(&character_name, &changes)
}

#[tauri::command]
pub fn set_onboarding_done(state: State<AppState>) {
    state.core.lock_safe().settings.set_onboarding_done();
}

#[tauri::command]
pub fn set_hero_color(state: State<AppState>, character_name: String, color: Value) -> bool {
    state.core.lock_safe().settings.set_hero_color(&character_name, color)
}

#[tauri::command]
pub fn remove_hero(state: State<AppState>, character_name: String) {
    state.core.lock_safe().settings.remove_hero(&character_name);
}

#[tauri::command]
pub fn get_diagnostics(state: State<AppState>) -> Value {
    let core = state.core.lock_safe();
    let logs_dir = core.settings.logs_dir();
    let port = core.settings.overlay_port();
    json!({
        "logsDir": logs_dir,
        "logsDirExists": logs_dir.exists(),
        "overlayUrl": overlay_url(port),
        "overlayPort": port,
        "overlayClients": state.hub.client_count(),
        "overlayError": core.overlay_error,
        "obsLoaderPath": core.obs_loader_path,
        "lastCastAt": core.last_cast_at,
    })
}

#[tauri::command]
pub fn set_logs_dir(app: AppHandle, state: State<AppState>, dir: String) -> Value {
    let logs_dir = {
        let mut core = state.core.lock_safe();
        let current = core.settings.logs_dir();
        if current.as_os_str() == dir.as_str() {
            return json!({ "ok": true, "logsDir": current, "logsDirExists": current.exists() });
        }
        if !core.settings.set_logs_dir(&dir) {
            return json!({ "ok": false, "error": "Chemin invalide." });
        }
        core.settings.logs_dir()
    };
    let mut reader = state.reader.lock_safe();
    // The old reader must be gone before the new one starts reading.
    drop(reader.take());
    *reader = Some(LogReaderThread::start(app, logs_dir.clone()));
    json!({ "ok": true, "logsDir": logs_dir, "logsDirExists": logs_dir.exists() })
}

// Tauri requires a Result from async commands that borrow their arguments.
#[tauri::command]
#[allow(clippy::result_unit_err)]
pub async fn browse_logs_dir(app: AppHandle, state: State<'_, AppState>) -> Result<Option<String>, ()> {
    let current = state.core.lock_safe().settings.logs_dir();
    let (tx, rx) = oneshot::channel();
    let mut dialog = app.dialog().file().set_title(crate::i18n::t(&app, "dialog.logsDir"));
    if current.is_dir() {
        dialog = dialog.set_directory(current);
    }
    if let Some(window) = app.get_webview_window(SETTINGS_WINDOW) {
        dialog = dialog.set_parent(&window);
    }
    dialog.pick_folder(move |picked| {
        let _ = tx.send(picked);
    });
    Ok(rx.await.ok().flatten().and_then(|p| p.into_path().ok()).map(|p| p.display().to_string()))
}

#[tauri::command]
pub fn show_obs_loader(state: State<AppState>) {
    let Some(path) = state.core.lock_safe().obs_loader_path.clone() else { return };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("explorer")
            .raw_arg(format!("/select,\"{}\"", path.display()))
            .spawn();
    }
    // Finder, or the desktop's file manager (its D-Bus interface, else the
    // folder opened with xdg-open).
    #[cfg(not(windows))]
    if let Err(err) = tauri_plugin_opener::reveal_item_in_dir(&path) {
        eprintln!("[main] Failed to show {}: {err}", path.display());
    }
}

// Tauri requires a Result from async commands that borrow their arguments.
#[tauri::command]
#[allow(clippy::result_unit_err)]
pub async fn set_overlay_port(app: AppHandle, state: State<'_, AppState>, port: Value) -> Result<Value, ()> {
    let _one_change_at_a_time = state.port_change.lock().await;
    let (current, failed) = {
        let core = state.core.lock_safe();
        (core.settings.overlay_port(), core.overlay_error.is_some())
    };
    let requested = parse_port(&port);
    // Same port only short-circuits when it's actually listening — after a
    // failed bind at startup, re-applying the same port is how to retry it.
    if requested == Some(current) && !failed {
        return Ok(json!({ "ok": true, "overlayUrl": overlay_url(current) }));
    }
    let Some(port) = requested else {
        return Ok(json!({ "ok": false, "error": "Port invalide (doit être entre 1024 et 65535)." }));
    };

    // Bind the new port BEFORE touching the old server or persisting
    // anything: if it's already taken, the current overlay keeps running
    // untouched and settings.json still points at the port that works.
    let server = match state.start_overlay(port).await {
        Ok(server) => server,
        Err(error) => return Ok(json!({ "ok": false, "error": error })),
    };
    *state.overlay.lock_safe() = Some(server);
    {
        let mut core = state.core.lock_safe();
        core.overlay_error = None;
        core.settings.set_overlay_port(port);
        core.obs_loader_path = loader_page::write_loader_page(&state.data_dir, port);
    }
    ingame_window::refresh(&app);
    Ok(json!({ "ok": true, "overlayUrl": overlay_url(port) }))
}

#[tauri::command]
pub fn send_test_cast(app: AppHandle, state: State<AppState>, character_name: String) {
    let hero = {
        let core = state.core.lock_safe();
        let heroes = core.settings.heroes();
        let found = heroes.iter().find(|h| h.get("characterName").and_then(Value::as_str) == Some(&character_name));
        match found.or(heroes.first()) {
            Some(hero) => hero.clone(),
            None => return,
        }
    };
    let hero_class = hero.get("class").and_then(Value::as_str);

    // Prefer a real spell from the hero's own class; fall back to any class's
    // spell if the hero has none set.
    let catalog = state.catalog();
    let names = catalog.spell_names(hero_class);
    let sample = (!names.is_empty()).then(|| names[now_ms().unsigned_abs() as usize % names.len()]);
    let spell_name = sample.unwrap_or("Sort de test");
    let timestamp = now_ms();

    push_debug_event(
        &app,
        json!({
            "status": "test",
            "characterName": hero.get("characterName"),
            "heroName": hero.get("name"),
            "heroClass": hero_class,
            "spellName": spell_name,
            "timestamp": timestamp,
        }),
    );
    state.hub.broadcast_cast(&json!({
        "characterName": hero.get("characterName"),
        "heroName": hero.get("name"),
        "class": hero_class,
        "classIcon": catalog.class_icon(hero_class),
        "spellName": spell_name,
        "color": hero.get("color"),
        "timestamp": timestamp,
        "icon": sample.and_then(|s| catalog.spell_icon(hero_class, s)),
    }));
}

fn launch_at_login_state() -> Value {
    json!({
        "available": autostart::available(),
        "enabled": autostart::is_enabled(),
        "reason": autostart::unavailable_reason(),
    })
}

#[tauri::command]
pub fn get_launch_at_login() -> Value {
    launch_at_login_state()
}

#[tauri::command]
pub fn set_launch_at_login(enabled: bool) -> Value {
    if let Err(err) = autostart::set_enabled(enabled) {
        eprintln!("[autostart] {err}");
    }
    launch_at_login_state()
}

#[tauri::command]
pub fn check_for_updates(app: AppHandle) {
    updates::check(&app, true);
}

#[tauri::command]
pub fn get_update_status(app: AppHandle) -> Option<Value> {
    updates::last_status(&app)
}

#[tauri::command]
pub fn get_app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

/// For the "Nouveautés" window (ui/whatsnew).
#[tauri::command]
pub fn get_release_notes(app: AppHandle, since: Option<String>) -> Value {
    whats_new::release_notes(&app, since.as_deref())
}

// Async: a window built from a synchronous command (run on the main thread)
// never gets its web view on Windows.
#[tauri::command]
pub async fn show_whats_new(app: AppHandle) {
    whats_new::show(&app, None);
}

/// For the "Récap des combats" window (ui/recap). The icons of looted items
/// not downloaded yet are fetched meanwhile; the recap redraws when they're in.
#[tauri::command]
pub fn get_recap(app: AppHandle, state: State<AppState>) -> Value {
    let core = state.core.lock_safe();
    let mut recap = core.tracker.recorder.to_json(&core.settings, &state.catalog());
    core.saved_fights.merge_into(&mut recap);
    recap["farm"] = core.farm_list.to_json(&state.catalog());
    let fight_loot = recap["fights"].as_array().into_iter().flatten().filter_map(|fight| fight["loot"].as_array());
    let icon_ids: Vec<u64> = fight_loot
        .chain(recap["farm"]["items"].as_array())
        .chain(recap["farm"]["goals"].as_array())
        .flatten()
        .filter_map(|item| item["iconId"].as_u64())
        .collect();
    icon_pack::fetch_item_icons(&icon_pack::dir(&state.data_dir), icon_ids, move || item_icons_arrived(&app));
    recap
}

/// The recap's "Sauvegarder": keeps a finished fight across sessions.
#[tauri::command]
pub fn save_fight(state: State<AppState>, id: u64) -> Result<(), String> {
    let mut core = state.core.lock_safe();
    let recap = core.tracker.recorder.to_json(&core.settings, &state.catalog());
    let fight = recap["fights"]
        .as_array()
        .and_then(|fights| fights.iter().find(|f| f["id"] == id))
        .ok_or("Ce combat n'est plus dans le récap.")?;
    core.saved_fights.save(fight)
}

/// The bin on a fight of an earlier session: forgets its saved copy.
#[tauri::command]
pub fn delete_saved_fight(state: State<AppState>, saved_id: u64) -> bool {
    state.core.lock_safe().saved_fights.delete(saved_id)
}

/// The farm list's item picker: items whose name holds `query`.
#[tauri::command]
pub fn search_items(state: State<AppState>, query: String) -> Vec<Value> {
    let lang = {
        let core = state.core.lock_safe();
        crate::i18n::effective(core.settings.language(), core.settings.game_language())
    };
    state
        .catalog()
        .search_items(&query, 12, lang)
        .into_iter()
        .map(|(name, shown, icon_id)| {
            json!({ "name": name, "shownName": shown, "icon": icon_pack::item_icon_path(icon_id), "iconId": icon_id })
        })
        .collect()
}

/// The spells' and items' names in the app's language, by French name, for
/// the pages to show (`{ "spells": {…}, "items": {…} }`, empty in French).
#[tauri::command]
pub fn get_names(state: State<AppState>, lang: String) -> Value {
    state.catalog().names_in(&lang)
}

/// Adds an item to the farm list (or sets its target).
#[tauri::command]
pub fn farm_add(app: AppHandle, state: State<AppState>, name: String, target: u64) -> Result<(), String> {
    let result = state.core.lock_safe().farm_list.add(&name, target);
    farm_edited(&app);
    result
}

#[tauri::command]
pub fn farm_remove(app: AppHandle, state: State<AppState>, name: String) -> Result<(), String> {
    let result = state.core.lock_safe().farm_list.remove(&name);
    farm_edited(&app);
    result
}

/// The user's corrections on a farm list item: its target, its count.
#[tauri::command]
pub fn farm_update(
    app: AppHandle,
    state: State<AppState>,
    name: String,
    target: Option<u64>,
    have: Option<u64>,
) -> Result<(), String> {
    let result = state.core.lock_safe().farm_list.update(&name, target, have);
    farm_edited(&app);
    result
}

/// The versions of an item (one per rarity), for the farm list's "ce qu'il
/// faut pour le crafter". Empty when it has no recipe.
#[tauri::command]
pub fn item_recipes(state: State<AppState>, name: String) -> Vec<Value> {
    state
        .catalog()
        .craft_variants(&name)
        .into_iter()
        .map(|(id, item, craftable)| json!({ "id": id, "rarity": item.rarity, "level": item.level, "craftable": craftable }))
        .collect()
}

/// What `quantity` of item `id` takes (see Catalog::craft_plan); `owned`:
/// the items the user marked as already had.
#[tauri::command]
pub fn craft_plan(state: State<AppState>, id: u64, quantity: u64, decompose: bool, owned: Vec<u64>) -> Value {
    let owned = owned.into_iter().collect();
    let plan = state.catalog().craft_plan(id, quantity.max(1), decompose, &owned);
    let lines = |list: &[crate::catalog::PlanItem]| -> Vec<Value> {
        list.iter()
            .map(|line| {
                json!({
                    "id": line.id,
                    "name": line.name,
                    "quantity": line.quantity,
                    "rarity": line.rarity,
                    "owned": line.owned,
                    "iconId": line.icon_id,
                    "icon": line.icon_id.map(icon_pack::item_icon_path),
                })
            })
            .collect()
    };
    json!({ "items": lines(&plan.items), "steps": lines(&plan.steps) })
}

#[derive(serde::Deserialize)]
pub struct FarmEntry {
    name: String,
    quantity: u64,
    /// How many the user already has.
    #[serde(default)]
    have: u64,
}

/// An item to craft: its recipe's resources join the farm list (see
/// FarmList::add_goal).
#[tauri::command]
pub fn farm_add_goal(
    app: AppHandle,
    state: State<AppState>,
    label: String,
    name: String,
    rarity: u64,
    quantity: u64,
    items: Vec<FarmEntry>,
) -> Result<(), String> {
    let resources: Vec<(String, u64, u64)> = items.into_iter().map(|item| (item.name, item.quantity, item.have)).collect();
    let spec = crate::farm_list::GoalSpec { label, name, rarity, quantity: quantity.max(1), resources };
    let result = state.core.lock_safe().farm_list.add_goal(&spec).map(|_| ());
    farm_edited(&app);
    result
}

/// Item `id` (a version with a recipe) to craft, `quantity` times: its goal,
/// what it takes broken down to the resources.
fn craft_goal(catalog: &crate::catalog::Catalog, id: u64, quantity: u64) -> Result<crate::farm_list::GoalSpec, String> {
    let item = catalog.craft_item(id).filter(|_| catalog.has_recipe(id)).ok_or("Cet objet n'a pas de recette.")?;
    let plan = catalog.craft_plan(id, quantity, true, &Default::default());
    let resources = plan.items.into_iter().map(|line| (line.name, line.quantity, 0)).collect();
    let rarity = crate::catalog::rarity_label(item.rarity);
    let name = &item.name;
    let label = if quantity > 1 { format!("{quantity} × {name} ({rarity})") } else { format!("{name} ({rarity})") };
    Ok(crate::farm_list::GoalSpec { label, name: name.clone(), rarity: item.rarity, quantity, resources })
}

/// One click, from item to farm to item to craft: its rarest version with a
/// recipe, broken down to the resources, as many as its target.
#[tauri::command]
pub fn farm_craft_item(app: AppHandle, state: State<AppState>, name: String) -> Result<(), String> {
    let mut core = state.core.lock_safe();
    let item = core.farm_list.items().iter().find(|item| item.name == name);
    let (quantity, build) = item.map_or((1, None), |item| (item.target.max(1), item.build.clone()));
    let catalog = state.catalog();
    let variants = catalog.craft_variants(&name);
    let (id, _, _) = variants.iter().rev().find(|(_, _, craftable)| *craftable).ok_or("Cet objet n'a pas de recette.")?;
    let spec = craft_goal(&catalog, *id, quantity)?;
    let result = core.farm_list.add_goal(&spec).and_then(|goal| {
        // Still in the build it was farmed for.
        match build {
            Some(url) => core.farm_list.move_entry("goal", &goal.to_string(), Some(&url), None),
            None => Ok(()),
        }
    });
    drop(core);
    farm_edited(&app);
    result
}

/// A builder's link: its build's equipment, each as the pack knows it (two
/// of the same ring count twice), for the farm list's import — or its
/// "Resynchroniser". `url` in the answer is the build's canonical link.
#[tauri::command]
pub async fn import_build(app: AppHandle, url: String) -> Result<Value, String> {
    let source = crate::build_import::parse_link(&url)?;
    let canonical = source.canonical_url();
    let build = crate::build_import::fetch(source).await?;
    let state = app.state::<AppState>();
    let catalog = state.catalog();
    let mut items: Vec<Value> = Vec::new();
    for (slot, id) in &build.items {
        if let Some(seen) = items.iter_mut().find(|item| item["id"] == *id) {
            seen["count"] = json!(seen["count"].as_u64().unwrap_or(1) + 1);
            continue;
        }
        let known = catalog.craft_item(*id);
        let icon_id = known.and_then(|item| item.icon_id).or_else(|| known.and_then(|item| catalog.item_icon_id(&item.name)));
        items.push(json!({
            "id": id,
            "slot": slot,
            "count": 1,
            "known": known.is_some(),
            "name": known.map(|item| item.name.clone()),
            "rarity": known.map(|item| item.rarity),
            "level": known.map(|item| item.level),
            "craftable": catalog.has_recipe(*id),
            "iconId": icon_id,
            "icon": icon_id.map(icon_pack::item_icon_path),
        }));
    }
    let icon_ids: Vec<u64> = items.iter().filter_map(|item| item["iconId"].as_u64()).collect();
    let handle = app.clone();
    icon_pack::fetch_item_icons(&icon_pack::dir(&state.data_dir), icon_ids, move || item_icons_arrived(&handle));
    Ok(json!({
        "site": build.site,
        "name": build.name,
        "level": build.level,
        "url": canonical,
        "items": items,
        // No items known at all: the pack hasn't come yet, not these items.
        "packReady": catalog.knows_items(),
    }))
}

#[derive(serde::Deserialize)]
pub struct ImportChoice {
    id: u64,
    /// "craft": its resources; anything else: the item itself.
    mode: String,
    quantity: u64,
}

#[derive(serde::Deserialize)]
pub struct ImportSource {
    url: String,
    name: String,
    site: String,
    level: Option<u64>,
    /// Its equipment left unticked (game ids).
    #[serde(default)]
    skipped: Vec<u64>,
}

/// The items of an imported (or synced) build the user ticked: to craft, or
/// to farm as such — all tied to the build, replacing what came from it
/// before. Everything is checked first: nothing is written unless all of it
/// can be.
#[tauri::command]
pub fn farm_import(app: AppHandle, state: State<AppState>, items: Vec<ImportChoice>, build: ImportSource) -> Result<(), String> {
    // A builder's build, saved by its canonical link (never a string as sent).
    let source = crate::build_import::parse_link(&build.url)?;
    if matches!(source, crate::build_import::Source::Stratfu(_)) {
        return Err("Ce site ne laisse pas lire ses builds.".into());
    }
    let url = source.canonical_url();

    let mut goals = Vec::new();
    let mut alone: Vec<(String, u64)> = Vec::new();
    let mut errors = Vec::new();
    let catalog = state.catalog();
    for choice in &items {
        let quantity = choice.quantity.max(1);
        let Some(item) = catalog.craft_item(choice.id) else {
            errors.push(format!("Objet {} inconnu", choice.id));
            continue;
        };
        if choice.mode == "craft" {
            match craft_goal(&catalog, choice.id, quantity) {
                Ok(spec) => goals.push(spec),
                Err(error) => errors.push(format!("{} : {error}", item.name)),
            }
        } else {
            match alone.iter_mut().find(|(name, _)| *name == item.name) {
                Some((_, total)) => *total += quantity,
                None => alone.push((item.name.clone(), quantity)),
            }
        }
    }
    if !errors.is_empty() {
        return Err(format!("Rien n'a été ajouté. {}", errors.join(" · ")));
    }

    let build = crate::farm_list::FarmBuild {
        url,
        name: build.name,
        site: build.site,
        level: build.level,
        hidden: false,
        skipped: build.skipped,
    };
    let result = state.core.lock_safe().farm_list.import_build(build, &goals, &alone);
    farm_edited(&app);
    result
}

/// Drag and drop in the farm list (see FarmList::move_entry).
#[tauri::command]
pub fn farm_move(
    app: AppHandle,
    state: State<AppState>,
    kind: String,
    key: String,
    build: Option<String>,
    before: Option<String>,
) -> Result<(), String> {
    let result = state.core.lock_safe().farm_list.move_entry(&kind, &key, build.as_deref(), before.as_deref());
    farm_edited(&app);
    result
}

/// "Masquer" / "Afficher" in the farm list: kept out of the farm window or not.
#[tauri::command]
pub fn farm_set_hidden(app: AppHandle, state: State<AppState>, kind: String, key: String, hidden: bool) -> Result<(), String> {
    let result = state.core.lock_safe().farm_list.set_hidden(&kind, &key, hidden);
    farm_edited(&app);
    result
}

/// "Plus besoin" on a whole imported build.
#[tauri::command]
pub fn farm_remove_build(app: AppHandle, state: State<AppState>, url: String) -> Result<(), String> {
    let result = state.core.lock_safe().farm_list.remove_build(&url);
    farm_edited(&app);
    result
}

/// A build's link, in the browser — only a known builder's.
#[tauri::command]
pub fn open_build_link(url: String) -> Result<(), String> {
    if !crate::build_import::is_builder_link(&url) {
        return Err("Lien non reconnu.".into());
    }
    #[cfg(windows)]
    {
        // The link is a plain https URL of a known site (checked above).
        std::process::Command::new("explorer").arg(&url).spawn().map(|_| ()).map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        tauri_plugin_opener::open_url(&url, None::<&str>).map_err(|e| e.to_string())
    }
}

/// The Ko-fi page, in the browser: a fixed URL, never one from the page.
#[tauri::command]
pub fn open_donate_link() -> Result<(), String> {
    const URL: &str = "https://ko-fi.com/utruna";
    #[cfg(windows)]
    {
        std::process::Command::new("explorer").arg(URL).spawn().map(|_| ()).map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        tauri_plugin_opener::open_url(URL, None::<&str>).map_err(|e| e.to_string())
    }
}

/// One click, from item to craft back to item to farm.
#[tauri::command]
pub fn farm_goal_to_item(app: AppHandle, state: State<AppState>, id: u64) -> Result<(), String> {
    let result = state.core.lock_safe().farm_list.goal_to_item(id);
    farm_edited(&app);
    result
}

/// "Plus besoin" on an item to craft.
#[tauri::command]
pub fn farm_remove_goal(app: AppHandle, state: State<AppState>, id: u64) -> Result<(), String> {
    let result = state.core.lock_safe().farm_list.remove_goal(id);
    farm_edited(&app);
    result
}

/// Where the icon pack stands, for "OBS & diagnostic".
#[tauri::command]
pub fn get_pack_status(state: State<AppState>) -> Value {
    icon_pack::status_json(&icon_pack::dir(&state.data_dir))
}

/// Item icons came in: both windows that show items redraw, whichever asked
/// for them (an icon is downloaded once, for whoever needs it first).
fn item_icons_arrived(app: &AppHandle) {
    let _ = app.emit_to(RECAP_WINDOW, "recap:changed", ());
    farm_edited(app);
}

/// The farm window follows the list's edits made in the recap.
fn farm_edited(app: &AppHandle) {
    if app.get_webview_window(FARM_WINDOW).is_some() {
        let _ = app.emit_to(FARM_WINDOW, "farm:changed", ());
    }
}

/// For the "Suivi du farm" window (ui/farm). Like get_recap, fetches the
/// icons not downloaded yet.
#[tauri::command]
pub fn get_farm(app: AppHandle, state: State<AppState>) -> Value {
    let farm = state.core.lock_safe().farm_list.to_json(&state.catalog());
    let icon_ids: Vec<u64> = farm["items"]
        .as_array()
        .into_iter()
        .chain(farm["goals"].as_array())
        .flatten()
        .filter_map(|item| item["iconId"].as_u64())
        .collect();
    icon_pack::fetch_item_icons(&icon_pack::dir(&state.data_dir), icon_ids, move || item_icons_arrived(&app));
    farm
}

// Async: a window built from a synchronous command never gets its web view.
#[tauri::command]
pub async fn show_farm_list(app: AppHandle) {
    crate::show_farm_list(&app);
}

// Async, like show_farm_list.
#[tauri::command]
pub async fn show_farm(app: AppHandle) {
    crate::show_farm_window(&app);
}

/// The farm window's pin: on top of the game, or a window like the others.
#[tauri::command]
pub fn set_farm_on_top(app: AppHandle, on_top: bool) {
    if let Some(window) = app.get_webview_window(FARM_WINDOW) {
        let _ = window.set_always_on_top(on_top);
    }
}

/// The recap showed this fight: it's no longer "nouveau".
#[tauri::command]
pub fn mark_fight_seen(app: AppHandle, state: State<AppState>, id: u64) {
    let unseen = {
        let mut core = state.core.lock_safe();
        core.tracker.recorder.mark_seen(id);
        core.tracker.recorder.has_unseen()
    };
    if app.get_webview_window(SETTINGS_WINDOW).is_some() {
        let _ = app.emit_to(SETTINGS_WINDOW, "recap:unseen", unseen);
    }
}

/// The recap's bin: forgets a finished fight.
#[tauri::command]
pub fn delete_fight(app: AppHandle, state: State<AppState>, id: u64) -> bool {
    let (deleted, unseen) = {
        let mut core = state.core.lock_safe();
        let deleted = core.tracker.recorder.delete(id);
        // A saved fight goes from the disk too.
        if let Some(saved) = core.saved_fights.saved_id_of(id) {
            core.saved_fights.delete(saved);
        }
        (deleted, core.tracker.recorder.has_unseen())
    };
    if app.get_webview_window(SETTINGS_WINDOW).is_some() {
        let _ = app.emit_to(SETTINGS_WINDOW, "recap:unseen", unseen);
    }
    deleted
}

#[tauri::command]
pub fn has_unseen_fights(state: State<AppState>) -> bool {
    state.core.lock_safe().tracker.recorder.has_unseen()
}

#[tauri::command]
pub async fn show_recap(app: AppHandle) {
    crate::show_recap_window(&app);
}

#[tauri::command]
pub fn get_ingame_overlay(app: AppHandle) -> Value {
    ingame_window::status(&app)
}

// Async: a sync command runs on the main thread, and creating a window from
// there deadlocks on Windows.
#[tauri::command]
pub async fn set_ingame_overlay(app: AppHandle, enabled: bool) -> Value {
    ingame_window::set_enabled(&app, enabled);
    ingame_window::status(&app)
}


#[tauri::command]
pub async fn set_ingame_overlay_only_over_wakfu(app: AppHandle, only: bool) -> Value {
    ingame_window::set_only_over_wakfu(&app, only);
    ingame_window::status(&app)
}

/// The app's language: what's chosen ("auto" or a code), the game's (as last
/// seen in the log), the one shown, and those the app speaks.
#[tauri::command]
pub fn get_language(state: State<AppState>) -> Value {
    let core = state.core.lock_safe();
    let settings = &core.settings;
    json!({
        "setting": settings.language(),
        "game": settings.game_language(),
        "lang": crate::i18n::effective(settings.language(), settings.game_language()),
        "languages": crate::i18n::UI_LANGUAGES,
    })
}

/// "auto" or one of the languages the app speaks.
#[tauri::command]
pub fn set_language(app: AppHandle, state: State<AppState>, language: String) -> Result<(), String> {
    if language != crate::i18n::AUTO && !crate::i18n::UI_LANGUAGES.contains(&language.as_str()) {
        return Err(format!("unknown language: {language}"));
    }
    state.core.lock_safe().settings.set_language(&language);
    crate::i18n::apply(&app);
    Ok(())
}
