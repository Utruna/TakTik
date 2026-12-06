//! The game in another language than French: its log lines are rewritten in
//! French as they're read (see log_reader), so everything downstream (turns,
//! recap, loot) only ever knows the French log.
//!
//! The sentences are the client's own texts (texts_<lang>.properties, same key
//! in every language: fight.spellCast, hp.var, fight.remaining.time.reported,
//! item.selfLoot, kama.gain, infoPop.xpGain, fight.open.report, content.10.200
//! "Passe son tour", content.10.307 "Invoque un(e) [#1]"…), checked against a
//! real English fight (2026-12-06):
//!   [Fight Log] Lueur Etherique casts Energy Flux. (Critical)
//!   [Fight Log] Wabbits: -1,477 HP (Light) (Earth) (Block!)
//!   [Game Log] You have picked up 3x Wabbit Fuw .
//! The `[_FL_]`, `[FIGHT]` and `[Trade]` lines are the same in every language.
//!
//! Spell and item names are put back in French too, from the icon pack's
//! name tables (see `set_names`): icons, combos, the farm list… all know
//! them by their French name. Monster names stay as the game wrote them.

use regex::{Captures, Regex};
use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, RwLock};

/// The languages the game's log can be read in (besides French).
pub const LOG_LANGUAGES: [&str; 2] = ["en", "es"];

/// The French name of spells and items, by their name in another language.
#[derive(Debug, Default)]
pub struct Names {
    /// language -> its spell name -> the French one.
    pub spells: HashMap<String, HashMap<String, String>>,
    /// language -> its item name -> the French one.
    pub items: HashMap<String, HashMap<String, String>>,
}

static NAMES: LazyLock<RwLock<Arc<Names>>> = LazyLock::new(|| RwLock::new(Arc::new(Names::default())));

/// The name tables to translate with, from now on (the pack's, see catalog).
pub fn set_names(names: Names) {
    *NAMES.write().unwrap_or_else(|e| e.into_inner()) = Arc::new(names);
}

fn names() -> Arc<Names> {
    NAMES.read().unwrap_or_else(|e| e.into_inner()).clone()
}

fn french<'a>(table: &'a HashMap<String, HashMap<String, String>>, lang: &str, name: &'a str) -> &'a str {
    table.get(lang).and_then(|names| names.get(name.trim())).map_or(name, String::as_str)
}

/// The language a game message is written in ("fr", "en", "es"), None for
/// any other line (the client's own traces, [_FL_]…).
pub fn language_of(line: &str) -> Option<&'static str> {
    if line.contains("[Information (combat)]") || line.contains("[Information (jeu)]") {
        Some("fr")
    } else if line.contains("[Fight Log]") || line.contains("[Game Log]") {
        Some("en")
    } else if line.contains("[Información (combate)]") || line.contains("[Información (juego)]") {
        Some("es")
    } else {
        None
    }
}

fn re(pattern: &str) -> Regex {
    Regex::new(&format!("(?i){pattern}")).expect("valid regex")
}

/// A number as the game groups it ("2,096,609", "2.096.609", "2 096 609").
const NUM: &str = r"([0-9][0-9.,\s]*?)";

/// One language's sentences, as patterns.
struct Lang {
    code: &'static str,
    fight_channel: &'static str,
    game_channel: &'static str,
    cast: Regex,
    hp: Regex,
    armor: Regex,
    xp: Regex,
    turn_end: Regex,
    misses_turn: Regex,
    summons_named: Regex,
    summons: Regex,
    fight_over: Regex,
    picked_up: Regex,
    kamas: Regex,
    /// English/Spanish tag -> the French log's.
    tags: &'static [(&'static str, &'static str)],
}

const EN_TAGS: &[(&str, &str)] = &[
    ("Water", "Eau"),
    ("Fire", "Feu"),
    ("Earth", "Terre"),
    ("Air", "Air"),
    ("Neutral", "Neutre"),
    ("Light", "Lumière"),
    ("Stasis", "Stasis"),
    ("Block!", "Parade !"),
    ("Critical", "Critiques"),
    ("Health Steal", "Vol de vie"),
];

