//! Runtime state shared by the log-reader thread, the overlay server and the
//! settings window's commands — and what turns log events into overlay events.

use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::thread::{self, JoinHandle};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

use crate::catalog::Catalog;
use crate::log_reader::{now_ms, CastEvent, LogEvent, WakfuCombatLogReader};
use crate::matcher::find_hero_index;
use crate::overlay_server::{FileSource, HudHandler, OverlayHub, OverlayServer};
use crate::farm_list::FarmList;
use crate::saved_fights::SavedFights;
use crate::settings::SettingsStore;
use crate::turn_tracker::{CombatTurnTracker, TurnUpdateKind};

/// Locks a mutex even if a panicking thread poisoned it: the data here (plain
/// settings and counters) stays usable, and one failed thread shouldn't take
/// every command of the app down with it.
pub trait LockExt<T> {
    fn lock_safe(&self) -> std::sync::MutexGuard<'_, T>;
}

impl<T> LockExt<T> for Mutex<T> {
    fn lock_safe(&self) -> std::sync::MutexGuard<'_, T> {
        self.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// How often the log is checked for new lines.
const LOG_POLL_INTERVAL: Duration = Duration::from_millis(300);

pub const SETTINGS_WINDOW: &str = "settings";
pub const RECAP_WINDOW: &str = "recap";
/// The small always-on-top "Suivi du farm" window (ui/farm).
pub const FARM_WINDOW: &str = "farm";

pub struct Core {
    pub settings: SettingsStore,
    pub tracker: CombatTurnTracker,
    /// When a tracked hero's cast last reached the overlay, for diagnostics.
    pub last_cast_at: Option<i64>,
    /// Why the overlay server isn't listening, or None when it is.
    pub overlay_error: Option<String>,
    pub obs_loader_path: Option<PathBuf>,
    /// Fights kept from the recap across sessions.
    pub saved_fights: SavedFights,
    /// The recap's farm list (items to gather, and how many so far).
    pub farm_list: FarmList,
}

pub struct AppState {
    pub core: Mutex<Core>,
    /// What the icon pack knows (spells, items, recipes): replaced as soon as
    /// a newer pack is installed, see `catalog`.
    pub(crate) catalog: RwLock<Arc<Catalog>>,
    pub hub: Arc<OverlayHub>,
    pub files: FileSource,
    /// Answers the in-game window's clicks (see overlay_server::HudRequest).
    pub hud: HudHandler,
    pub overlay: Mutex<Option<OverlayServer>>,
    /// Held while the overlay port is being changed, so two changes can't interleave.
    pub port_change: tokio::sync::Mutex<()>,
    pub reader: Mutex<Option<LogReaderThread>>,
    /// %APPDATA%\Taktik — settings.json and the OBS loader page.
    pub data_dir: PathBuf,
}

impl AppState {
    pub fn new_catalog(catalog: Catalog) -> RwLock<Arc<Catalog>> {
        RwLock::new(Arc::new(catalog))
    }

    /// The current catalog (kept as long as the caller needs it, even if a
    /// newer pack replaces it meanwhile).
    pub fn catalog(&self) -> Arc<Catalog> {
        self.catalog.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// A newer pack just installed: what it knows, from now on.
    pub fn replace_catalog(&self, catalog: Catalog) {
        *self.catalog.write().unwrap_or_else(|e| e.into_inner()) = Arc::new(catalog);
    }

    /// The display config the overlay needs: the layout plus the icons.
    pub fn overlay_config(&self, layout: &Value) -> Value {
        self.hub.set_obs_enabled(layout.get("obsEnabled") != Some(&Value::Bool(false)));
        let mut config = layout.as_object().cloned().unwrap_or_default();
        config.insert("classIcons".into(), Value::Object(self.catalog().class_icons.clone()));
        config.insert("previewPool".into(), self.catalog().preview_pool.clone());
        let lang = {
            let core = self.core.lock_safe();
            crate::i18n::effective(core.settings.language(), core.settings.game_language())
        };
        config.insert("language".into(), json!(lang));
        Value::Object(config)
    }

    pub async fn start_overlay(&self, port: u16) -> Result<OverlayServer, String> {
        OverlayServer::start(port, self.hub.clone(), self.files.clone(), self.hud.clone()).await
    }

    /// Saves a layout change and pushes it to every overlay (OBS and in-game).
    pub fn change_combo_layout(&self, change: &serde_json::Map<String, Value>) -> Value {
        let layout = self.core.lock_safe().settings.set_combo_layout(change);
        self.hub.broadcast_config(&self.overlay_config(&layout));
        layout
    }
}

/// The configured, currently tracked hero playing under this name.
fn tracked_hero<'a>(settings: &'a SettingsStore, character_name: &str) -> Option<&'a Value> {
    let heroes = settings.heroes();
    let hero = &heroes[find_hero_index(character_name, heroes)?];
    let key = hero.get("characterName").and_then(Value::as_str)?;
    settings.is_tracked(key).then_some(hero)
}

