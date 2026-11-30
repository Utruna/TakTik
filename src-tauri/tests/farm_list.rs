use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};

use taktik_lib::catalog::Catalog;
use taktik_lib::farm_list::FarmList;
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
    let names: Vec<&str> = catalog.search_items("epee", 10).into_iter().map(|(name, _)| name).collect();
    // Starting with it first.
    assert_eq!(names, ["Épée de Boisaille", "Grande Épée"]);
    assert_eq!(catalog.search_items("BRULE", 10), [("Chair de Mort-brûlé", 3)]);
    assert!(catalog.search_items("  ", 10).is_empty());
    assert_eq!(catalog.search_items("e", 1).len(), 1);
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
    assert_eq!(catalog.search_items("sioupere", 5), [("Sioupère-Glou Imparfaite", 73921115)]);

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

#[test]
fn a_goal_adds_to_the_targets_and_plus_besoin_takes_it_back() {
    let path = temp_path();
    let mut list = FarmList::open(path.clone());
    let belt = "Ceinture de Mort-brûlé (Mythique)";
    let needs = |list: &[(&str, u64, u64)]| list.iter().map(|(n, q, h)| (n.to_string(), *q, *h)).collect::<Vec<_>>();
    list.add("Chair de Mort-brûlé", 5).unwrap();
    // The belt itself, added on its own first: the goal takes its place.
    list.add("Ceinture de Mort-brûlé", 1).unwrap();
    // 4 Bois already in the bag.
    list.add_goal(belt, "Ceinture de Mort-brûlé", 3, 1, &needs(&[("Chair de Mort-brûlé", 10, 0), ("Bois", 9, 4)])).unwrap();
    list.add_goal(belt, "Ceinture de Mort-brûlé", 3, 1, &needs(&[("Bois", 1, 0)])).unwrap();
    list.add_goal("Dague Ario (Légendaire)", "Dague Ario", 4, 1, &needs(&[("Bois", 2, 0)])).unwrap();
    let items = list.items();
    assert_eq!((items[0].name.as_str(), items[0].target, items[0].have), ("Chair de Mort-brûlé", 15, 0));
    assert_eq!((items[1].name.as_str(), items[1].target, items[1].have), ("Bois", 12, 4));
    assert_eq!(items[1].sources, [belt, "Dague Ario (Légendaire)"]);
    assert_eq!(list.goals().len(), 2);
    assert!(!list.items().iter().any(|item| item.name == "Ceinture de Mort-brûlé"));
    assert_eq!(list.goals()[0].resources, [("Chair de Mort-brûlé".to_string(), 10), ("Bois".to_string(), 10)]);
    // 0/10 Chair, 4/10 Bois.
    assert!((list.goal_completion(&list.goals()[0]) - 0.2).abs() < 1e-9);

    // Kept on disk.
    assert_eq!(FarmList::open(path.clone()).goals(), list.goals());

    // No more need for the belt: the Chair keeps its own 5, the Bois the Dague's 2.
    list.remove_goal(belt).unwrap();
    let items = list.items();
    assert_eq!((items[0].name.as_str(), items[0].target), ("Chair de Mort-brûlé", 5));
    assert_eq!((items[1].name.as_str(), items[1].target), ("Bois", 2));
    assert_eq!(items[1].sources, ["Dague Ario (Légendaire)"]);
    // Back to farming the Dague itself: its Bois go, the Dague joins the list.
    list.goal_to_item("Dague Ario (Légendaire)").unwrap();
    let names: Vec<(&str, u64)> = list.items().iter().map(|item| (item.name.as_str(), item.target)).collect();
    assert_eq!(names, [("Chair de Mort-brûlé", 5), ("Dague Ario", 1)]);
    list.remove("Dague Ario").unwrap();
    assert_eq!(list.items().len(), 1);
    assert!(list.goals().is_empty());
    assert!(list.remove_goal("Dague Ario (Légendaire)").is_err());
}

