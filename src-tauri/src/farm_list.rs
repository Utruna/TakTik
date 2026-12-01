//! The recap's "Liste de farm": items the user wants to gather, each with a
//! target quantity. Every item the log says the user got — picked up (a
//! fight, gathering, the market place, a craft) or given in a trade — adds
//! to it. The log can't see the inventory (what was already there, a chest,
//! sold…), so the count stays editable by hand. Kept in farm_list.json,
//! next to settings.json.
//!
//! Items to craft are "goals" (each with its own id): adding one adds what
//! it takes to the targets of the resources; "plus besoin" takes it back off.
//!
//! What came from an imported build stays tied to it (its canonical link,
//! name, level and site), to show together and drop together. Importing the
//! same build again replaces what came from it — it never adds up.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use crate::catalog::Catalog;

/// Far more than anyone farms; keeps a typo from making a silly target.
const MAX_QUANTITY: u64 = 1_000_000_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FarmItem {
    pub name: String,
    pub target: u64,
    pub have: u64,
    /// The goals it's farmed for (their ids), when it came from a recipe.
    pub goals: Vec<u64>,
    /// Added as such from an imported build: its link.
    pub build: Option<String>,
    /// Kept out of the "Suivi du farm" window.
    pub hidden: bool,
}

/// A build imported from a builder's site.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FarmBuild {
    /// Its canonical link (see build_import::Source::canonical_url): what
    /// ties goals and items to it.
    pub url: String,
    pub name: String,
    pub site: String,
    pub level: Option<u64>,
    /// Kept out of the "Suivi du farm" window, with all that came from it.
    pub hidden: bool,
    /// Its equipment the user left unticked at import (game ids): unticked
    /// again when it's synced.
    pub skipped: Vec<u64>,
}

/// An item to craft, and what its recipe added to the list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Goal {
    pub id: u64,
    /// "Dague Ario (Légendaire)", "2 × …".
    pub label: String,
    /// The item crafted (for its icon).
    pub name: String,
    pub rarity: u64,
    /// How many to craft.
    pub quantity: u64,
    /// Resource -> quantity added to its target.
    pub resources: Vec<(String, u64)>,
    /// From an imported build: its link.
    pub build: Option<String>,
    /// Kept out of the "Suivi du farm" window, with its resources.
    pub hidden: bool,
}

/// A goal to add: its recipe broken down, each resource with how many are
/// needed and how many the user already has.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GoalSpec {
    pub label: String,
    pub name: String,
    pub rarity: u64,
    pub quantity: u64,
    pub resources: Vec<(String, u64, u64)>,
}

pub struct FarmList {
    path: PathBuf,
    items: Vec<FarmItem>,
    goals: Vec<Goal>,
    builds: Vec<FarmBuild>,
    next_goal_id: u64,
    /// The last write that failed, shown in the list (a pick-up isn't lost
    /// silently): cleared by the next one that works.
    write_error: Option<String>,
}

fn flag(value: &Value, key: &str) -> bool {
    value.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn text(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_string)
}

/// A build link as saved: canonical, whatever form older versions kept.
fn canonical(url: Option<String>) -> Option<String> {
    url.map(|url| crate::build_import::canonical_link(&url).unwrap_or(url))
}

impl FarmList {
    pub fn open(path: PathBuf) -> Self {
        let file = fs::read_to_string(&path).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok()).unwrap_or_default();
        let list = |key: &str| file.get(key).and_then(Value::as_array).cloned().unwrap_or_default();

        let mut next_goal_id = 1;
        let mut goals: Vec<Goal> = Vec::new();
        for goal in list("goals") {
            let (Some(label), Some(name)) = (text(&goal, "label"), text(&goal, "name")) else { continue };
            // Saved before goals had ids: numbered in order.
            let id = goal.get("id").and_then(Value::as_u64).filter(|id| !goals.iter().any(|g| g.id == *id)).unwrap_or(0);
            goals.push(Goal {
                id,
                label,
                name,
                rarity: goal.get("rarity").and_then(Value::as_u64).unwrap_or(0),
                quantity: goal.get("quantity").and_then(Value::as_u64).unwrap_or(1).max(1),
                resources: goal
                    .get("resources")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(|pair| Some((pair[0].as_str()?.to_string(), pair[1].as_u64()?)))
                    .collect(),
                build: canonical(text(&goal, "build")),
                hidden: flag(&goal, "hidden"),
            });
        }
        next_goal_id = goals.iter().map(|g| g.id).max().unwrap_or(0).max(next_goal_id - 1) + 1;
        for goal in goals.iter_mut().filter(|g| g.id == 0) {
            goal.id = next_goal_id;
            next_goal_id += 1;
        }