fn str_field<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

/// Sends an entry to the settings window's live activity panel (if open).
pub fn push_debug_event(app: &AppHandle, entry: Value) {
    if entry["status"] == "broadcast" {
        if let Some(state) = app.try_state::<AppState>() {
            let at = entry["timestamp"].as_i64().unwrap_or_else(now_ms);
            state.core.lock_safe().last_cast_at = Some(at);
        }
    }
    println!(
        "[debug] {} — {} -> {}",
        entry["status"].as_str().unwrap_or_default(),
        entry["characterName"].as_str().unwrap_or_default(),
        entry["spellName"].as_str().unwrap_or_default()
    );
    if app.get_webview_window(SETTINGS_WINDOW).is_some() {
        let _ = app.emit_to(SETTINGS_WINDOW, "debug:event", entry);
    }
}

fn handle_events(app: &AppHandle, state: &AppState, events: Vec<LogEvent>) {
    let mut debug_events = Vec::new();
    let recap_changed;
    let recap_unseen;
    let farmed;
    let mut language_changed = false;
    {
        let mut game_language = None;
        let mut core = state.core.lock_safe();
        let Core { settings, tracker, .. } = &mut *core;
        let is_ally = |name: &str| find_hero_index(name, settings.heroes()).is_some();
        for event in events {
            match event {
                LogEvent::Line(line) => {
                    // Only the tracked heroes' turns reach the overlay: a
                    // monster's or another player's turn leaves the last
                    // hero's total on screen until it fades.
                    for update in tracker.process_line(&line, &is_ally) {
                        let Some(hero) = tracked_hero(settings, &update.character_name) else { continue };
                        state.hub.broadcast_turn_damage(&json!({
                            "characterName": update.character_name,
                            "heroName": hero.get("name"),
                            "class": hero.get("class"),
                            "color": hero.get("color"),
                            "turnId": update.turn_id,
                            "total": update.total,
                            "fightTotal": update.fight_total,
                            "amount": update.amount.unwrap_or(0),
                            "heal": update.heal,
                            "fightHeal": update.fight_heal,
                            "armor": update.armor,
                            "fightArmor": update.fight_armor,
                            "ended": update.kind == TurnUpdateKind::End,
                            "timestamp": now_ms(),
                        }));
                    }
                }
                LogEvent::Cast(cast) => {
                    debug_events.push(handle_cast(state, settings, tracker, cast));
                }
                LogEvent::Language(language) => {
                    game_language = Some(language);
                }
            }
        }
        if let Some(language) = game_language {
            language_changed = settings.set_game_language(language);
        }
        let picked_up = tracker.recorder.take_picked_up();
        farmed = !picked_up.is_empty() && core.farm_list.picked_up(&picked_up);
        recap_changed = core.tracker.recorder.take_changed() || farmed;
        recap_unseen = core.tracker.recorder.has_unseen();
    }
    if language_changed {
        crate::i18n::apply(app);
    }
    for entry in debug_events {
        push_debug_event(app, entry);
    }
    if recap_changed {
        // The recap redraws itself; the settings' button shows "nouveau".
        if app.get_webview_window(RECAP_WINDOW).is_some() {
            let _ = app.emit_to(RECAP_WINDOW, "recap:changed", ());
        }
        if farmed && app.get_webview_window(FARM_WINDOW).is_some() {
            let _ = app.emit_to(FARM_WINDOW, "farm:changed", ());
        }
        if app.get_webview_window(SETTINGS_WINDOW).is_some() {
            let _ = app.emit_to(SETTINGS_WINDOW, "recap:unseen", recap_unseen);
        }
    }
}

