//! Spell and item names put back in French (alone in this test binary: the
//! name tables are global).

use std::collections::HashMap;
use taktik_lib::log_lang::{set_names, to_french, Names};

fn table(pairs: &[(&str, &str)]) -> HashMap<String, HashMap<String, String>> {
    let names = pairs.iter().map(|(other, fr)| (other.to_string(), fr.to_string())).collect();
    HashMap::from([("en".to_string(), names)])
}

#[test]
fn puts_spell_and_item_names_back_in_french() {
    set_names(Names {
        spells: table(&[("Revitalization", "Revitalisation"), ("Puncture", "Ponction")]),
        items: table(&[("Wabbit Fuw", "Poil de Wabbit")]),
    });
    let fr = |line: &str| to_french(line, Some("en")).into_owned();
    assert_eq!(
        fr("15:07:00,414 - [Fight Log] Lueur Grenat casts Revitalization. (Critical)"),
        "15:07:00,414 - [Information (combat)] Lueur Grenat lance le sort Revitalisation (Critiques)"
    );
    assert_eq!(
        fr("15:07:01,126 - [Fight Log] Lueur Grenat: -212 HP (Neutral) (Puncture)"),
        "15:07:01,126 - [Information (combat)] Lueur Grenat: -212 PV (Neutre) (Ponction)"
    );
    assert_eq!(
        fr("15:07:35,052 - [Game Log] You have picked up 3x Wabbit Fuw ."),
        "15:07:35,052 - [Information (jeu)] Vous avez ramassé 3x Poil de Wabbit ."
    );
    // Unknown to the tables: as the game wrote it.
    assert_eq!(
        fr("15:07:35,053 - [Game Log] You have picked up 1x Kwismas Nibble ."),
        "15:07:35,053 - [Information (jeu)] Vous avez ramassé 1x Kwismas Nibble ."
    );
    assert_eq!(
        fr("15:08:00,000 - [Trade] le joueur Lueur Ambre donne : 0K ; 11xWabbit Fuw (refId=27052) "),
        "15:08:00,000 - [Trade] le joueur Lueur Ambre donne : 0K ; 11xPoil de Wabbit (refId=27052) "
    );
}