const ES_TAGS: &[(&str, &str)] = &[
    ("Agua", "Eau"),
    ("Fuego", "Feu"),
    ("Tierra", "Terre"),
    ("Aire", "Air"),
    ("Neutral", "Neutre"),
    ("Neutro", "Neutre"),
    ("Luz", "Lumière"),
    ("Stasis", "Stasis"),
    ("¡Anticipación!", "Parade !"),
    ("Crítico", "Critiques"),
    ("Críticos", "Critiques"),
    ("Robo de vida", "Vol de vie"),
];

static LANGS: LazyLock<[Lang; 2]> = LazyLock::new(|| {
    [
        Lang {
            code: "en",
            fight_channel: "Fight Log",
            game_channel: "Game Log",
            cast: re(r"^(.+?)\s+casts\s+(.+?)\.\s*(.*)$"),
            hp: re(&format!(r"^(.+?):\s+([+-]){NUM}\s+HP\b(.*)$")),
            armor: re(&format!(r"^(.+?):\s+{NUM}\s+Armor\b(.*)$")),
            xp: re(&format!(r"^(.+?)\s*:\s*\+{NUM}\s+XP\s+points\b(.*)$")),
            turn_end: re(r"^([0-9]+)\s+seconds?\s+carried\s+over\s+to\s+the\s+next\s+turn"),
            misses_turn: re(r"^([^:]+):\s+Misses\s+a\s+turn"),
            summons_named: re(r"^(.+?):\s+Summons\s+a\(n\)\s+(.+?)\s*$"),
            summons: re(r"^(.+?):\s+Summons\b(.*)$"),
            fight_over: re(r"^The\s+fight\s+is\s+over\b"),
            picked_up: re(&format!(r"^You\s+have\s+picked\s+up\s+{NUM}\s*x\s+(.+?)\s*\.?$")),
            kamas: re(&format!(r"^You've\s+earned\s+{NUM}\s+kamas?\b")),
            tags: EN_TAGS,
        },
        Lang {
            code: "es",
            fight_channel: "Información (combate)",
            game_channel: "Información (juego)",
            cast: re(r"^(.+?)\s+lanza\s+el\s+hechizo\s+(.+?)\.\s*(.*)$"),
            hp: re(&format!(r"^(.+?):\s+([+-]){NUM}\s+PdV\b(.*)$")),
            armor: re(&format!(r"^(.+?):\s+{NUM}\s+armadura\b(.*)$")),
            xp: re(&format!(r"^(.+?)\s*:\s*\+{NUM}\s+puntos\s+de\s+XP\b(.*)$")),
            turn_end: re(r"^([0-9]+)\s+segundos?\s+devueltos?\s+para\s+el\s+siguiente\s+turno"),
            misses_turn: re(r"^([^:]+):\s+Pasa\s+su\s+turno"),
            summons_named: re(r"^(.+?):\s+Invoca\s+un\(a\)\s+(.+?)\s*$"),
            summons: re(r"^(.+?):\s+Invoca\b(.*)$"),
            fight_over: re(r"^Combate\s+terminado\b"),
            picked_up: re(&format!(r"^Has\s+recogido\s+{NUM}\s*x\s+(.+?)\s*\.?$")),
            kamas: re(&format!(r"^Has\s+ganado\s+{NUM}\s+kamas?\b")),
            tags: ES_TAGS,
        },
    ]
});

static PARENTHESES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\(([^()]*)\)").expect("valid regex"));
/// "[Trade] le joueur Lueur Ambre donne : 0K ; 11xWabbit Fuw (refId=27052) …":
/// the sentence is French in every language, the item names aren't.
static TRADE_ITEM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"([0-9]+)x(.+?)(\s*\(refId=[0-9]+\))").expect("valid regex"));