/// Sends a tracked hero's cast to the overlay. Returns the activity-panel
/// entry describing what happened to it.
fn handle_cast(state: &AppState, settings: &SettingsStore, tracker: &CombatTurnTracker, cast: CastEvent) -> Value {
    // A summon's casts (Osamodas creature, Double Sram…) show up as its
    // summoner's — the tracker has already seen the summon line by now.
    let summoner = tracker.owner_of(&cast.character_name);
    let heroes = settings.heroes();
    let Some(index) = find_hero_index(summoner.as_deref().unwrap_or(&cast.character_name), heroes) else {
        // A random player or mob.
        return json!({
            "status": "ignored-unmatched",
            "characterName": cast.character_name,
            "spellName": cast.spell_name,
            "timestamp": cast.timestamp,
        });
    };
    let hero = &heroes[index];
    let hero_name = hero.get("name").cloned().unwrap_or(Value::Null);
    if !settings.is_tracked(str_field(hero, "characterName").unwrap_or_default()) {
        return json!({
            "status": "ignored-untracked",
            "characterName": cast.character_name,
            "heroName": hero_name,
            "spellName": cast.spell_name,
            "timestamp": cast.timestamp,
        });
    }

    let hero_class = str_field(hero, "class");
    // Summon spells (monster spells) mostly have no icon of their own: fall
    // back to the summoner's spell that brought the creature in.
    let catalog = state.catalog();
    let icon = catalog.spell_icon(hero_class, &cast.spell_name).or_else(|| {
        summoner.as_ref()?;
        let spell = tracker.summoning_spell_of(&cast.character_name)?;
        catalog.spell_icon(hero_class, &spell)
    });

    state.hub.broadcast_cast(&json!({
        "characterName": cast.character_name,
        "heroName": hero_name,
        "class": hero_class,
        "classIcon": catalog.class_icon(hero_class),
        "spellName": cast.spell_name,
        "summon": summoner.is_some(),
        "color": hero.get("color"),
        "timestamp": cast.timestamp,
        "icon": icon,
        "turnId": tracker.current_turn_id(),
    }));
    json!({
        "status": "broadcast",
        "characterName": cast.character_name,
        "heroName": hero_name,
        "heroClass": hero_class,
        "spellName": cast.spell_name,
        "summonOf": summoner,
        "iconMissing": icon.is_none(),
        "timestamp": cast.timestamp,
    })
}

/// The thread tailing wakfu.log. Stops (within one poll interval) when dropped.
pub struct LogReaderThread {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl LogReaderThread {
    pub fn start(app: AppHandle, logs_dir: PathBuf) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let stop_flag = stop.clone();
        let thread = thread::Builder::new()
            .name("log-reader".into())
            .stack_size(256 * 1024)
            .spawn(move || {
                let mut reader = WakfuCombatLogReader::new(&logs_dir);
                if logs_dir.is_dir() {
                    println!("[WakfuCombatLogReader] Watching {}", logs_dir.display());
                } else {
                    println!("[WakfuCombatLogReader] Logs dir not found (will keep polling): {}", logs_dir.display());
                }
                while !stop_flag.load(Ordering::Relaxed) {
                    let events = reader.scan();
                    if !events.is_empty() {
                        if let Some(state) = app.try_state::<AppState>() {
                            handle_events(&app, &state, events);
                        }
                    }
                    thread::park_timeout(LOG_POLL_INTERVAL);
                }
            })
            .expect("spawn log-reader thread");
        Self { stop, thread: Some(thread) }
    }
}

impl Drop for LogReaderThread {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            thread.thread().unpark();
            let _ = thread.join();
        }
    }
}