#[test]
fn what_came_from_a_build_stays_tied_to_it() {
    use taktik_lib::farm_list::FarmBuild;
    let path = temp_path();
    let mut list = FarmList::open(path.clone());
    let needs = |list: &[(&str, u64, u64)]| list.iter().map(|(n, q, h)| (n.to_string(), *q, *h)).collect::<Vec<_>>();
    let build = FarmBuild {
        url: "https://zenithwakfu.com/builder/c8f01".into(),
        name: "Hupper mêlée".into(),
        site: "Zenith".into(),
        level: Some(200),
        hidden: false,
    };
    list.add("Chair de Mort-brûlé", 5).unwrap();
    list.add_goal("Dague Ario (Légendaire)", "Dague Ario", 4, 1, &needs(&[("Bois", 2, 0), ("Chair de Mort-brûlé", 3, 0)])).unwrap();
    list.add("Dofus Pourpre", 1).unwrap();
    list.link_to_build(build.clone(), &["Dague Ario (Légendaire)".into()], &["Dofus Pourpre".into()]).unwrap();

    assert_eq!(list.builds(), [build.clone()]);
    // "Masquer", kept on disk.
    list.set_hidden("build", &build.url, true).unwrap();
    list.set_hidden("item", "Dofus Pourpre", true).unwrap();
    assert!(list.set_hidden("goal", "Inconnu", true).is_err());
    assert!(FarmList::open(path.clone()).builds()[0].hidden);
    assert!(FarmList::open(path.clone()).items().iter().any(|i| i.name == "Dofus Pourpre" && i.hidden));
    list.set_hidden("build", &build.url, false).unwrap();
    assert_eq!(list.goals()[0].build.as_deref(), Some(build.url.as_str()));
    let reopened = FarmList::open(path);
    assert_eq!(reopened.builds(), list.builds());
    assert_eq!(reopened.goals(), list.goals());

    // "Plus besoin" on the build: its goal (and what it added), its Dofus go;
    // the Chair keeps its own 5.
    list.remove_build(&build.url).unwrap();
    let left: Vec<(&str, u64)> = list.items().iter().map(|i| (i.name.as_str(), i.target)).collect();
    assert_eq!(left, [("Chair de Mort-brûlé", 5)]);
    assert!(list.builds().is_empty() && list.goals().is_empty());

    // A build whose last goal goes leaves too.
    list.add_goal("Dague Ario (Légendaire)", "Dague Ario", 4, 1, &needs(&[("Bois", 2, 0)])).unwrap();
    list.link_to_build(build, &["Dague Ario (Légendaire)".into()], &[]).unwrap();
    list.remove_goal("Dague Ario (Légendaire)").unwrap();
    assert!(list.builds().is_empty());
}

#[test]
fn drag_and_drop_moves_in_and_out_of_a_build() {
    use taktik_lib::farm_list::FarmBuild;
    let mut list = FarmList::open(temp_path());
    let needs = |list: &[(&str, u64, u64)]| list.iter().map(|(n, q, h)| (n.to_string(), *q, *h)).collect::<Vec<_>>();
    let url = "https://wakfuli.com/builder/x".to_string();
    let build = FarmBuild { url: url.clone(), name: "B".into(), site: "Wakfuli".into(), level: None, hidden: false };
    list.add("A", 1).unwrap();
    list.add("B", 1).unwrap();
    list.add("C", 1).unwrap();
    list.add_goal("G1", "G1", 4, 1, &needs(&[("Bois", 1, 0)])).unwrap();
    list.add_goal("G2", "G2", 4, 1, &needs(&[("Bois", 1, 0)])).unwrap();
    list.link_to_build(build, &["G1".into()], &["A".into()]).unwrap();
    let names = |list: &FarmList| list.items().iter().map(|i| (i.name.clone(), i.build.is_some())).collect::<Vec<_>>();

    // C before A, into the build.
    list.move_entry("item", "C", Some(&url), Some("A")).unwrap();
    assert_eq!(names(&list)[..3], [("C".to_string(), true), ("A".to_string(), true), ("B".to_string(), false)]);
    // A out of the build, at the end.
    list.move_entry("item", "A", None, None).unwrap();
    assert_eq!(names(&list).last().unwrap(), &("A".to_string(), false));
    // G2 into the build, before G1; G1 out: the build stays (empty of goals).
    list.move_entry("goal", "G2", Some(&url), Some("G1")).unwrap();
    list.move_entry("goal", "G1", None, None).unwrap();
    let goals: Vec<(&str, bool)> = list.goals().iter().map(|g| (g.label.as_str(), g.build.is_some())).collect();
    assert_eq!(goals, [("G2", true), ("G1", false)]);
    assert_eq!(list.builds().len(), 1);
    assert!(list.move_entry("item", "C", Some("https://inconnu"), None).is_err());
    assert!(list.move_entry("item", "Z", None, None).is_err());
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