/// The line in French: as is when it already is (or isn't a game message).
///
/// `game_language`: the language the game was last seen writing in, for the
/// lines that don't say it themselves (trades).
pub fn to_french<'a>(line: &'a str, game_language: Option<&str>) -> Cow<'a, str> {
    // Cheap check first: every line of the log goes through here.
    if !line.contains(" Log] ") && !line.contains("[Información (") {
        return match game_language {
            Some(lang) if lang != "fr" && line.contains("[Trade]") && line.contains("refId=") => {
                let names = names();
                TRADE_ITEM.replace_all(line, |c: &Captures| format!("{}x{}{}", &c[1], french(&names.items, lang, &c[2]), &c[3]))
            }
            _ => Cow::Borrowed(line),
        };
    }
    for lang in LANGS.iter() {
        for (channel, fight) in [(lang.fight_channel, true), (lang.game_channel, false)] {
            let tag = format!("[{channel}] ");
            let Some(at) = line.find(&tag) else { continue };
            let (before, body) = (&line[..at], line[at + tag.len()..].trim_end());
            let translated = if fight { fight_line(lang, body) } else { game_line(lang, body) };
            let french_channel = if fight { "Information (combat)" } else { "Information (jeu)" };
            // A message the app doesn't read: only its channel is translated.
            let body = translated.unwrap_or_else(|| body.to_string());
            return Cow::Owned(format!("{before}[{french_channel}] {body}"));
        }
    }
    Cow::Borrowed(line)
}

fn fight_line(lang: &Lang, body: &str) -> Option<String> {
    if let Some(c) = lang.summons_named.captures(body) {
        return Some(format!("{}: Invoque un(e) {}", &c[1], &c[2]));
    }
    if let Some(c) = lang.summons.captures(body) {
        // "Summons a creature from the Gobgob": the French says which (and
        // the app only needs to know it's a summon; its name comes with the
        // [_FL_] line).
        return Some(format!("{}: Invoque{}", &c[1], &c[2]));
    }
    if let Some(c) = lang.misses_turn.captures(body) {
        return Some(format!("{}: Passe son tour", &c[1]));
    }
    if let Some(c) = lang.cast.captures(body) {
        let tags = tags(lang, &c[3]);
        let spell = french(&names().spells, lang.code, &c[2]).to_string();
        return Some(format!("{} lance le sort {spell}{}{tags}", &c[1], if tags.is_empty() { "" } else { " " }));
    }
    if let Some(c) = lang.hp.captures(body) {
        return Some(format!("{}: {}{} PV{}", &c[1], &c[2], amount(&c[3]), tags(lang, &c[4])));
    }
    if let Some(c) = lang.armor.captures(body) {
        return Some(format!("{}: {} Armure{}", &c[1], amount(&c[2]), tags(lang, &c[3])));
    }
    if let Some(c) = lang.xp.captures(body) {
        return Some(format!("{} : +{} points d'XP{}", &c[1], amount(&c[2]), &c[3]));
    }
    if let Some(c) = lang.turn_end.captures(body) {
        return Some(format!("{} secondes reportées pour le tour suivant.", &c[1]));
    }
    if lang.fight_over.is_match(body) {
        return Some("Combat terminé, cliquez ici pour rouvrir l'écran de fin de combat.".into());
    }
    None
}

fn game_line(lang: &Lang, body: &str) -> Option<String> {
    if let Some(c) = lang.picked_up.captures(body) {
        let item = french(&names().items, lang.code, &c[2]).to_string();
        return Some(format!("Vous avez ramassé {}x {item} .", amount(&c[1])));
    }
    if let Some(c) = lang.kamas.captures(body) {
        return Some(format!("Vous avez gagné {} kamas.", amount(&c[1])));
    }
    None
}

/// "2,096,609" -> "2096609": the French log's readers only keep the digits.
fn amount(text: &str) -> String {
    text.chars().filter(char::is_ascii_digit).collect()
}

/// "(Light) (Earth) (Block!)" -> "(Lumière) (Terre) (Parade !)"; a spell
/// ("(Puncture)", what caused a hit) is put back in French too, other tags (a
/// state…) are kept as they are.
fn tags(lang: &Lang, text: &str) -> String {
    let names = names();
    let tag = |word: &str| lang.tags.iter().find(|(other, _)| other.eq_ignore_ascii_case(word.trim())).map(|(_, fr)| *fr);
    let french = |word: &str| tag(word).or_else(|| names.spells.get(lang.code)?.get(word.trim()).map(String::as_str));
    PARENTHESES
        .replace_all(text, |c: &Captures| {
            let inner = &c[1];
            // "Neutral - Health Steal": the element is the first word.
            match inner.split_once(" - ") {
                Some((word, rest)) => match french(word) {
                    Some(fr) => format!("({fr} - {})", french(rest).unwrap_or(rest)),
                    None => c[0].to_string(),
                },
                None => french(inner).map_or_else(|| c[0].to_string(), |fr| format!("({fr})")),
            }
        })
        .into_owned()
}

