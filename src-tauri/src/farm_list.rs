//! The recap's "Liste de farm": items the user wants to gather, each with a
//! target quantity. Every "Vous avez ramassé Nx Objet ." of a listed item
//! (in a fight or not: gathering counts too) adds to it. The log can't see
//! the inventory (what was already there, sold, crafted…), so the count
//! stays editable by hand. Kept in farm_list.json, next to settings.json.
//!
//! Items to craft are "goals": adding one (from its recipe, in the recap)
//! adds what it takes to the targets of the resources; "plus besoin" takes it
//! back off.
//!
//! What came from an imported build stays tied to it (its link, name, level
//! and site), to show together and drop together.

use serde_json::{json, Value};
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
    /// What it's farmed for, when it came from a recipe ("Ceinture de
    /// Mort-brûlé (Mythique)").
    pub sources: Vec<String>,
    /// Added as such from an imported build: its link.
    pub build: Option<String>,
    /// Kept out of the "Suivi du farm" window.
    pub hidden: bool,
}

/// A build imported from a builder's site.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FarmBuild {
    /// The link pasted: also what ties goals and items to it.
    pub url: String,
    pub name: String,
    pub site: String,
    pub level: Option<u64>,
    /// Kept out of the "Suivi du farm" window, with all that came from it.
    pub hidden: bool,
}

/// An item to craft, and what its recipe added to the list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Goal {
    /// "Dague Ario (Légendaire)", "2 × …": also the resources' `sources`.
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

pub struct FarmList {
    path: PathBuf,
    items: Vec<FarmItem>,
    goals: Vec<Goal>,
    builds: Vec<FarmBuild>,
}

fn flag(value: &Value, key: &str) -> bool {
    value.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn text(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_string)
}

fn goal_from_json(goal: &Value) -> Option<Goal> {
    Some(Goal {
        label: goal.get("label")?.as_str()?.to_string(),
        name: goal.get("name")?.as_str()?.to_string(),
        rarity: goal.get("rarity").and_then(Value::as_u64).unwrap_or(0),
        quantity: goal.get("quantity").and_then(Value::as_u64).unwrap_or(1).max(1),
        resources: goal
            .get("resources")?
            .as_array()?
            .iter()
            .filter_map(|pair| Some((pair[0].as_str()?.to_string(), pair[1].as_u64()?)))
            .collect(),
        build: text(goal, "build"),
        hidden: flag(goal, "hidden"),
    })
}

