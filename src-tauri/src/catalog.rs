//! The spell and class icons shipped with the app: data/spellIcons.json (built
//! by tools/scrape_spell_icons.js) and ui/assets/icons/classes/*.png — plus
//! the downloaded icon pack's spells (see icon_pack), on top.

use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

const SPELL_ICONS_JSON: &str = include_str!("../../data/spellIcons.json");

/// Every class the game has, by the id the settings page and the icon
/// folders use.
pub const CLASSES: [&str; 19] = [
    "feca", "osamodas", "enutrof", "sram", "xelor", "ecaflip", "eniripsa", "iop", "cra", "sadida",
    "sacrieur", "pandawa", "roublard", "zobal", "ouginak", "steamer", "eliotrope", "huppermage",
    "bellaphone",
];

/// The game's class ids, as the "[_FL_] … breed : N" join lines give them.
/// Checked against real fights: 6, 7, 8, 11, 13, 19; the others are the
/// game's published ids.
const BREEDS: [(&str, &str); 19] = [
    ("1", "feca"), ("2", "osamodas"), ("3", "enutrof"), ("4", "sram"), ("5", "xelor"), ("6", "ecaflip"),
    ("7", "eniripsa"), ("8", "iop"), ("9", "cra"), ("10", "sadida"), ("11", "sacrieur"), ("12", "pandawa"),
    ("13", "roublard"), ("14", "zobal"), ("15", "ouginak"), ("16", "steamer"), ("18", "eliotrope"),
    ("19", "huppermage"), ("20", "bellaphone"),
];

/// Spells any class can have (items, mounts…): they say nothing of the class.
pub const SHARED_SPELLS_CLASS: &str = "commun";

const PREVIEW_COLORS:[(u8, u8, u8); 6] =
    [(74, 144, 226), (220, 50, 50), (76, 175, 80), (171, 71, 188), (255, 167, 38), (38, 198, 218)];

pub struct Catalog {
    /// class -> spell name -> icon path (relative to ui/), in scraped order.
    spell_icons: Vec<(String, HashMap<String, String>)>,
    /// class -> emblem path (relative to ui/), for the classes that have one.
    pub class_icons: Map<String, Value>,
    /// One sample cast per class, for the settings page's overlay preview.
    pub preview_pool: Value,
    /// Item name (French, as the loot lines write it) -> icon id, from the
    /// icon pack (see icon_pack::load_items). Empty without a pack.
    item_icons: HashMap<String, u64>,
    /// The game's recipes (from Ankama's public game data, via the pack).
    crafts: Crafts,
    /// language -> { "spells": { French name: name }, "items": { … } }, from
    /// the pack (see icon_pack::load_names).
    names: Map<String, Value>,
}

/// An item a recipe names, as a product or an ingredient.
#[derive(Debug, Clone)]
pub struct CraftItem {
    pub name: String,
    /// The game's code: 0 Commun, 1 Inhabituel, 2 Rare, 3 Mythique,
    /// 4 Légendaire, 5 Relique, 6 Souvenir, 7 Épique.
    pub rarity: u64,
    pub level: u64,
    pub icon_id: Option<u64>,
}

#[derive(Debug, Default)]
pub struct Crafts {
    items: HashMap<u64, CraftItem>,
    /// Product id -> (how many one craft makes, [(ingredient id, quantity)]).
    recipes: HashMap<u64, (u64, Vec<(u64, u64)>)>,
}

/// The game's rarities, by code, as the game names them.
pub const RARITIES: [&str; 8] = ["Commun", "Inhabituel", "Rare", "Mythique", "Légendaire", "Relique", "Souvenir", "Épique"];

pub fn rarity_label(rarity: u64) -> &'static str {
    usize::try_from(rarity).ok().and_then(|r| RARITIES.get(r)).copied().unwrap_or("?")
}

/// One line of a craft plan.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlanItem {
    pub id: u64,
    pub name: String,
    pub quantity: u64,
    pub icon_id: Option<u64>,
    pub rarity: u64,
    /// The user has it already: not to farm (nor, for a crafted step,
    /// what it's made of).
    pub owned: bool,
}

/// What a craft takes: the things to farm (`items`) and, when broken down,
/// the crafted steps on the way (`steps`), which can be marked as owned too.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct CraftPlan {
    pub items: Vec<PlanItem>,
    pub steps: Vec<PlanItem>,
}

/// How deep a recipe is broken down at most (and what stops a loop).
const MAX_CRAFT_DEPTH: usize = 8;