#[cfg(test)]
mod tests {
    use super::to_french;

    const PREFIX: &str = " INFO 15:07:22,797 [AWT-EventQueue-0] (aOr:174) - ";

    fn fr(body: &str) -> String {
        to_french(&format!("{PREFIX}{body}"), None).trim_start_matches(PREFIX).to_string()
    }

    #[test]
    fn leaves_french_and_other_lines_alone() {
        for line in [
            " INFO 20:07:59,425 [AWT-EventQueue-0] (aOr:174) - [Information (combat)] Bellanaldelrey lance le sort Furole",
            " INFO 15:06:50,154 [AWT-EventQueue-0] (fgq:1404) - [_FL_] fightId=1632033945 Lueur Pourpre breed : 4 [8820880] isControlledByAI=false",
            " INFO 15:07:40,024 [AWT-EventQueue-0] (aUV:91) - [FIGHT] End fight with id 1632033945",
            "15:08:01,639 - [Trade] Envied'Hupper : Vend Freezing III 400k me mp",
        ] {
            assert_eq!(to_french(line, Some("en")), line);
        }
    }

    #[test]
    fn english_casts() {
        assert_eq!(fr("[Fight Log] Lueur Grenat casts Revitalization."), "[Information (combat)] Lueur Grenat lance le sort Revitalization");
        assert_eq!(
            fr("[Fight Log] Lueur Etherique casts Energy Flux. (Critical)"),
            "[Information (combat)] Lueur Etherique lance le sort Energy Flux (Critiques)"
        );
    }

    #[test]
    fn english_damage_heals_and_armor() {
        assert_eq!(
            fr("[Fight Log] Wabbits: -1,477 HP (Light) (Earth) (Block!)"),
            "[Information (combat)] Wabbits: -1477 PV (Lumière) (Terre) (Parade !)"
        );
        assert_eq!(fr("[Fight Log] Tiwabbit: -1,661 HP  (Air)"), "[Information (combat)] Tiwabbit: -1661 PV  (Air)");
        assert_eq!(
            fr("[Fight Log] Lueur Grenat: -212 HP (Neutral) (Puncture)"),
            "[Information (combat)] Lueur Grenat: -212 PV (Neutre) (Puncture)"
        );
        assert_eq!(
            fr("[Fight Log] Lueur Grenat: +350 HP (Neutral - Health Steal)"),
            "[Information (combat)] Lueur Grenat: +350 PV (Neutre - Vol de vie)"
        );
        assert_eq!(fr("[Fight Log] Lueur Grenat: +2,128 HP (Water)"), "[Information (combat)] Lueur Grenat: +2128 PV (Eau)");
        assert_eq!(fr("[Fight Log] Lueur Etherique: 690 Armor"), "[Information (combat)] Lueur Etherique: 690 Armure");
    }

    #[test]
    fn english_turns_summons_and_fight_end() {
        assert_eq!(
            fr("[Fight Log] 54 seconds carried over to the next turn."),
            "[Information (combat)] 54 secondes reportées pour le tour suivant."
        );
        assert_eq!(fr("[Fight Log] Lueur Pourpre: Misses a turn"), "[Information (combat)] Lueur Pourpre: Passe son tour");
        assert_eq!(fr("[Fight Log] Lueur Ocre: Summons a(n) Gobgob"), "[Information (combat)] Lueur Ocre: Invoque un(e) Gobgob");
        assert_eq!(
            fr("[Fight Log] Lueur Ocre: Summons a creature from the Gobgob"),
            "[Information (combat)] Lueur Ocre: Invoque a creature from the Gobgob"
        );
        assert_eq!(
            fr("[Fight Log] The fight is over. Click here to reopen the end-of-fight screen. "),
            "[Information (combat)] Combat terminé, cliquez ici pour rouvrir l'écran de fin de combat."
        );
        assert_eq!(
            fr("[Fight Log] Lueur Pourpre: +2,096,609 XP points.  Next level in: 18,689,011,786."),
            "[Information (combat)] Lueur Pourpre : +2096609 points d'XP.  Next level in: 18,689,011,786."
        );
    }

