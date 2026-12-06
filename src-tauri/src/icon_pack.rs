//! Spell icons fresher than the ones shipped with the app: a pack published on
//! the repo's `icons-pack` branch (version.txt + pack.json), downloaded at
//! startup into the data folder when its version changed, and used as soon
//! as it's installed (the app rebuilds its catalog then, see `spawn_update`).
//! The pack only adds to (or refreshes) data/spellIcons.json: spells it lacks
//! keep their shipped icon. Where it stands is kept for the diagnostic page
//! (see `status_json`).
//!
//! Its icons are served as `assets/pack/spells/<id>.png`, by every window and
//! the OBS overlay alike: `PackAssets` puts them in front of the files
//! embedded in the exe.
//!
//! The pack also names the game's items (name -> icon id), for the loot shown
//! in the recap. Item icons are far too many to ship in pack.json: each is a
//! file of the branch (`items/<id>.png`), downloaded the first time a looted
//! item needs it and kept in `<pack>/items/`, served as
//! `assets/pack/items/<id>.png`.

use base64::Engine;
use serde_json::{Map, Value};
use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use serde_json::json;
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::{App, Assets, Runtime};

use crate::catalog::{CLASSES, SHARED_SPELLS_CLASS};

/// Follows the repo if it's renamed (GitHub redirects), but better updated then.
const PACK_URL: &str = "https://raw.githubusercontent.com/Utruna/wakfu-combo-overlay/icons-pack";
const DIR_NAME: &str = "icon-pack";
const ASSET_PREFIX: &str = "assets/pack/";
const SPELLS_FILE: &str = "spells.json";
const ITEMS_FILE: &str = "items.json";
const CRAFTS_FILE: &str = "crafts.json";
const NAMES_FILE: &str = "names.json";
const ITEMS_DIR: &str = "items";
const VERSION_FILE: &str = "version.txt";
/// The pack is a few MB; anything far bigger isn't it.
const MAX_PACK_BYTES: usize = 64 * 1024 * 1024;
/// For one item icon, or version.txt.
const TIMEOUT: Duration = Duration::from_secs(60);
/// pack.json is several MB: a slow connection gets the time it needs.
const PACK_TIMEOUT: Duration = Duration::from_secs(15 * 60);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
/// A failed check is tried again after these waits (a connection that
/// wasn't up yet at startup, a download cut off…).
const RETRY_AFTER: [Duration; 3] = [Duration::from_secs(30), Duration::from_secs(120), Duration::from_secs(600)];

/// Where the pack stands, for the diagnostic page.
#[derive(Debug, Default, Clone)]
struct PackStatus {
    /// The version installed (read at startup, then the one downloaded).
    version: Option<String>,
    /// Checking or downloading right now.
    busy: bool,
    /// The last check worked (the pack is the latest).
    checked: bool,
    /// The last check failed: why.
    error: Option<String>,
}

static STATUS: LazyLock<Mutex<PackStatus>> = LazyLock::new(|| Mutex::new(PackStatus::default()));

fn set_status(change: impl FnOnce(&mut PackStatus)) {
    if let Ok(mut status) = STATUS.lock() {
        change(&mut status);
    }
}

/// For the diagnostic page: `{ version, busy, checked, error, items }`
/// (`items`: whether the installed pack knows the game's items).
pub fn status_json(pack_dir: &Path) -> Value {
    let status = STATUS.lock().map(|s| s.clone()).unwrap_or_default();
    json!({
        "version": status.version,
        "busy": status.busy,
        "checked": status.checked,
        "error": status.error,
        "items": pack_dir.join(CRAFTS_FILE).is_file(),
    })
}

pub fn dir(data_dir: &Path) -> PathBuf {
    data_dir.join(DIR_NAME)
}

/// The icon path the catalog gives a pack spell.
pub fn spell_icon_path(icon_id: u64) -> String {
    format!("{ASSET_PREFIX}spells/{icon_id}.png")
}

/// The icon path the recap gives a looted item.
pub fn item_icon_path(icon_id: u64) -> String {
    format!("{ASSET_PREFIX}{ITEMS_DIR}/{icon_id}.png")
}