impl Crafts {
    /// The pack's "crafts": `{ "items": { id: [name, rarity, level, gfx|null] },
    /// "recipes": { productId: [yield, [[ingredientId, quantity], …]] } }`.
    pub fn from_json(value: &Value) -> Self {
        let num = |v: &Value| v.as_u64();
        let items = value["items"]
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(id, item)| {
                Some((id.parse().ok()?, CraftItem {
                    name: item[0].as_str()?.to_string(),
                    rarity: num(&item[1]).unwrap_or(0),
                    level: num(&item[2]).unwrap_or(0),
                    icon_id: num(&item[3]),
                }))
            })
            .collect::<HashMap<u64, CraftItem>>();
        let recipes = value["recipes"]
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(id, recipe)| {
                let ingredients: Vec<(u64, u64)> = recipe[1]
                    .as_array()?
                    .iter()
                    .filter_map(|pair| Some((num(&pair[0])?, num(&pair[1])?)))
                    .filter(|(ingredient, quantity)| *quantity > 0 && items.contains_key(ingredient))
                    .collect();
                let product: u64 = id.parse().ok()?;
                (items.contains_key(&product) && !ingredients.is_empty())
                    .then(|| (product, (num(&recipe[0]).unwrap_or(1).max(1), ingredients)))
            })
            .collect();
        Self { items, recipes }
    }
}

impl Catalog {
    /// Adds the icon pack's items (name -> icon id).
    /// Adds the spells' and items' names in other languages.
    pub fn with_names(mut self, names: Map<String, Value>) -> Self {
        self.names = names;
        self
    }

    /// The spells' and items' names in this language, by French name, for
    /// the pages: `{ "spells": {…}, "items": {…} }` (empty in French).
    pub fn names_in(&self, lang: &str) -> Value {
        self.names.get(lang).cloned().unwrap_or_else(|| json!({ "spells": {}, "items": {} }))
    }

    /// An item's name in this language (its French name when unknown).
    pub fn item_name<'a>(&'a self, lang: &str, name: &'a str) -> &'a str {
        self.names.get(lang).and_then(|n| n["items"].get(name)).and_then(Value::as_str).unwrap_or(name)
    }

    /// The other way round, for the log read in another language (see log_lang).
    pub fn log_names(&self) -> crate::log_lang::Names {
        let mut names = crate::log_lang::Names::default();
        for (lang, tables) in &self.names {
            for (kind, into) in [("spells", &mut names.spells), ("items", &mut names.items)] {
                let reversed: HashMap<String, String> = tables[kind]
                    .as_object()
                    .into_iter()
                    .flatten()
                    .filter_map(|(french, other)| Some((other.as_str()?.to_string(), french.clone())))
                    .collect();
                into.insert(lang.clone(), reversed);
            }
        }
        names
    }

    pub fn with_items(mut self, items: HashMap<String, u64>) -> Self {
        self.item_icons = items;
        self
    }

    /// Adds the recipes. Items only they name become findable too, and their
    /// icons win: they're the game's current items, where the client's table
    /// can name an old one (with a generic icon) the same.
    pub fn with_crafts(mut self, crafts: Crafts) -> Self {
        let mut items: Vec<&CraftItem> = crafts.items.values().filter(|item| item.icon_id.is_some()).collect();
        // Several rarities of one name: the rarest's icon (usually all the same).
        items.sort_by_key(|item| item.rarity);
        for item in items {
            if let Some(icon_id) = item.icon_id {
                self.item_icons.insert(item.name.clone(), icon_id);
            }
        }
        self.crafts = crafts;
        self
    }

    /// Whether the pack's items and recipes are in (a pack from before them,
    /// or none yet: not).
    pub fn knows_items(&self) -> bool {
        !self.crafts.items.is_empty()
    }

    /// An item the recipes (or the equipment list) know, by its game id.
    pub fn craft_item(&self, id: u64) -> Option<&CraftItem> {
        self.crafts.items.get(&id)
    }

    pub fn has_recipe(&self, id: u64) -> bool {
        self.crafts.recipes.contains_key(&id)
    }

    /// The versions of an item, one per rarity (same name: the game's Rare
    /// and Mythique of a piece): (id, the item, whether it has a recipe), by
    /// rarity. Empty when none has a recipe (nothing to break down).
    pub fn craft_variants(&self, name: &str) -> Vec<(u64, &CraftItem, bool)> {
        let mut found: Vec<(u64, &CraftItem, bool)> = self
            .crafts
            .items
            .iter()
            .filter(|(_, item)| item.name == name)
            .map(|(id, item)| (*id, item, self.crafts.recipes.contains_key(id)))
            .collect();
        if !found.iter().any(|(_, _, craftable)| *craftable) {
            return Vec::new();
        }
        found.sort_by_key(|(id, item, _)| (item.rarity, item.level, *id));
        found
    }