    #[test]
    fn english_loot_and_kamas() {
        assert_eq!(fr("[Game Log] You have picked up 3x Wabbit Fuw ."), "[Information (jeu)] Vous avez ramassé 3x Wabbit Fuw .");
        assert_eq!(fr("[Game Log] You've earned 64 kamas."), "[Information (jeu)] Vous avez gagné 64 kamas.");
        // Read by nothing: only the channel changes.
        assert_eq!(fr("[Game Log] You've lost 80 kamas."), "[Information (jeu)] You've lost 80 kamas.");
    }

    // Spanish: from the client's texts_es.properties, not seen in a real log yet.
    #[test]
    fn spanish_lines() {
        assert_eq!(
            fr("[Información (combate)] Lueur Grenat lanza el hechizo Revitalización. (Crítico)"),
            "[Information (combat)] Lueur Grenat lance le sort Revitalización (Critiques)"
        );
        assert_eq!(
            fr("[Información (combate)] Jalató: -1.477 PdV (Luz) (Tierra) (¡Anticipación!)"),
            "[Information (combat)] Jalató: -1477 PV (Lumière) (Terre) (Parade !)"
        );
        assert_eq!(fr("[Información (combate)] Lueur Etherique: 690 armadura"), "[Information (combat)] Lueur Etherique: 690 Armure");
        assert_eq!(
            fr("[Información (combate)] 54 segundos devueltos para el siguiente turno."),
            "[Information (combat)] 54 secondes reportées pour le tour suivant."
        );
        assert_eq!(fr("[Información (combate)] Lueur Pourpre: Pasa su turno"), "[Information (combat)] Lueur Pourpre: Passe son tour");
        assert_eq!(fr("[Información (combate)] Lueur Ocre: Invoca un(a) Gobgob"), "[Information (combat)] Lueur Ocre: Invoque un(e) Gobgob");
        assert_eq!(
            fr("[Información (combate)] Combate terminado, haz clic aquí para abrir la pantalla de fin de combate."),
            "[Information (combat)] Combat terminé, cliquez ici pour rouvrir l'écran de fin de combat."
        );
        assert_eq!(
            fr("[Información (combate)] Lueur Pourpre: +2.096.609 puntos de XP. Próximo nivel en: 1."),
            "[Information (combat)] Lueur Pourpre : +2096609 points d'XP. Próximo nivel en: 1."
        );
        assert_eq!(fr("[Información (juego)] Has recogido 3x Piel de Jalató ."), "[Information (jeu)] Vous avez ramassé 3x Piel de Jalató .");
        assert_eq!(fr("[Información (juego)] Has ganado 64 kamas."), "[Information (jeu)] Vous avez gagné 64 kamas.");
    }

    /// Shapes seen in a real Spanish log: lower-case tags, two spaces before
    /// them (kept, as in French), a capitalised "Armadura".
    #[test]
    fn spanish_lines_as_the_game_writes_them() {
        assert_eq!(
            fr("[Información (combate)] Lueur Grenat: +1.270 PdV (neutral - robo de vida)"),
            "[Information (combat)] Lueur Grenat: +1270 PV (Neutre - Vol de vie)"
        );
        assert_eq!(
            fr("[Información (combate)] Miluba: -959 PdV  (agua) (¡Anticipación!)"),
            "[Information (combat)] Miluba: -959 PV  (Eau) (Parade !)"
        );
        assert_eq!(fr("[Información (combate)] Lueur Etherique: 1.250 Armadura"), "[Information (combat)] Lueur Etherique: 1250 Armure");
        assert_eq!(
            fr("[Información (combate)] Lueur Opale lanza el hechizo Luz Mala. (Crítico)"),
            "[Information (combat)] Lueur Opale lance le sort Luz Mala (Critiques)"
        );
        assert_eq!(
            fr("[Información (juego)] Has recogido 2x Anillo de balí imperial ."),
            "[Information (jeu)] Vous avez ramassé 2x Anillo de balí imperial ."
        );
    }
}
