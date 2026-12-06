use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};

use taktik_lib::catalog::Catalog;
use taktik_lib::farm_list::{FarmBuild, FarmList, GoalSpec};
use taktik_lib::turn_tracker::CombatTurnTracker;

fn temp_path() -> std::path::PathBuf {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!("taktik-farm-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    let _ = std::fs::remove_dir_all(&dir);
    dir.join("farm_list.json")
}

fn picked(items: &[(&str, u64)]) -> Vec<(String, u64)> {
    items.iter().map(|(name, quantity)| (name.to_string(), *quantity)).collect()
}

#[test]
fn counts_listed_items_and_keeps_the_list_on_disk() {
    let path = temp_path();
    let mut list = FarmList::open(path.clone());
    list.add("Chair de Mort-brûlé", 50).unwrap();
    list.add("Jeton Imparfait", 100).unwrap();
    assert!(list.add("  ", 3).is_err());

    assert!(list.picked_up(&picked(&[("Chair de Mort-brûlé", 7), ("Plastron de Mort-brûlé", 1), ("Chair de Mort-brûlé", 3)])));
    assert!(!list.picked_up(&picked(&[("Nénufar de Volubilis", 1)])));
    assert_eq!(list.items()[0].have, 10);
    assert_eq!(list.items()[1].have, 0);
    // 10/50 and 0/100.
    assert!((list.completion() - 0.1).abs() < 1e-9);

    // Past the target counts as done, not more.
    list.update("Jeton Imparfait", None, Some(250)).unwrap();
    assert!((list.completion() - 0.6).abs() < 1e-9);
    // Adding again sets the target, keeps the count.
    list.add("Chair de Mort-brûlé", 20).unwrap();
    assert_eq!((list.items()[0].target, list.items()[0].have), (20, 10));
    // A target is at least 1.
    list.update("Chair de Mort-brûlé", Some(0), None).unwrap();
    assert_eq!(list.items()[0].target, 1);

    let reopened = FarmList::open(path.clone());
    assert_eq!(reopened.items(), list.items());

    list.remove("Jeton Imparfait").unwrap();
    assert_eq!(FarmList::open(path).items().len(), 1);
}

#[test]
fn every_pickup_reaches_the_farm_list_fight_or_not() {
    let mut tracker = CombatTurnTracker::new();
    let line = |t: &str, message: &str| format!(" INFO 21:{t},000 [AWT-EventQueue-0] (aOr:174) - {message}");
    // Gathering, no fight open.
    tracker.process_line(&line("00:00", "[Information (jeu)] Vous avez ramassé 2x Nénufar de Volubilis ."), &|_| false);
    tracker.process_line(&line("00:01", "[Information (jeu)] Vous avez ramassé 4x Jeton Imparfait ."), &|_| false);
    assert_eq!(tracker.recorder.take_picked_up(), picked(&[("Nénufar de Volubilis", 2), ("Jeton Imparfait", 4)]));
    assert!(tracker.recorder.take_picked_up().is_empty());
}

#[test]
fn finds_items_by_name_whatever_the_accents() {
    let items: HashMap<String, u64> = [("Épée de Boisaille", 1), ("Grande Épée", 2), ("Chair de Mort-brûlé", 3), ("Bois de Frêne", 4)]
        .into_iter()
        .map(|(name, id)| (name.to_string(), id))
        .collect();
    let catalog = Catalog::load(|_| true).with_items(items);
    let names: Vec<&str> = catalog.search_items("epee", 10, "fr").into_iter().map(|(name, _, _)| name).collect();
    // Starting with it first.
    assert_eq!(names, ["Épée de Boisaille", "Grande Épée"]);
    assert_eq!(catalog.search_items("BRULE", 10, "fr"), [("Chair de Mort-brûlé", "Chair de Mort-brûlé", 3)]);
    assert!(catalog.search_items("  ", 10, "fr").is_empty());
    assert_eq!(catalog.search_items("e", 1, "fr").len(), 1);
}

#[test]
fn breaks_a_recipe_down_to_what_is_farmed() {
    use taktik_lib::catalog::Crafts;
    // Mythique belt (2) = Rare belt (1) + 12 Sioupère + 2 Planches; a craft of
    // Planche (4) makes 2, from 3 Bois each. The Rare belt has a recipe too
    // (from 5 Chair), and a loop (6 <-> 7) must not hang.
    let crafts = Crafts::from_json(&serde_json::json!({
        "items": {
            "1": ["Ceinture de Mort-brûlé", 2, 40, 13330368],
            "2": ["Ceinture de Mort-brûlé", 3, 50, 13330368],
            "3": ["Sioupère-Glou Imparfaite", 1, 36, 73921115],
            "4": ["Planche", 1, 10, null],
            "5": ["Bois", 1, 10, 777],
            "8": ["Chair de Mort-brûlé", 1, 36, 53130346],
            "6": ["Boucle A", 1, 1, null],
            "7": ["Boucle B", 1, 1, null],
        },
        "recipes": {
            "2": [1, [[1, 1], [3, 12], [4, 3]]],
            "1": [1, [[8, 5]]],
            "4": [2, [[5, 3]]],
            "6": [1, [[7, 1]]],
            "7": [1, [[6, 2]]],
        },
    }));
    let catalog = Catalog::load(|_| true).with_crafts(crafts);

    let variants: Vec<(u64, u64, bool)> =
        catalog.craft_variants("Ceinture de Mort-brûlé").iter().map(|(id, item, craftable)| (*id, item.rarity, *craftable)).collect();
    assert_eq!(variants, [(1, 2, true), (2, 3, true)]);
    // No version with a recipe: nothing to break down.
    assert!(catalog.craft_variants("Bois").is_empty());
    // Items only recipes name can be searched for.
    assert_eq!(catalog.search_items("sioupere", 5, "fr"), [("Sioupère-Glou Imparfaite", "Sioupère-Glou Imparfaite", 73921115)]);

    let lines = |list: &[taktik_lib::catalog::PlanItem]| -> Vec<(String, u64, bool)> {
        list.iter().map(|line| (line.name.clone(), line.quantity, line.owned)).collect()
    };
    let plan = |id, quantity, decompose, owned: &[u64]| {
        let plan = catalog.craft_plan(id, quantity, decompose, &owned.iter().copied().collect());
        (lines(&plan.items), lines(&plan.steps))
    };
    let named = |list: &[(&str, u64, bool)]| list.iter().map(|(n, q, o)| (n.to_string(), *q, *o)).collect::<Vec<_>>();
    // 2 belts: 2 Rare belts (10 Chair), 24 Sioupère, 6 Planches = 3 crafts = 9 Bois.
    assert_eq!(
        plan(2, 2, true, &[]),
        (
            named(&[("Chair de Mort-brûlé", 10, false), ("Sioupère-Glou Imparfaite", 24, false), ("Bois", 9, false)]),
            named(&[("Ceinture de Mort-brûlé", 2, false), ("Planche", 6, false)]),
        )
    );
    // The Rare belts are owned: no Chair for them; the Bois are, too.
    assert_eq!(
        plan(2, 2, true, &[1, 5]),
        (
            named(&[("Sioupère-Glou Imparfaite", 24, false), ("Bois", 9, true)]),
            named(&[("Ceinture de Mort-brûlé", 2, true), ("Planche", 6, false)]),
        )
    );
    // One level only: the ingredients as the recipe names them.
    assert_eq!(
        plan(2, 2, false, &[]).0,
        named(&[("Ceinture de Mort-brûlé", 2, false), ("Sioupère-Glou Imparfaite", 24, false), ("Planche", 6, false)])
    );
    // The loop stops (at the item already being broken down).
    assert_eq!(plan(6, 1, true, &[]).0, named(&[("Boucle A", 2, false)]));
    assert!(plan(5, 1, true, &[]).0.is_empty());
}

fn spec(label: &str, name: &str, rarity: u64, resources: &[(&str, u64, u64)]) -> GoalSpec {
    GoalSpec {
        label: label.into(),
        name: name.into(),
        rarity,
        quantity: 1,
        resources: resources.iter().map(|(n, q, h)| (n.to_string(), *q, *h)).collect(),
    }
}

fn build(url: &str) -> FarmBuild {
    FarmBuild { url: url.into(), name: "Hupper mêlée".into(), site: "Zenith".into(), level: Some(200), hidden: false, skipped: vec![] }
}

fn sources(list: &FarmList, name: &str) -> Vec<String> {
    let item = list.items().iter().find(|i| i.name == name).unwrap();
    list.goals().iter().filter(|g| item.goals.contains(&g.id)).map(|g| g.label.clone()).collect()
}

#[test]
fn a_goal_adds_to_the_targets_and_plus_besoin_takes_it_back() {
    let path = temp_path();
    let mut list = FarmList::open(path.clone());
    let belt = "Ceinture de Mort-brûlé (Mythique)";
    list.add("Chair de Mort-brûlé", 5).unwrap();
    // The belt itself, added on its own first: the goal takes its place.
    list.add("Ceinture de Mort-brûlé", 1).unwrap();
    // 4 Bois already in the bag.
    let belt_id = list.add_goal(&spec(belt, "Ceinture de Mort-brûlé", 3, &[("Chair de Mort-brûlé", 10, 0), ("Bois", 9, 4)])).unwrap();
    // The same goal again adds up.
    assert_eq!(list.add_goal(&spec(belt, "Ceinture de Mort-brûlé", 3, &[("Bois", 1, 0)])).unwrap(), belt_id);
    let dague = list.add_goal(&spec("Dague Ario (Légendaire)", "Dague Ario", 4, &[("Bois", 2, 0)])).unwrap();
    let items = list.items();
    assert_eq!((items[0].name.as_str(), items[0].target, items[0].have), ("Chair de Mort-brûlé", 15, 0));
    assert_eq!((items[1].name.as_str(), items[1].target, items[1].have), ("Bois", 12, 4));
    assert_eq!(sources(&list, "Bois"), [belt, "Dague Ario (Légendaire)"]);
    assert_eq!(list.goals().len(), 2);
    assert!(!list.items().iter().any(|item| item.name == "Ceinture de Mort-brûlé"));
    assert_eq!(list.goals()[0].resources, [("Chair de Mort-brûlé".to_string(), 10), ("Bois".to_string(), 10)]);
    // 0/10 Chair, 4/10 Bois.
    assert!((list.goal_completion(&list.goals()[0]) - 0.2).abs() < 1e-9);

    // Kept on disk, ids included.
    assert_eq!(FarmList::open(path.clone()).goals(), list.goals());

    // No more need for the belt: the Chair keeps its own 5, the Bois the Dague's 2.
    list.remove_goal(belt_id).unwrap();
    let items = list.items();
    assert_eq!((items[0].name.as_str(), items[0].target), ("Chair de Mort-brûlé", 5));
    assert_eq!((items[1].name.as_str(), items[1].target), ("Bois", 2));
    assert_eq!(sources(&list, "Bois"), ["Dague Ario (Légendaire)"]);
    // Back to farming the Dague itself: its Bois go, the Dague joins the list.
    list.goal_to_item(dague).unwrap();
    let names: Vec<(&str, u64)> = list.items().iter().map(|item| (item.name.as_str(), item.target)).collect();
    assert_eq!(names, [("Chair de Mort-brûlé", 5), ("Dague Ario", 1)]);
    list.remove("Dague Ario").unwrap();
    assert_eq!(list.items().len(), 1);
    assert!(list.goals().is_empty());
    assert!(list.remove_goal(dague).is_err());
}

#[test]
fn reimporting_a_build_replaces_what_came_from_it() {
    let path = temp_path();
    let mut list = FarmList::open(path.clone());
    let url = "https://zenithwakfu.com/builder/c8f01";
    let dague = spec("Dague Ario (Légendaire)", "Dague Ario", 4, &[("Bois", 2, 0), ("Chair de Mort-brûlé", 3, 0)]);
    list.add("Chair de Mort-brûlé", 5).unwrap();
    let items = |list: &FarmList| list.items().iter().map(|i| (i.name.clone(), i.target)).collect::<Vec<_>>();
    let pairs = |list: &[(&str, u64)]| list.iter().map(|(n, q)| (n.to_string(), *q)).collect::<Vec<_>>();

    list.import_build(build(url), std::slice::from_ref(&dague), &pairs(&[("Dofus Pourpre", 1)])).unwrap();
    let first = items(&list);
    assert_eq!(first, pairs(&[("Chair de Mort-brûlé", 8), ("Bois", 2), ("Dofus Pourpre", 1)]));

    // What the user set meanwhile: counts, "masquer".
    list.update("Bois", None, Some(1)).unwrap();
    list.picked_up(&picked(&[("Dofus Pourpre", 1)]));
    let goal = list.goals()[0].id;
    list.set_hidden("goal", &goal.to_string(), true).unwrap();
    list.set_hidden("build", url, true).unwrap();

    // The same build again (twice): nothing adds up, nothing set is lost.
    list.import_build(build(url), std::slice::from_ref(&dague), &pairs(&[("Dofus Pourpre", 1)])).unwrap();
    list.import_build(build(url), std::slice::from_ref(&dague), &pairs(&[("Dofus Pourpre", 1)])).unwrap();
    assert_eq!(items(&list), first);
    assert_eq!(list.goals().len(), 1);
    assert!(list.goals()[0].hidden && list.builds()[0].hidden);
    let have = |list: &FarmList, name: &str| list.items().iter().find(|i| i.name == name).unwrap().have;
    assert_eq!((have(&list, "Bois"), have(&list, "Dofus Pourpre")), (1, 1));

    // Synced after the build changed: the Dague went, a Dofus came in its place.
    list.import_build(build(url), &[], &pairs(&[("Dofus Pourpre", 1), ("Dofus Vulbis", 1)])).unwrap();
    assert_eq!(items(&list), pairs(&[("Chair de Mort-brûlé", 5), ("Dofus Pourpre", 1), ("Dofus Vulbis", 1)]));
    assert!(list.goals().is_empty());
    assert_eq!(FarmList::open(path).items(), list.items());
}

#[test]
fn the_same_item_in_two_builds_is_two_goals() {
    let mut list = FarmList::open(temp_path());
    let dague = spec("Dague Ario (Légendaire)", "Dague Ario", 4, &[("Bois", 2, 0)]);
    let (a, b) = ("https://wakfuli.com/builder/a", "https://zenithwakfu.com/builder/b");
    list.import_build(build(a), std::slice::from_ref(&dague), &[]).unwrap();
    list.import_build(build(b), std::slice::from_ref(&dague), &[]).unwrap();
    let goals: Vec<(&str, Option<&str>)> = list.goals().iter().map(|g| (g.label.as_str(), g.build.as_deref())).collect();
    assert_eq!(goals, [("Dague Ario (Légendaire)", Some(a)), ("Dague Ario (Légendaire)", Some(b))]);
    assert_eq!(list.items()[0].target, 4);
    // Dropping one build leaves the other's.
    list.remove_build(a).unwrap();
    assert_eq!((list.goals().len(), list.items()[0].target), (1, 2));
}

#[test]
fn build_links_are_kept_canonical() {
    let path = temp_path();
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    // As an earlier version saved it: the link as pasted, sources by label.
    let raw = "https://wakfuli.com/builder/564C5FD1-a470-46d5-94fe-ce9b2ac7d543/enchants";
    std::fs::write(&path, serde_json::json!({
        "builds": [{ "url": raw, "name": "Élémentaire", "site": "Wakfuli", "level": 185 }],
        "goals": [{ "label": "Couvre-Chef Or (Légendaire)", "name": "Couvre-Chef Or", "rarity": 4, "quantity": 1,
                    "resources": [["Poudre", 10]], "build": raw }],
        "items": [{ "name": "Poudre", "target": 10, "have": 3, "sources": ["Couvre-Chef Or (Légendaire)"] }],
    }).to_string()).unwrap();
    let list = FarmList::open(path);
    let canonical = "https://wakfuli.com/builder/564c5fd1-a470-46d5-94fe-ce9b2ac7d543";
    assert_eq!(list.builds()[0].url, canonical);
    assert_eq!(list.goals()[0].build.as_deref(), Some(canonical));
    assert_eq!(list.items()[0].goals, [list.goals()[0].id]);
    assert_eq!(taktik_lib::build_import::canonical_link(" https://WAKFULI.com/builder/564c5fd1-a470-46d5-94fe-ce9b2ac7d543/ "), Some(canonical.into()));
}

#[test]
fn drag_and_drop_moves_in_and_out_of_a_build() {
    let mut list = FarmList::open(temp_path());
    let url = "https://wakfuli.com/builder/x".to_string();
    list.add("B", 1).unwrap();
    list.add("C", 1).unwrap();
    let g1 = list.add_goal(&spec("G1", "G1", 4, &[("Bois", 1, 0)])).unwrap();
    let g2 = list.add_goal(&spec("G2", "G2", 4, &[("Bois", 1, 0)])).unwrap();
    list.import_build(build(&url), &[], &[("A".to_string(), 1)]).unwrap();
    list.move_entry("goal", &g1.to_string(), Some(&url), None).unwrap();
    let names = |list: &FarmList| list.items().iter().map(|i| (i.name.clone(), i.build.is_some())).collect::<Vec<_>>();

    // C before A, into the build.
    list.move_entry("item", "C", Some(&url), Some("A")).unwrap();
    let order = names(&list);
    let at = |name: &str| order.iter().position(|(n, _)| n == name).unwrap();
    assert!(at("C") + 1 == at("A") && order[at("C")].1);
    // A out of the build, at the end.
    list.move_entry("item", "A", None, None).unwrap();
    assert_eq!(names(&list).last().unwrap(), &("A".to_string(), false));
    // G2 into the build, before G1; G1 out: the build stays (empty of goals).
    list.move_entry("goal", &g2.to_string(), Some(&url), Some(&g1.to_string())).unwrap();
    list.move_entry("goal", &g1.to_string(), None, None).unwrap();
    let goals: Vec<(&str, bool)> = list.goals().iter().map(|g| (g.label.as_str(), g.build.is_some())).collect();
    assert_eq!(goals, [("G2", true), ("G1", false)]);
    assert_eq!(list.builds().len(), 1);
    assert!(list.move_entry("item", "C", Some("https://inconnu"), None).is_err());
    assert!(list.move_entry("item", "Z", None, None).is_err());
    assert!(list.move_entry("goal", "pas un id", None, None).is_err());
}

#[test]
fn trades_count_what_another_player_gave() {
    let line = |t: &str, message: &str| format!(" INFO 00:{t} [AWT-EventQueue-0] (bwj:1) - {message}");
    let feed = |tracker: &mut CombatTurnTracker, lines: &[(&str, &str)]| {
        for (t, message) in lines {
            tracker.process_line(&line(t, message), &|_| false);
        }
    };
    // Two of the user's clients trading (the real log of the 2026-12-01
    // test): both write the start, each writes what the other gave.
    let mut tracker = CombatTurnTracker::new();
    feed(&mut tracker, &[
        ("00:18,517", "[Trade] Starting an exchange between Lueur Pourpre (id=8820880) and Lueur Ambre (id=5039941)"),
        ("00:18,558", "[Trade] Starting an exchange between Lueur Pourpre (id=8820880) and Lueur Ambre (id=5039941)"),
        ("00:22,691", "[Trade] Le joueur Lueur Ambre ajoute 1xFragment de clef d'Enutrosor (refId=29706)"),
        ("00:31,880", "[Trade] le joueur Lueur Ambre donne : 0K ; 11xPelage de Fléopard (refId=27052) 1xFragment de clef de Srambad (refId=29705) "),
        ("00:31,932", "[Trade] le joueur Lueur Pourpre donne : 0K ; "),
    ]);
    assert!(tracker.recorder.take_picked_up().is_empty());

    // With another player: what they gave counts.
    let mut tracker = CombatTurnTracker::new();
    feed(&mut tracker, &[
        ("10:00,000", "[Trade] Starting an exchange between Lueur Pourpre (id=8820880) and Quelqu'un (id=42)"),
        ("10:09,000", "[Trade] le joueur Quelqu'un donne : 500K ; 11xPelage de Fléopard (refId=27052) 1xFragment de clef de Srambad (refId=29705) "),
    ]);
    assert_eq!(tracker.recorder.take_picked_up(), picked(&[("Pelage de Fléopard", 11), ("Fragment de clef de Srambad", 1)]));

    // An item bought at the market place is written as picked up.
    let mut tracker = CombatTurnTracker::new();
    feed(&mut tracker, &[
        ("01:04,111", "[Information (jeu)] Vous avez perdu 1 kama."),
        ("01:04,112", "[Information (jeu)] Vous avez ramassé 1x Essence de Squelette Relevé ."),
    ]);
    assert_eq!(tracker.recorder.take_picked_up(), picked(&[("Essence de Squelette Relevé", 1)]));
}