impl FarmList {
    pub fn open(path: PathBuf) -> Self {
        let file = fs::read_to_string(&path).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok()).unwrap_or_default();
        let goals = file.get("goals").and_then(Value::as_array).into_iter().flatten().filter_map(goal_from_json).collect();
        let builds = file
            .get("builds")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|build| {
                Some(FarmBuild {
                    url: text(build, "url")?,
                    name: text(build, "name").unwrap_or_default(),
                    site: text(build, "site").unwrap_or_default(),
                    level: build.get("level").and_then(Value::as_u64),
                    hidden: flag(build, "hidden"),
                })
            })
            .collect();
        let items = file
            .get("items")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
            .iter()
            .filter_map(|item| {
                let name = item.get("name")?.as_str()?.trim();
                (!name.is_empty()).then(|| FarmItem {
                    name: name.to_string(),
                    target: item.get("target").and_then(Value::as_u64).unwrap_or(1).clamp(1, MAX_QUANTITY),
                    have: item.get("have").and_then(Value::as_u64).unwrap_or(0).min(MAX_QUANTITY),
                    sources: item
                        .get("sources")
                        .and_then(Value::as_array)
                        .map(|s| s.iter().filter_map(Value::as_str).map(str::to_string).collect())
                        .unwrap_or_default(),
                    build: text(item, "build"),
                    hidden: flag(item, "hidden"),
                })
            })
            .collect();
        Self { path, items, goals, builds }
    }

    pub fn builds(&self) -> &[FarmBuild] {
        &self.builds
    }

    /// Ties goals (by label) and items farmed as such (by name) to an
    /// imported build, kept (or updated) in the list. What's tied already to
    /// another build stays with it.
    pub fn link_to_build(&mut self, build: FarmBuild, goals: &[String], items: &[String]) -> Result<(), String> {
        for goal in self.goals.iter_mut().filter(|goal| goals.contains(&goal.label) && goal.build.is_none()) {
            goal.build = Some(build.url.clone());
        }
        for item in self.items.iter_mut().filter(|item| items.contains(&item.name) && item.build.is_none()) {
            item.build = Some(build.url.clone());
        }
        match self.builds.iter_mut().find(|b| b.url == build.url) {
            Some(known) => *known = FarmBuild { hidden: known.hidden, ..build },
            None => self.builds.push(build),
        }
        self.prune_builds();
        self.persist()
    }

    /// Drag and drop in the farm list: a goal (`kind` "goal", by label) or an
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
                let index = self.goals.iter().position(|g| g.label == key).ok_or(gone)?;
                let mut goal = self.goals.remove(index);
                goal.build = build;
                let at = before.and_then(|b| self.goals.iter().position(|g| g.label == b)).unwrap_or(self.goals.len());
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

    /// "Masquer" / "Afficher": `kind` is "item" (by name), "goal" (by
    /// label) or "build" (by link).
    pub fn set_hidden(&mut self, kind: &str, key: &str, hidden: bool) -> Result<(), String> {
        let found = match kind {
            "item" => self.items.iter_mut().find(|i| i.name == key).map(|i| i.hidden = hidden),
            "goal" => self.goals.iter_mut().find(|g| g.label == key).map(|g| g.hidden = hidden),
            "build" => self.builds.iter_mut().find(|b| b.url == key).map(|b| b.hidden = hidden),
            _ => None,
        };
        found.ok_or("Cet élément n'est plus dans la liste.")?;
        self.persist()
    }

    /// "Plus besoin" on a whole build: its goals (and what they added) and
    /// its items farmed as such go.
    pub fn remove_build(&mut self, url: &str) -> Result<(), String> {
        let labels: Vec<String> = self.goals.iter().filter(|g| g.build.as_deref() == Some(url)).map(|g| g.label.clone()).collect();
        for label in labels {
            self.take_goal(&label)?;
        }
        self.items.retain(|item| item.build.as_deref() != Some(url) || !item.sources.is_empty());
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

    pub fn items(&self) -> &[FarmItem] {
        &self.items
    }

    pub fn goals(&self) -> &[Goal] {
        &self.goals
    }

    /// Adds an item to the list, or sets its target if it's already there.
    pub fn add(&mut self, name: &str, target: u64) -> Result<(), String> {
        let name = name.trim();
        if name.is_empty() {
            return Err("Choisis un objet.".into());
        }
        let target = target.clamp(1, MAX_QUANTITY);
        match self.items.iter_mut().find(|item| item.name == name) {
            Some(item) => item.target = target,
            None => self.items.push(FarmItem {
                name: name.to_string(),
                target,
                have: 0,
                sources: Vec::new(),
                build: None,
                hidden: false,
            }),
        }
        self.persist()
    }

    /// An item to craft: each resource of its recipe — (name, quantity
    /// needed, how many the user already has) — has the quantity added to
    /// its target (or joins the list), its count raised to what's already
    /// had, and notes what it's for. Adding the same goal again adds up. The
    /// item itself, if it was in the list on its own, makes way for it.
    pub fn add_goal(
        &mut self,
        label: &str,
        name: &str,
        rarity: u64,
        quantity: u64,
        resources: &[(String, u64, u64)],
    ) -> Result<(), String> {
        let label = label.trim();
        if label.is_empty() {
            return Err("Objectif sans nom.".into());
        }
        let mut added = Vec::new();
        for (resource, quantity, already) in resources {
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
                    let target = (*quantity).clamp(1, MAX_QUANTITY);
                    self.items.push(FarmItem {
                        name: resource.to_string(),
                        target,
                        have: 0,
                        sources: Vec::new(),
                        build: None,
                        hidden: false,
                    });
                    self.items.len() - 1
                }
            };
            let item = &mut self.items[index];
            item.have = item.have.max((*already).min(MAX_QUANTITY));
            if !item.sources.iter().any(|s| s == label) {
                item.sources.push(label.to_string());
            }
            added.push((resource.to_string(), *quantity));
        }
        match self.goals.iter_mut().find(|goal| goal.label == label) {
            Some(goal) => {
                goal.quantity += quantity.max(1);
                for (resource, quantity) in added {
                    match goal.resources.iter_mut().find(|(r, _)| *r == resource) {
                        Some((_, total)) => *total += quantity,
                        None => goal.resources.push((resource, quantity)),
                    }
                }
            }
            None => self.goals.push(Goal {
                label: label.to_string(),
                name: name.to_string(),
                rarity,
                quantity: quantity.max(1),
                resources: added,
                build: None,
                hidden: false,
            }),
        }
        self.items.retain(|item| item.name != name || !item.sources.is_empty());
        self.persist()
    }

    /// "Plus besoin": the goal goes, and what it added to the targets with
    /// it. A resource left with nothing to reach leaves the list.
    pub fn remove_goal(&mut self, label: &str) -> Result<(), String> {
        self.take_goal(label).map(|_| ())
    }

    /// From item to craft back to item to farm (a drop, say): the goal goes
    /// (as with "plus besoin"), the item itself joins the list.
    pub fn goal_to_item(&mut self, label: &str) -> Result<(), String> {
        let goal = self.take_goal(label)?;
        self.add(&goal.name, goal.quantity)
    }

    fn take_goal(&mut self, label: &str) -> Result<Goal, String> {
        let index = self.goals.iter().position(|goal| goal.label == label).ok_or("Cet objectif n'est plus dans la liste.")?;
        let goal = self.goals.remove(index);
        for (resource, quantity) in &goal.resources {
            if let Some(item) = self.items.iter_mut().find(|item| item.name == *resource) {
                item.target = item.target.saturating_sub(*quantity);
                item.sources.retain(|s| *s != goal.label);
            }
        }
        self.items.retain(|item| item.target > 0);
        self.prune_builds();
        self.persist()?;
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

    /// Items just picked up: those of the list are counted. Returns whether
    /// any was (then the list was saved).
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
                            .filter(|i| i.build.as_deref() == url && i.sources.is_empty())
                            .map(|i| (i.have as f64 / i.target.max(1) as f64).min(1.0)),
                    )
                    .collect();
                json!({
                    "url": build.url,
                    "name": build.name,
                    "site": build.site,
                    "level": build.level,
                    "hidden": build.hidden,
                    "completion": if shares.is_empty() { 0.0 } else { shares.iter().sum::<f64>() / shares.len() as f64 },
                })
            }).collect::<Vec<_>>(),
            "goals": self.goals.iter().map(|goal| {
                let icon_id = catalog.item_icon_id(&goal.name);
                json!({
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
                    "sources": item.sources,
                    "build": item.build,
                    "hidden": item.hidden,
                    // On its own and craftable: its recipe can be farmed instead.
                    "craftable": item.sources.is_empty() && !catalog.craft_variants(&item.name).is_empty(),
                    "iconId": icon_id,
                    "icon": icon_id.map(crate::icon_pack::item_icon_path),
                })
            }).collect::<Vec<_>>(),
        })
    }

    /// Write-then-rename, like settings.json: never a half-written file.
    fn persist(&self) -> Result<(), String> {
        let items: Vec<Value> = self
            .items
            .iter()
            .map(|item| {
                json!({
                    "name": item.name,
                    "target": item.target,
                    "have": item.have,
                    "sources": item.sources,
                    "build": item.build,
                    "hidden": item.hidden,
                })
            })
            .collect();
        let builds: Vec<Value> = self
            .builds
            .iter()
            .map(|b| json!({ "url": b.url, "name": b.name, "site": b.site, "level": b.level, "hidden": b.hidden }))
            .collect();
        let goals: Vec<Value> = self
            .goals
            .iter()
            .map(|goal| {
                json!({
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
        result.map_err(|err| {
            eprintln!("[FarmList] Failed to write {}: {err}", self.path.display());
            "Impossible d'enregistrer la liste de farm sur le disque.".to_string()
        })
    }
}