    /// What `quantity` of item `id` takes: its recipe's ingredients, each
    /// broken down in turn when `decompose` (down to what has no recipe —
    /// what's dropped or gathered). `owned`: items the user already has —
    /// listed as such, and never broken down. By item, in order of first need.
    pub fn craft_plan(&self, id: u64, quantity: u64, decompose: bool, owned: &HashSet<u64>) -> CraftPlan {
        let mut plan = CraftPlan::default();
        let mut stack = vec![id];
        if let Some((makes, ingredients)) = self.crafts.recipes.get(&id) {
            let crafts = quantity.div_ceil(*makes);
            for (ingredient, per_craft) in ingredients {
                self.need(*ingredient, per_craft * crafts, decompose, owned, &mut stack, &mut plan);
            }
        }
        plan
    }

    fn need(&self, id: u64, quantity: u64, decompose: bool, owned: &HashSet<u64>, stack: &mut Vec<u64>, plan: &mut CraftPlan) {
        let Some(item) = self.crafts.items.get(&id) else { return };
        let is_owned = owned.contains(&id);
        let recipe = self
            .crafts
            .recipes
            .get(&id)
            .filter(|_| decompose && stack.len() < MAX_CRAFT_DEPTH && !stack.contains(&id));
        let line = |list: &mut Vec<PlanItem>| match list.iter_mut().find(|line| line.id == id) {
            Some(line) => line.quantity += quantity,
            None => list.push(PlanItem {
                id,
                name: item.name.clone(),
                quantity,
                icon_id: item.icon_id.or_else(|| self.item_icon_id(&item.name)),
                rarity: item.rarity,
                owned: is_owned,
            }),
        };
        match recipe {
            Some((makes, ingredients)) => {
                line(&mut plan.steps);
                if is_owned {
                    return;
                }
                let crafts = quantity.div_ceil(*makes);
                stack.push(id);
                for (ingredient, per_craft) in ingredients {
                    self.need(*ingredient, per_craft * crafts, decompose, owned, stack, plan);
                }
                stack.pop();
            }
            None => line(&mut plan.items),
        }
    }

    /// The icon id of a looted item, if the pack knows it.
    pub fn item_icon_id(&self, name: &str) -> Option<u64> {
        self.item_icons.get(name).copied()
    }

    /// Items whose name in `lang` holds `query` (case and accents aside):
    /// the ones starting with it first, then the shortest names, at most
    /// `limit`. Each as (French name, name in `lang`, icon id).
    pub fn search_items(&self, query: &str, limit: usize, lang: &str) -> Vec<(&str, &str, u64)> {
        let query = fold(query.trim());
        if query.is_empty() {
            return Vec::new();
        }
        let mut found: Vec<(bool, &str, &str, u64)> = self
            .item_icons
            .iter()
            .filter_map(|(name, id)| {
                let shown = self.item_name(lang, name);
                fold(shown).find(&query).map(|at| (at != 0, name.as_str(), shown, *id))
            })
            .collect();
        found.sort_by(|a, b| a.0.cmp(&b.0).then(a.2.chars().count().cmp(&b.2.chars().count())).then(a.2.cmp(b.2)));
        found.into_iter().take(limit).map(|(_, name, shown, id)| (name, shown, id)).collect()
    }
}

/// Lowercase, French accents dropped: "Épée" and "epee" match.
pub fn fold(text: &str) -> String {
    text.chars()
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            'à' | 'â' | 'ä' | 'á' | 'ã' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'î' | 'ï' | 'í' | 'ì' => 'i',
            'ô' | 'ö' | 'ó' | 'ò' | 'õ' => 'o',
            'û' | 'ü' | 'ù' | 'ú' => 'u',
            'ç' => 'c',
            'ñ' => 'n',
            'ÿ' => 'y',
            '\u{2019}' => '\'',
            other => other,
        })
        .collect()
}

impl Catalog {

    /// `has_asset` tells whether a ui/ file exists (the class emblems).
    pub fn load(has_asset: impl Fn(&str) -> bool) -> Self {
        Self::load_with_pack(has_asset, None)
    }