/// The cached pack's items: name -> icon id. Empty when there's no (readable)
/// pack, or one from before items were added.
pub fn load_items(pack_dir: &Path) -> HashMap<String, u64> {
    let Ok(text) = std::fs::read_to_string(pack_dir.join(ITEMS_FILE)) else { return HashMap::new() };
    let table: Map<String, Value> = serde_json::from_str(&text).unwrap_or_default();
    table.into_iter().filter_map(|(name, id)| Some((name, id.as_u64()?))).collect()
}

/// The cached pack's recipes (see catalog::Crafts::from_json). Empty when
/// there's no pack, or one from before recipes were added.
pub fn load_crafts(pack_dir: &Path) -> crate::catalog::Crafts {
    let value = std::fs::read_to_string(pack_dir.join(CRAFTS_FILE))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .unwrap_or(Value::Null);
    crate::catalog::Crafts::from_json(&value)
}

/// The cached pack's English/Spanish names: language -> { "spells": { French
/// name: name }, "items": { … } }. Empty without a pack, or one from before
/// names were added.
pub fn load_names(pack_dir: &Path) -> Map<String, Value> {
    std::fs::read_to_string(pack_dir.join(NAMES_FILE))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// The cached pack's spells: class -> spell name -> icon id, only for the
/// classes the app knows. None when there's no (readable) pack.
pub fn load_spells(pack_dir: &Path) -> Option<Map<String, Value>> {
    let text = std::fs::read_to_string(pack_dir.join(SPELLS_FILE)).ok()?;
    let table: Map<String, Value> = serde_json::from_str(&text).ok()?;
    Some(table.into_iter().filter(|(class, spells)| known_class(class) && spells.is_object()).collect())
}

fn known_class(class: &str) -> bool {
    class == SHARED_SPELLS_CLASS || CLASSES.contains(&class)
}

/// `spells/<digits>.png` or `items/<digits>.png`, the only kinds of file a
/// pack holds.
fn pack_file(pack_dir: &Path, key: &str) -> Option<PathBuf> {
    let rest = key.trim_start_matches('/').strip_prefix(ASSET_PREFIX)?;
    let (folder, name) = rest.split_once('/')?;
    if folder != "spells" && folder != ITEMS_DIR {
        return None;
    }
    let id = name.strip_suffix(".png")?;
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some(pack_dir.join(folder).join(name))
}

/// A pack icon by its served path (`assets/pack/…`), None for any other
/// path or an icon not cached.
pub fn read_pack_file(pack_dir: &Path, key: &str) -> Option<Vec<u8>> {
    std::fs::read(pack_file(pack_dir, key)?).ok()
}

/// Item icons already asked for this session (downloaded, on their way, or
/// missing from the branch): never asked twice.
static REQUESTED_ITEMS: LazyLock<Mutex<HashSet<u64>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

/// Item icons downloaded at once: enough to fill a farm list in a second or
/// two, without hammering the host.
const PARALLEL_ITEM_FETCHES: usize = 8;
/// While icons are coming in, `arrived` runs at most this often (each run
/// redraws whole windows), and once more after the last one.
const ARRIVED_EVERY: Duration = Duration::from_millis(400);

/// Downloads the icons of these items that aren't cached yet, in the
/// background, several at a time; `arrived` runs as they come in (to redraw
/// what shows them).
pub fn fetch_item_icons(
    pack_dir: &Path,
    icon_ids: impl IntoIterator<Item = u64>,
    arrived: impl Fn() + Send + Sync + 'static,
) {
    let dir = pack_dir.join(ITEMS_DIR);
    let wanted: Vec<u64> = {
        let Ok(mut requested) = REQUESTED_ITEMS.lock() else { return };
        icon_ids
            .into_iter()
            .filter(|id| !dir.join(format!("{id}.png")).is_file() && requested.insert(*id))
            .collect()
    };
    if wanted.is_empty() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            let _ = rustls::crypto::ring::default_provider().install_default();
        }
        let Ok(client) = reqwest::Client::builder().timeout(TIMEOUT).build() else { return };
        if std::fs::create_dir_all(&dir).is_err() {
            return;
        }
        let slots = std::sync::Arc::new(tokio::sync::Semaphore::new(PARALLEL_ITEM_FETCHES));
        let mut downloads = tokio::task::JoinSet::new();
        for id in wanted {
            let (client, dir, slots) = (client.clone(), dir.clone(), slots.clone());
            downloads.spawn(async move {
                let _slot = slots.acquire_owned().await.ok()?;
                fetch_item_icon(&client, &dir, id).await
            });
        }
        let mut unshown = false;
        let mut last_shown = std::time::Instant::now();
        while let Some(result) = downloads.join_next().await {
            if matches!(result, Ok(Some(()))) {
                unshown = true;
            }
            if unshown && last_shown.elapsed() >= ARRIVED_EVERY {
                arrived();
                unshown = false;
                last_shown = std::time::Instant::now();
            }
        }
        if unshown {
            arrived();
        }
    });
}

