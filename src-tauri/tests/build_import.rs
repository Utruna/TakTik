use serde_json::json;

use taktik_lib::build_import::{from_wakfuli, from_zenith, is_builder_link, parse_link, Source};

#[test]
fn recognizes_the_builders_links() {
    assert_eq!(
        parse_link("https://wakfuli.com/builder/564c5fd1-a470-46d5-94fe-ce9b2ac7d543/enchants"),
        Ok(Source::Wakfuli("564c5fd1-a470-46d5-94fe-ce9b2ac7d543".into()))
    );
    assert_eq!(parse_link("https://stratfu.fr/builder/?b=qvmpti"), Ok(Source::Stratfu("qvmpti".into())));
    assert_eq!(parse_link("https://zenithwakfu.com/builder/c8f01"), Ok(Source::Zenith("c8f01".into())));
    assert!(parse_link("https://wakfuli.com/").is_err());
    assert!(parse_link("https://example.com/builder/abc").is_err());
}

#[test]
fn only_opens_the_builders_links() {
    assert!(is_builder_link("https://wakfuli.com/builder/564c5fd1-a470-46d5-94fe-ce9b2ac7d543/enchants"));
    assert!(is_builder_link("https://www.zenithwakfu.com/builder/c8f01"));
    assert!(is_builder_link("https://stratfu.fr/builder/?b=qvmpti"));
    assert!(!is_builder_link("http://wakfuli.com/builder/x"));
    assert!(!is_builder_link("https://wakfuli.com.evil.example/builder/x"));
    assert!(!is_builder_link("https://evil.example/?https://wakfuli.com/"));
    assert!(!is_builder_link("file:///C:/Windows/System32/calc.exe"));
}

#[test]
fn reads_wakfuli_and_zenith_builds() {
    let wakfuli = from_wakfuli(&json!({ "data": {
        "name": "Élémentaire",
        "equipments": [
            { "data": { "id": "HEAD" }, "item": { "id": 19715, "name": "Couvre-Chef Or" } },
            { "data": { "id": "LEFT_HAND" }, "item": { "id": 27504 } },
            { "data": { "id": "RIGHT_HAND" }, "item": null },
        ],
    } }));
    assert_eq!((wakfuli.site, wakfuli.name.as_str()), ("Wakfuli", "Élémentaire"));
    assert_eq!(wakfuli.items, [("HEAD".to_string(), 19715), ("LEFT_HAND".to_string(), 27504)]);

    let zenith = from_zenith(&json!({
        "name_build": "Hupper mêlée low cost",
        "equipments": [{ "id_equipment": 21784, "id_equipment_type": 103 }, { "id_equipment": 21868, "id_equipment_type": 132 }],
    }));
    assert_eq!(zenith.name, "Hupper mêlée low cost");
    assert_eq!(zenith.items, [("103".to_string(), 21784), ("132".to_string(), 21868)]);
}

/// Against the real sites, with the links the feature was built from:
/// `cargo test --test build_import -- --ignored`.
#[test]
#[ignore = "network"]
fn reads_the_real_builds() {
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    for link in [
        "https://wakfuli.com/builder/564c5fd1-a470-46d5-94fe-ce9b2ac7d543/enchants",
        "https://zenithwakfu.com/builder/c8f01",
    ] {
        let build = runtime.block_on(taktik_lib::build_import::fetch(parse_link(link).unwrap())).unwrap();
        println!("{} « {} » : {:?}", build.site, build.name, build.items);
        assert!(build.items.len() >= 10, "{link}");
    }
    let stratfu = runtime.block_on(taktik_lib::build_import::fetch(parse_link("https://stratfu.fr/builder/?b=qvmpti").unwrap()));
    assert!(stratfu.is_err());
}