        let mut builds: Vec<FarmBuild> = Vec::new();
        for build in list("builds") {
            let Some(url) = canonical(text(&build, "url")) else { continue };
            if builds.iter().any(|b| b.url == url) {
                continue;
            }
            builds.push(FarmBuild {
                url,
                name: text(&build, "name").unwrap_or_default(),
                site: text(&build, "site").unwrap_or_default(),
                level: build.get("level").and_then(Value::as_u64),
                hidden: flag(&build, "hidden"),
                skipped: build
                    .get("skipped")
                    .and_then(Value::as_array)
                    .map(|ids| ids.iter().filter_map(Value::as_u64).collect())
                    .unwrap_or_default(),
            });
        }

        let items = list("items")
            .iter()
            .filter_map(|item| {
                let name = item.get("name")?.as_str()?.trim();
                if name.is_empty() {
                    return None;
                }
                let ids = item.get("goals").and_then(Value::as_array).map(|ids| ids.iter().filter_map(Value::as_u64).collect());
                // Saved before goals had ids: their labels.
                let from_labels = || {
                    let labels: Vec<String> = item
                        .get("sources")
                        .and_then(Value::as_array)
                        .map(|s| s.iter().filter_map(Value::as_str).map(str::to_string).collect())
                        .unwrap_or_default();
                    goals.iter().filter(|g| labels.contains(&g.label)).map(|g| g.id).collect()
                };
                Some(FarmItem {
                    name: name.to_string(),
                    target: item.get("target").and_then(Value::as_u64).unwrap_or(1).clamp(1, MAX_QUANTITY),
                    have: item.get("have").and_then(Value::as_u64).unwrap_or(0).min(MAX_QUANTITY),
                    goals: ids.unwrap_or_else(from_labels),
                    build: canonical(text(item, "build")),
                    hidden: flag(item, "hidden"),
                })
            })
            .collect();
        Self { path, items, goals, builds, next_goal_id, write_error: None }
    }

    pub fn builds(&self) -> &[FarmBuild] {
        &self.builds
    }

    pub fn items(&self) -> &[FarmItem] {
        &self.items
    }

    pub fn goals(&self) -> &[Goal] {
        &self.goals
    }

    fn goal_index(&self, id: u64) -> Result<usize, String> {
        self.goals.iter().position(|goal| goal.id == id).ok_or_else(|| "Cet objectif n'est plus dans la liste.".into())
    }

    /// The labels of an item's goals: what it's farmed for.
    fn sources_of(&self, item: &FarmItem) -> Vec<&str> {
        self.goals.iter().filter(|g| item.goals.contains(&g.id)).map(|g| g.label.as_str()).collect()
    }

    // ── Items ─────────────────────────────────────────────────────────────

    /// Adds an item to the list, or sets its target if it's already there.
    pub fn add(&mut self, name: &str, target: u64) -> Result<(), String> {
        self.add_item(name, target, None)?;
        self.persist()
    }

    /// The item itself to farm (none of its recipe), `target` of it.
    fn add_item(&mut self, name: &str, target: u64, build: Option<&str>) -> Result<(), String> {
        let name = name.trim();
        if name.is_empty() {
            return Err("Choisis un objet.".into());
        }
        let target = target.clamp(1, MAX_QUANTITY);
        match self.items.iter_mut().find(|item| item.name == name) {
            Some(item) => {
                item.target = target;
                if item.build.is_none() {
                    item.build = build.map(str::to_string);
                }
            }
            None => self.items.push(FarmItem {
                name: name.to_string(),
                target,
                have: 0,
                goals: Vec::new(),
                build: build.map(str::to_string),
                hidden: false,
            }),
        }
        Ok(())
    }

    pub fn remove(&mut self, name: &str) -> Result<(), String> {
        self.items.retain(|item| item.name != name);
        for goal in &mut self.goals {
            goal.resources.retain(|(resource, _)| resource != name);
        }
        self.goals.retain(|goal| !goal.resources.is_empty());
        self.prune_builds();
        self.persist()
    }

    /// The user's corrections: a new target and/or count.
    pub fn update(&mut self, name: &str, target: Option<u64>, have: Option<u64>) -> Result<(), String> {
        let item = self.items.iter_mut().find(|item| item.name == name).ok_or("Cet objet n'est plus dans la liste.")?;
        if let Some(target) = target {
            item.target = target.clamp(1, MAX_QUANTITY);
        }
        if let Some(have) = have {
            item.have = have.min(MAX_QUANTITY);
        }
        self.persist()
    }

    /// Items just received: those of the list are counted. Returns whether
    /// any was (then the list was saved — or the failure kept, see
    /// `write_error`).
    pub fn picked_up(&mut self, loot: &[(String, u64)]) -> bool {
        let mut counted = false;
        for (name, quantity) in loot {
            if let Some(item) = self.items.iter_mut().find(|item| item.name == *name) {
                item.have = item.have.saturating_add(*quantity).min(MAX_QUANTITY);
                counted = true;
            }
        }
        if counted {
            let _ = self.persist();
        }
        counted
    }

    // ── Goals ─────────────────────────────────────────────────────────────

    /// An item to craft (see `add_goal_to`), on its own. Returns its id.
    pub fn add_goal(&mut self, spec: &GoalSpec) -> Result<u64, String> {
        let id = self.add_goal_to(spec, None)?;
        self.persist()?;
        Ok(id)
    }

    /// Each resource of the recipe has the quantity added to its target (or
    /// joins the list), its count raised to what's already had. The same
    /// goal again (same label, same build) adds up; in another build it's
    /// another goal. The item itself, if it was in the list on its own,
    /// makes way for it.
    fn add_goal_to(&mut self, spec: &GoalSpec, build: Option<&str>) -> Result<u64, String> {
        let label = spec.label.trim();
        if label.is_empty() {
            return Err("Objectif sans nom.".into());
        }
        let id = match self.goals.iter().position(|g| g.label == label && g.build.as_deref() == build) {
            Some(index) => {
                self.goals[index].quantity += spec.quantity.max(1);
                self.goals[index].id
            }
            None => {
                let id = self.next_goal_id;
                self.next_goal_id += 1;
                self.goals.push(Goal {
                    id,
                    label: label.to_string(),
                    name: spec.name.clone(),
                    rarity: spec.rarity,
                    quantity: spec.quantity.max(1),
                    resources: Vec::new(),
                    build: build.map(str::to_string),
                    hidden: false,
                });
                id
            }
        };
        for (resource, quantity, already) in &spec.resources {
            let resource = resource.trim();
            if resource.is_empty() || *quantity == 0 {
                continue;
            }
            let index = match self.items.iter().position(|item| item.name == resource) {
                Some(index) => {
                    let item = &mut self.items[index];
                    item.target = item.target.saturating_add(*quantity).min(MAX_QUANTITY);
                    index
                }
                None => {
                    self.items.push(FarmItem {
                        name: resource.to_string(),
                        target: (*quantity).clamp(1, MAX_QUANTITY),
                        have: 0,
                        goals: Vec::new(),
                        build: None,
                        hidden: false,
                    });
                    self.items.len() - 1
                }
            };
            let item = &mut self.items[index];
            item.have = item.have.max((*already).min(MAX_QUANTITY));
            if !item.goals.contains(&id) {
                item.goals.push(id);
            }
            let goal = self.goals.iter_mut().find(|g| g.id == id).expect("just added");
            match goal.resources.iter_mut().find(|(r, _)| r == resource) {
                Some((_, total)) => *total += quantity,
                None => goal.resources.push((resource.to_string(), *quantity)),
            }
        }
        self.items.retain(|item| item.name != spec.name || !item.goals.is_empty());
        Ok(id)
    }

    /// "Plus besoin": the goal goes, and what it added to the targets with
    /// it. A resource left with nothing to reach leaves the list.
    pub fn remove_goal(&mut self, id: u64) -> Result<(), String> {
        self.take_goal(id)?;
        self.prune_builds();
        self.persist()
    }

    /// From item to craft back to item to farm (a drop, say): the goal goes
    /// (as with "plus besoin"), the item itself joins the list (in its build).
    pub fn goal_to_item(&mut self, id: u64) -> Result<(), String> {
        let goal = self.take_goal(id)?;
        self.add_item(&goal.name, goal.quantity, goal.build.as_deref())?;
        self.persist()
    }

    fn take_goal(&mut self, id: u64) -> Result<Goal, String> {
        let index = self.goal_index(id)?;
        let goal = self.goals.remove(index);
        for (resource, quantity) in &goal.resources {
            if let Some(item) = self.items.iter_mut().find(|item| item.name == *resource) {
                item.target = item.target.saturating_sub(*quantity);
                item.goals.retain(|g| *g != id);
            }
        }
        self.items.retain(|item| item.target > 0);
        Ok(goal)
    }

    /// How far a goal is: each of its resources' share (capped), averaged.
    /// A resource shared by several goals counts its whole count for each.
    pub fn goal_completion(&self, goal: &Goal) -> f64 {
        if goal.resources.is_empty() {
            return 0.0;
        }
        let total: f64 = goal
            .resources
            .iter()
            .map(|(resource, quantity)| {
                let have = self.items.iter().find(|item| item.name == *resource).map_or(0, |item| item.have);
                (have as f64 / (*quantity).max(1) as f64).min(1.0)
            })
            .sum();
        total / goal.resources.len() as f64
    }

    // ── Builds ────────────────────────────────────────────────────────────

    /// A build, imported or synced: what came from it before goes (its
    /// goals and what they added, its items), then its goals and items now
    /// join — so importing it again replaces, never adds up. What the user
    /// set stays: counts, "masquer", the build's place. All or nothing: the
    /// list is only written once everything is in.
    pub fn import_build(&mut self, build: FarmBuild, goals: &[GoalSpec], items: &[(String, u64)]) -> Result<(), String> {
        let url = build.url.clone();
        let haves: HashMap<String, u64> = self.items.iter().map(|i| (i.name.clone(), i.have)).collect();
        let hidden_items: Vec<String> = self.items.iter().filter(|i| i.hidden).map(|i| i.name.clone()).collect();
        let hidden_goals: Vec<String> =
            self.goals.iter().filter(|g| g.hidden && g.build.as_deref() == Some(&url)).map(|g| g.label.clone()).collect();
        let known = self.builds.iter().position(|b| b.url == url);
        let hidden = known.is_some_and(|i| self.builds[i].hidden);

        // What came from it before.
        let old: Vec<u64> = self.goals.iter().filter(|g| g.build.as_deref() == Some(&url)).map(|g| g.id).collect();
        for id in old {
            self.take_goal(id)?;
        }
        self.items.retain(|item| item.build.as_deref() != Some(&url) || !item.goals.is_empty());
        for item in self.items.iter_mut().filter(|item| item.build.as_deref() == Some(&url)) {
            item.build = None;
        }

        // What comes from it now.
        let mut added = Vec::new();
        for spec in goals {
            added.push(self.add_goal_to(spec, Some(&url))?);
        }
        for (name, quantity) in items {
            let target = self.items.iter().find(|i| i.name == *name && i.goals.is_empty()).map_or(0, |i| i.target);
            self.add_item(name, target + quantity, Some(&url))?;
        }

        // What the user had set.
        for item in &mut self.items {
            if let Some(have) = haves.get(&item.name) {
                item.have = item.have.max(*have);
            }
            item.hidden |= hidden_items.contains(&item.name);
        }
        for goal in self.goals.iter_mut().filter(|g| added.contains(&g.id)) {
            goal.hidden |= hidden_goals.contains(&goal.label);
        }
        let build = FarmBuild { hidden, ..build };
        match known {
            Some(index) => self.builds[index] = build,
            None => self.builds.push(build),
        }
        self.prune_builds();
        self.persist()
    }

    /// "Plus besoin" on a whole build: its goals (and what they added) and
    /// its items farmed as such go.
    pub fn remove_build(&mut self, url: &str) -> Result<(), String> {
        let ids: Vec<u64> = self.goals.iter().filter(|g| g.build.as_deref() == Some(url)).map(|g| g.id).collect();
        for id in ids {
            self.take_goal(id)?;
        }
        self.items.retain(|item| item.build.as_deref() != Some(url) || !item.goals.is_empty());
        self.builds.retain(|build| build.url != url);
        self.persist()
    }

    /// A build nothing is tied to any more leaves the list.
    fn prune_builds(&mut self) {
        let (goals, items) = (&self.goals, &self.items);
        self.builds.retain(|build| {
            let url = Some(build.url.as_str());
            goals.iter().any(|g| g.build.as_deref() == url) || items.iter().any(|i| i.build.as_deref() == url)
        });
    }

    // ── The list's own order and display ──────────────────────────────────

    /// Drag and drop in the farm list: a goal (`kind` "goal", by id) or an
    /// item farmed as such ("item", by name) goes before `before` (same
    /// kind; at the end without it), inside the build `build` (by link) or
    /// out of any. A build emptied this way stays, to drop things back in.
    pub fn move_entry(&mut self, kind: &str, key: &str, build: Option<&str>, before: Option<&str>) -> Result<(), String> {
        if build.is_some_and(|url| !self.builds.iter().any(|b| b.url == url)) {
            return Err("Ce build n'est plus dans la liste.".into());
        }
        let gone = "Cet élément n'est plus dans la liste.";
        let build = build.map(str::to_string);
        match kind {
            "goal" => {
                let id: u64 = key.parse().map_err(|_| gone)?;
                let index = self.goal_index(id)?;
                let mut goal = self.goals.remove(index);
                goal.build = build;
                let before = before.and_then(|b| b.parse::<u64>().ok());
                let at = before.and_then(|b| self.goals.iter().position(|g| g.id == b)).unwrap_or(self.goals.len());
                self.goals.insert(at, goal);
            }
            "item" => {
                let index = self.items.iter().position(|i| i.name == key).ok_or(gone)?;
                let mut item = self.items.remove(index);
                item.build = build;
                let at = before.and_then(|b| self.items.iter().position(|i| i.name == b)).unwrap_or(self.items.len());
                self.items.insert(at, item);
            }
            _ => return Err(gone.into()),
        }
        self.persist()
    }

    /// "Masquer" / "Afficher": `kind` is "item" (by name), "goal" (by id)
    /// or "build" (by link).
    pub fn set_hidden(&mut self, kind: &str, key: &str, hidden: bool) -> Result<(), String> {
        let found = match kind {
            "item" => self.items.iter_mut().find(|i| i.name == key).map(|i| i.hidden = hidden),
            "goal" => key.parse::<u64>().ok().and_then(|id| self.goals.iter_mut().find(|g| g.id == id)).map(|g| g.hidden = hidden),
            "build" => self.builds.iter_mut().find(|b| b.url == key).map(|b| b.hidden = hidden),
            _ => None,
        };
        found.ok_or("Cet élément n'est plus dans la liste.")?;
        self.persist()
    }

    /// Each item's share of its target (capped at 1), averaged: an item far
    /// past its target doesn't make up for another one not started.
    pub fn completion(&self) -> f64 {
        if self.items.is_empty() {
            return 0.0;
        }
        let total: f64 = self.items.iter().map(|item| (item.have as f64 / item.target as f64).min(1.0)).sum();
        total / self.items.len() as f64
    }

    /// For ui/recap.
    pub fn to_json(&self, catalog: &Catalog) -> Value {
        json!({
            "completion": self.completion(),
            "writeError": self.write_error,
            "builds": self.builds.iter().map(|build| {
                let url = Some(build.url.as_str());
                // Each goal and item of the build, as far as it is.
                let shares: Vec<f64> = self
                    .goals
                    .iter()
                    .filter(|g| g.build.as_deref() == url)
                    .map(|g| self.goal_completion(g))
                    .chain(
                        self.items
                            .iter()
                            .filter(|i| i.build.as_deref() == url && i.goals.is_empty())
                            .map(|i| (i.have as f64 / i.target.max(1) as f64).min(1.0)),
                    )
                    .collect();
                json!({
                    "url": build.url,
                    "name": build.name,
                    "site": build.site,
                    "level": build.level,
                    "hidden": build.hidden,
                    "skipped": build.skipped,
                    "completion": if shares.is_empty() { 0.0 } else { shares.iter().sum::<f64>() / shares.len() as f64 },
                })
            }).collect::<Vec<_>>(),
            "goals": self.goals.iter().map(|goal| {
                let icon_id = catalog.item_icon_id(&goal.name);
                json!({
                    "id": goal.id,
                    "label": goal.label,
                    "name": goal.name,
                    "rarity": goal.rarity,
                    "quantity": goal.quantity,
                    "build": goal.build,
                    "hidden": goal.hidden,
                    "completion": self.goal_completion(goal),
                    // What it takes, each with the count shared by the whole list.
                    "resources": goal.resources.iter().map(|(resource, need)| {
                        let have = self.items.iter().find(|item| item.name == *resource).map_or(0, |item| item.have);
                        let icon_id = catalog.item_icon_id(resource);
                        // The item itself in a lower rarity (a Légendaire takes
                        // its Mythique): which one, or the name says nothing.
                        let version = (*resource == goal.name)
                            .then(|| {
                                catalog
                                    .craft_variants(resource)
                                    .iter()
                                    .map(|(_, item, _)| item.rarity)
                                    .filter(|rarity| *rarity < goal.rarity)
                                    .max()
                            })
                            .flatten()
                            .map(crate::catalog::rarity_label);
                        json!({
                            "name": resource,
                            "version": version,
                            "need": need,
                            "have": have,
                            "iconId": icon_id,
                            "icon": icon_id.map(crate::icon_pack::item_icon_path),
                        })
                    }).collect::<Vec<_>>(),
                    "iconId": icon_id,
                    "icon": icon_id.map(crate::icon_pack::item_icon_path),
                })
            }).collect::<Vec<_>>(),
            "items": self.items.iter().map(|item| {
                let icon_id = catalog.item_icon_id(&item.name);
                json!({
                    "name": item.name,
                    "target": item.target,
                    "have": item.have,
                    "sources": self.sources_of(item),
                    "goalIds": item.goals,
                    "build": item.build,
                    "hidden": item.hidden,
                    // On its own and craftable: its recipe can be farmed instead.
                    "craftable": item.goals.is_empty() && !catalog.craft_variants(&item.name).is_empty(),
                    "iconId": icon_id,
                    "icon": icon_id.map(crate::icon_pack::item_icon_path),
                })
            }).collect::<Vec<_>>(),
        })
    }

    /// Write-then-rename, like settings.json: never a half-written file. A
    /// failure is kept for the list to show (see `write_error`).
    fn persist(&mut self) -> Result<(), String> {
        let items: Vec<Value> = self
            .items
            .iter()
            .map(|item| {
                json!({
                    "name": item.name,
                    "target": item.target,
                    "have": item.have,
                    "goals": item.goals,
                    "build": item.build,
                    "hidden": item.hidden,
                })
            })
            .collect();
        let builds: Vec<Value> = self
            .builds
            .iter()
            .map(|b| json!({ "url": b.url, "name": b.name, "site": b.site, "level": b.level, "hidden": b.hidden, "skipped": b.skipped }))
            .collect();
        let goals: Vec<Value> = self
            .goals
            .iter()
            .map(|goal| {
                json!({
                    "id": goal.id,
                    "label": goal.label,
                    "name": goal.name,
                    "rarity": goal.rarity,
                    "quantity": goal.quantity,
                    "resources": goal.resources,
                    "build": goal.build,
                    "hidden": goal.hidden,
                })
            })
            .collect();
        let result = (|| -> std::io::Result<()> {
            if let Some(dir) = self.path.parent() {
                fs::create_dir_all(dir)?;
            }
            let tmp = self.path.with_extension("json.tmp");
            fs::write(&tmp, serde_json::to_string(&json!({ "builds": builds, "goals": goals, "items": items })).map_err(std::io::Error::other)?)?;
            fs::rename(&tmp, &self.path)
        })();
        match result {
            Ok(()) => {
                self.write_error = None;
                Ok(())
            }
            Err(err) => {
                eprintln!("[FarmList] Failed to write {}: {err}", self.path.display());
                let message = "Impossible d'enregistrer la liste de farm sur le disque : les derniers changements seront perdus à la fermeture.".to_string();
                self.write_error = Some(message.clone());
                Err(message)
            }
        }
    }
}