/// One item icon into the cache; Some once it's there.
async fn fetch_item_icon(client: &reqwest::Client, dir: &Path, id: u64) -> Option<()> {
    match fetch(client, &format!("{ITEMS_DIR}/{id}.png")).await {
        // Only a PNG is kept (not an error page).
        Ok(png) if png.starts_with(b"\x89PNG") => {
            let path = dir.join(format!("{id}.png"));
            let tmp = dir.join(format!("{id}.png.tmp"));
            match std::fs::write(&tmp, &png).and_then(|()| std::fs::rename(&tmp, &path)) {
                Ok(()) => Some(()),
                Err(error) => {
                    eprintln!("[icon_pack] Item icon {id}: {error}");
                    None
                }
            }
        }
        Ok(_) => {
            eprintln!("[icon_pack] Item icon {id}: not a PNG");
            None
        }
        Err(error) => {
            eprintln!("[icon_pack] Item icon {error}");
            None
        }
    }
}

/// Puts the cached pack's icons in front of the exe's embedded files, for the
/// windows and (through the asset resolver) the OBS overlay.
pub fn put_in_front<R: Runtime>(context: &mut tauri::Context<R>, pack_dir: PathBuf) {
    let embedded = context.set_assets(Box::new(NoAssets));
    context.set_assets(Box::new(PackAssets { embedded, pack_dir }));
}

struct PackAssets<R: Runtime> {
    embedded: Box<dyn Assets<R>>,
    pack_dir: PathBuf,
}

/// Holds the context's place for the instant its assets are swapped.
struct NoAssets;

impl<R: Runtime> Assets<R> for NoAssets {
    fn get(&self, _key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }

    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

impl<R: Runtime> Assets<R> for PackAssets<R> {
    fn setup(&self, app: &App<R>) {
        self.embedded.setup(app);
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        match pack_file(&self.pack_dir, key.as_ref()) {
            Some(_) => read_pack_file(&self.pack_dir, key.as_ref()).map(Cow::Owned),
            None => self.embedded.get(key),
        }
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        self.embedded.iter()
    }

    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.embedded.csp_hashes(html_path)
    }
}

/// Checks for a newer pack in the background, tried again a few times if it
/// fails; `installed` runs once a newer one is in (to use it right away).
pub fn spawn_update(pack_dir: PathBuf, installed: impl FnOnce() + Send + 'static) {
    let version = std::fs::read_to_string(pack_dir.join(VERSION_FILE)).ok().map(|v| v.trim().to_string());
    set_status(|s| s.version = version.filter(|v| !v.is_empty()));
    tauri::async_runtime::spawn(async move {
        let mut waits = RETRY_AFTER.iter();
        loop {
            set_status(|s| s.busy = true);
            match update(&pack_dir).await {
                Ok(Some(version)) => {
                    println!("[icon_pack] Pack {version} installed");
                    set_status(|s| *s = PackStatus { version: Some(version), busy: false, checked: true, error: None });
                    installed();
                    return;
                }
                Ok(None) => {
                    set_status(|s| {
                        s.busy = false;
                        s.checked = true;
                        s.error = None;
                    });
                    return;
                }
                Err(error) => {
                    eprintln!("[icon_pack] Update check failed: {error}");
                    set_status(|s| {
                        s.busy = false;
                        s.error = Some(error);
                    });
                    match waits.next() {
                        Some(wait) => tokio::time::sleep(*wait).await,
                        None => return,
                    }
                }
            }
        }
    });
}