    /// `pack`: the icon pack's class -> spell name -> icon id. Its spells are
    /// added to the shipped table, or replace a shipped spell's icon; spells
    /// whose icon file is missing are skipped.
    pub fn load_with_pack(has_asset: impl Fn(&str) -> bool, pack: Option<Map<String, Value>>) -> Self {
        let mut table: Map<String, Value> = serde_json::from_str(SPELL_ICONS_JSON).unwrap_or_default();
        for (class, spells) in pack.into_iter().flatten() {
            let Some(spells) = spells.as_object() else { continue };
            let class_table = table.entry(class).or_insert_with(|| Value::Object(Map::new()));
            let Some(class_table) = class_table.as_object_mut() else { continue };
            for (name, icon_id) in spells {
                let Some(icon_id) = icon_id.as_u64() else { continue };
                let icon = crate::icon_pack::spell_icon_path(icon_id);
                if has_asset(&icon) {
                    class_table.insert(name.clone(), json!({ "iconId": icon_id.to_string(), "icon": icon }));
                }
            }
        }

        let mut preview_pool = Vec::new();
        for (hero_class, spells) in &table {
            let first = spells.as_object().and_then(|s| s.iter().next());
            let Some((spell_name, entry)) = first else { continue };
            let Some(icon) = entry.get("icon").and_then(Value::as_str) else { continue };
            let (r, g, b) = PREVIEW_COLORS[preview_pool.len() % PREVIEW_COLORS.len()];
            preview_pool.push(json!({
                "class": hero_class,
                "spellName": spell_name,
                "icon": icon,
                "color": { "r": r, "g": g, "b": b },
            }));
        }

        let spell_icons = table
            .into_iter()
            .map(|(class, spells)| {
                let icons = spells
                    .as_object()
                    .into_iter()
                    .flatten()
                    .filter_map(|(name, entry)| Some((name.clone(), entry.get("icon")?.as_str()?.to_string())))
                    .collect();
                (class, icons)
            })
            .collect();

        let class_icons = CLASSES
            .iter()
            .map(|class| (*class, format!("assets/icons/classes/{class}.png")))
            .filter(|(_, path)| has_asset(path))
            .map(|(class, path)| (class.to_string(), json!(path)))
            .collect();

        Self {
            spell_icons,
            class_icons,
            preview_pool: Value::Array(preview_pool),
            item_icons: HashMap::new(),
            crafts: Crafts::default(),
            names: Map::new(),
        }
    }

    /// A spell's icon, scoped to the caster's class when known (this is what
    /// correctly resolves same-named spells across classes, e.g. "Rafale" for
    /// both Iop and Cra). Falls back to a best-effort search across every
    /// class when the hero's class isn't set.
    pub fn spell_icon(&self, hero_class: Option<&str>, spell_name: &str) -> Option<&str> {
        let in_class = hero_class.and_then(|class| {
            let (_, spells) = self.spell_icons.iter().find(|(c, _)| c == class)?;
            spells.get(spell_name)
        });
        // Then the shared spells, before another class's same-named spell
        // (the quest "Attirance" is not the Sacrieur's).
        let shared = || {
            let (_, spells) = self.spell_icons.iter().find(|(c, _)| c == SHARED_SPELLS_CLASS)?;
            spells.get(spell_name)
        };
        in_class
            .or_else(shared)
            .or_else(|| self.spell_icons.iter().find_map(|(_, spells)| spells.get(spell_name)))
            .map(String::as_str)
    }

    /// Spell names of a class (all classes when it has none), for test casts.
    pub fn spell_names(&self, hero_class: Option<&str>) -> Vec<&str> {
        let own: Vec<&str> = self
            .spell_icons
            .iter()
            .filter(|(c, _)| Some(c.as_str()) == hero_class)
            .flat_map(|(_, spells)| spells.keys().map(String::as_str))
            .collect();
        if !own.is_empty() {
            return own;
        }
        self.spell_icons.iter().flat_map(|(_, spells)| spells.keys().map(String::as_str)).collect()
    }

    /// The class a player's casts give away: each cast of a spell only one
    /// class has is a vote for it ("Rafale", Iop and Cra, votes for neither);
    /// the class with most votes wins. None if no vote, or a tie — a stray
    /// spell filed under another class (seen: a Sacrieur's "Méditation") is
    /// outvoted by the rest.
    pub fn class_of_spells<'a>(&self, spells: impl IntoIterator<Item = &'a str>) -> Option<&str> {
        let mut votes: HashMap<&str, usize> = HashMap::new();
        for spell in spells {
            let mut owners = self
                .spell_icons
                .iter()
                .filter(|(class, icons)| class != SHARED_SPELLS_CLASS && icons.contains_key(spell))
                .map(|(class, _)| class.as_str());
            if let (Some(only), None) = (owners.next(), owners.next()) {
                *votes.entry(only).or_insert(0) += 1;
            }
        }
        let most = *votes.values().max()?;
        let mut top = votes.into_iter().filter(|(_, count)| *count == most);
        match (top.next(), top.next()) {
            (Some((class, _)), None) => Some(class),
            _ => None,
        }
    }

    /// The class of a join line's "breed : N".
    pub fn class_of_breed(breed: &str) -> Option<&'static str> {
        BREEDS.iter().find(|(id, _)| *id == breed).map(|(_, class)| *class)
    }

    pub fn class_icon(&self, hero_class: Option<&str>) -> Value {
        hero_class.and_then(|c| self.class_icons.get(c)).cloned().unwrap_or(Value::Null)
    }
}