async fn update(pack_dir: &Path) -> Result<Option<String>, String> {
    // Same TLS setup as the updater plugin (reqwest without a built-in provider).
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::Client::builder().timeout(TIMEOUT).build().map_err(|e| e.to_string())?;
    let pack_client = reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(PACK_TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?;

    let remote = fetch(&client, VERSION_FILE).await?;
    let remote = String::from_utf8_lossy(&remote).trim().to_string();
    let local = std::fs::read_to_string(pack_dir.join(VERSION_FILE)).unwrap_or_default();
    if remote.is_empty() || remote == local.trim() {
        return Ok(None);
    }

    let pack: Value = serde_json::from_slice(&fetch(&pack_client, "pack.json").await?).map_err(|e| e.to_string())?;
    let version = install(pack_dir, &pack)?;
    Ok(Some(version))
}

async fn fetch(client: &reqwest::Client, file: &str) -> Result<Vec<u8>, String> {
    let response = client
        .get(format!("{PACK_URL}/{file}"))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|e| format!("{file}: {e}"))?;
    let bytes = response.bytes().await.map_err(|e| format!("{file}: {e}"))?;
    if bytes.len() > MAX_PACK_BYTES {
        return Err(format!("{file}: too big ({} bytes)", bytes.len()));
    }
    Ok(bytes.to_vec())
}

/// Writes the pack next to the cached one, then swaps them, so a failure
/// halfway leaves the previous pack whole. Returns the installed version.
///
/// pack.json: `{ "version": "…", "spells": { class: { name: iconId } },
/// "icons": { iconId: "<base64 png>" }, "items": { name: iconId },
/// "crafts": { … } }` ("items" and "crafts" optional). The item icons downloaded so far are kept.
pub fn install(pack_dir: &Path, pack: &Value) -> Result<String, String> {
    let version = pack.get("version").and_then(Value::as_str).filter(|v| !v.trim().is_empty());
    let version = version.ok_or("pack without a version")?.trim().to_string();
    let spells = pack.get("spells").and_then(Value::as_object).ok_or("pack without spells")?;
    let icons = pack.get("icons").and_then(Value::as_object).ok_or("pack without icons")?;

    let staging = pack_dir.with_extension("new");
    let _ = std::fs::remove_dir_all(&staging);
    let written = (|| -> Result<(), String> {
        let icons_dir = staging.join("spells");
        std::fs::create_dir_all(&icons_dir).map_err(|e| e.to_string())?;

        let mut table = Map::new();
        for (class, class_spells) in spells.iter().filter(|(class, _)| known_class(class)) {
            let class_spells: Map<String, Value> = class_spells
                .as_object()
                .into_iter()
                .flatten()
                .filter(|(_, id)| id.as_u64().is_some_and(|id| icons.contains_key(&id.to_string())))
                .map(|(name, id)| (name.clone(), id.clone()))
                .collect();
            table.insert(class.clone(), Value::Object(class_spells));
        }

        for (id, data) in icons {
            if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
                continue;
            }
            let Some(png) = data.as_str().and_then(|d| base64::engine::general_purpose::STANDARD.decode(d).ok()) else {
                continue;
            };
            std::fs::write(icons_dir.join(format!("{id}.png")), png).map_err(|e| e.to_string())?;
        }

        let table = serde_json::to_string(&table).map_err(|e| e.to_string())?;
        std::fs::write(staging.join(SPELLS_FILE), table).map_err(|e| e.to_string())?;

        if let Some(items) = pack.get("items").and_then(Value::as_object) {
            let items: Map<String, Value> =
                items.iter().filter(|(_, id)| id.as_u64().is_some()).map(|(n, id)| (n.clone(), id.clone())).collect();
            let items = serde_json::to_string(&items).map_err(|e| e.to_string())?;
            std::fs::write(staging.join(ITEMS_FILE), items).map_err(|e| e.to_string())?;
        }
        if let Some(names) = pack.get("names").filter(|n| n.is_object()) {
            let names = serde_json::to_string(names).map_err(|e| e.to_string())?;
            std::fs::write(staging.join(NAMES_FILE), names).map_err(|e| e.to_string())?;
        }
        if let Some(crafts) = pack.get("crafts").filter(|c| c.is_object()) {
            let crafts = serde_json::to_string(crafts).map_err(|e| e.to_string())?;
            std::fs::write(staging.join(CRAFTS_FILE), crafts).map_err(|e| e.to_string())?;
        }
        std::fs::write(staging.join(VERSION_FILE), &version).map_err(|e| e.to_string())
    })();
    if let Err(error) = written {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(error);
    }

    // Downloaded item icons aren't in pack.json: they move to the new pack.
    let _ = std::fs::rename(pack_dir.join(ITEMS_DIR), staging.join(ITEMS_DIR));
    let _ = std::fs::remove_dir_all(pack_dir);
    std::fs::rename(&staging, pack_dir).map_err(|e| e.to_string())?;
    Ok(version)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn serves_only_numbered_spell_icons() {
        let dir = Path::new("pack");
        assert_eq!(pack_file(dir, "/assets/pack/spells/2282.png"), Some(dir.join("spells").join("2282.png")));
        assert_eq!(pack_file(dir, "assets/pack/spells/2282.png"), Some(dir.join("spells").join("2282.png")));
        assert_eq!(pack_file(dir, "/assets/pack/spells/../x.png"), None);
        assert_eq!(pack_file(dir, "/assets/pack/version.txt"), None);
        assert_eq!(pack_file(dir, "/assets/icons/feca/2282.png"), None);
        assert_eq!(pack_file(dir, "/assets/pack/spells/.png"), None);
        assert_eq!(pack_file(dir, "/assets/pack/items/13330368.png"), Some(dir.join("items").join("13330368.png")));
        assert_eq!(pack_file(dir, "/assets/pack/items/../x.png"), None);
        assert_eq!(pack_file(dir, "/assets/pack/other/1.png"), None);
    }

    #[test]
    fn installs_a_pack_and_keeps_only_known_classes_and_present_icons() {
        let root = std::env::temp_dir().join(format!("taktik-pack-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let pack_dir = dir(&root);

        let png = base64::engine::general_purpose::STANDARD.encode(b"png");
        let pack = json!({
            "version": "1.2.3",
            "spells": {
                "feca": { "Goutte": 2282, "Sans icône": 9999 },
                "inconnue": { "X": 2282 },
                "commun": { "Os à Moelle": 6327 },
            },
            "icons": { "2282": png, "6327": png, "../evil": png },
            "items": { "Jeton Imparfait": 64920968, "Cassé": "x" },
        });
        assert_eq!(install(&pack_dir, &pack).unwrap(), "1.2.3");
        let items = load_items(&pack_dir);
        assert_eq!(items.get("Jeton Imparfait"), Some(&64920968));
        assert_eq!(items.len(), 1);

        // A downloaded item icon survives the next pack.
        std::fs::create_dir_all(pack_dir.join(ITEMS_DIR)).unwrap();
        std::fs::write(pack_dir.join("items/64920968.png"), b"png").unwrap();
        assert_eq!(install(&pack_dir, &pack).unwrap(), "1.2.3");
        assert_eq!(std::fs::read(pack_dir.join("items/64920968.png")).unwrap(), b"png");

        let spells = load_spells(&pack_dir).unwrap();
        assert_eq!(spells["feca"], json!({ "Goutte": 2282 }));
        assert_eq!(spells["commun"], json!({ "Os à Moelle": 6327 }));
        assert!(!spells.contains_key("inconnue"));
        assert_eq!(std::fs::read(pack_dir.join("spells/2282.png")).unwrap(), b"png");
        assert!(!root.join("evil").exists());
        assert_eq!(std::fs::read_to_string(pack_dir.join(VERSION_FILE)).unwrap(), "1.2.3");

        // A broken pack leaves the installed one alone.
        assert!(install(&pack_dir, &json!({ "version": "2" })).is_err());
        assert_eq!(std::fs::read_to_string(pack_dir.join(VERSION_FILE)).unwrap(), "1.2.3");

        let _ = std::fs::remove_dir_all(&root);
    }
}
