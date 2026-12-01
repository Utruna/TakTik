//! Importing a build from a builder site's link, for the farm list: only the
//! game ids of its equipment are taken from the site — names, rarities,
//! icons and recipes come from the icon pack, like everywhere else.
//!
//! What each site gives (looked at in Nov. 2026):
//!   - Wakfuli, `wakfuli.com/builder/<uuid>[/…]`: `api.wakfuli.com/api/v2/builds/<uuid>`
//!     → `data.equipments[].item.id` (+ `data.id`, the slot);
//!   - Zenith, `zenithwakfu.com/builder/<code>`: `api.zenithwakfu.com/builder/api/build/<code>`
//!     (with the site's `X-Requested-With` header) → `equipments[].id_equipment`;
//!   - Stratfu, `stratfu.fr/builder/?b=<code>`: its API only answers its own
//!     pages, on purpose — not read.
//!
//! Other builders can be compiled in from `extra_builders.rs`, a file kept
//! out of the repo: build.rs turns `taktik_extra_builders` on when it's there.

use serde_json::Value;
use std::time::Duration;

#[cfg(taktik_extra_builders)]
#[path = "extra_builders.rs"]
mod extra;

const TIMEOUT: Duration = Duration::from_secs(20);
/// A build is a few hundred KB at most.
pub(crate) const MAX_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Source {
    Wakfuli(String),
    Zenith(String),
    Stratfu(String),
    #[cfg(taktik_extra_builders)]
    Extra(extra::Source),
}

impl Source {
    /// The build's own link, whatever form of it was pasted (`/edit`, a
    /// trailing slash, upper case…): what identifies a build in the farm list.
    pub fn canonical_url(&self) -> String {
        match self {
            Source::Wakfuli(uuid) => format!("https://wakfuli.com/builder/{}", uuid.to_ascii_lowercase()),
            Source::Zenith(code) => format!("https://zenithwakfu.com/builder/{code}"),
            Source::Stratfu(code) => format!("https://stratfu.fr/builder/?b={code}"),
            #[cfg(taktik_extra_builders)]
            Source::Extra(source) => extra::canonical_url(source),
        }
    }
}

/// The canonical link of a pasted one, if it's a build's.
pub fn canonical_link(text: &str) -> Option<String> {
    parse_link(text).ok().map(|source| source.canonical_url())
}

/// A build as the site has it: its name and its equipment, (slot, item id).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportedBuild {
    pub site: &'static str,
    pub name: String,
    pub level: Option<u64>,
    pub items: Vec<(String, u64)>,
}

pub(crate) fn token(text: &str) -> Option<String> {
    let token: String = text.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    (!token.is_empty()).then_some(token)
}

/// Whether a link is one of a known builder's, the only links the app opens
/// in the browser for the farm list.
pub fn is_builder_link(link: &str) -> bool {
    let Some(rest) = link.strip_prefix("https://") else { return false };
    let host = rest.split(['/', '?', '#']).next().unwrap_or_default().to_ascii_lowercase();
    let host = host.strip_prefix("www.").unwrap_or(&host);
    #[cfg(taktik_extra_builders)]
    if extra::HOSTS.contains(&host) {
        return true;
    }
    ["wakfuli.com", "zenithwakfu.com", "stratfu.fr"].contains(&host)
}

/// What a pasted link points to.
pub fn parse_link(text: &str) -> Result<Source, String> {
    let link = text.trim();
    let lower = link.to_ascii_lowercase();
    let after = |marker: &str| lower.find(marker).map(|at| &link[at + marker.len()..]);
    if lower.contains("wakfuli.com") {
        return after("/builder/").and_then(token).map(Source::Wakfuli).ok_or_else(|| "Lien Wakfuli sans build.".into());
    }
    #[cfg(taktik_extra_builders)]
    if let Some(source) = extra::parse_link(link, &lower) {
        return source.map(Source::Extra);
    }
    if lower.contains("zenithwakfu.com") {
        return after("/builder/").and_then(token).map(Source::Zenith).ok_or_else(|| "Lien Zenith sans build.".into());
    }
    if lower.contains("stratfu.fr") {
        return after("b=").and_then(token).map(Source::Stratfu).ok_or_else(|| "Lien Stratfu sans build.".into());
    }
    Err("Lien non reconnu : Wakfuli ou Zenith.".into())
}

pub fn from_wakfuli(value: &Value) -> ImportedBuild {
    let data = &value["data"];
    let items = data["equipments"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|e| Some((e["data"]["id"].as_str().unwrap_or_default().to_string(), e["item"]["id"].as_u64()?)))
        .collect();
    ImportedBuild { site: "Wakfuli", name: data["name"].as_str().unwrap_or_default().to_string(), level: data["level"].as_u64(), items }
}

pub fn from_zenith(value: &Value) -> ImportedBuild {
    let items = value["equipments"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|e| Some((e["id_equipment_type"].as_u64().map(|t| t.to_string()).unwrap_or_default(), e["id_equipment"].as_u64()?)))
        .collect();
    ImportedBuild {
        site: "Zenith",
        name: value["name_build"].as_str().unwrap_or_default().to_string(),
        level: value["level_build"].as_u64(),
        items,
    }
}

pub(crate) async fn get(client: &reqwest::Client, url: &str, xhr: bool) -> Result<Vec<u8>, String> {
    let mut request = client.get(url);
    if xhr {
        request = request.header("X-Requested-With", "XMLHttpRequest");
    }
    let response = request.send().await.map_err(|_| "Le site du builder ne répond pas.")?;
    match response.status().as_u16() {
        200..=299 => {}
        404 => return Err("Build introuvable : le lien est-il complet, le build public ?".into()),
        403 => return Err("Ce build est privé, ou le site refuse la lecture.".into()),
        status => return Err(format!("Le site du builder a répondu {status}.")),
    }
    let bytes = response.bytes().await.map_err(|_| "Build incomplet.")?;
    if bytes.len() > MAX_BYTES {
        return Err("Réponse trop grosse pour un build.".into());
    }
    Ok(bytes.to_vec())
}

pub(crate) fn json(bytes: &[u8]) -> Result<Value, String> {
    serde_json::from_slice(bytes).map_err(|_| "Réponse illisible du site du builder.".into())
}

/// Reads the build a link points to.
pub async fn fetch(source: Source) -> Result<ImportedBuild, String> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .user_agent(concat!("Taktik/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;
    let build = match source {
        Source::Wakfuli(uuid) => from_wakfuli(&json(&get(&client, &format!("https://api.wakfuli.com/api/v2/builds/{uuid}"), false).await?)?),
        #[cfg(taktik_extra_builders)]
        Source::Extra(source) => extra::fetch(&client, source).await?,
        Source::Zenith(code) => {
            from_zenith(&json(&get(&client, &format!("https://api.zenithwakfu.com/builder/api/build/{code}"), true).await?)?)
        }
        Source::Stratfu(_) => {
            return Err("Stratfu ne laisse pas d'autres applications lire ses builds. Ajoute ses objets à la main, \
                        ou recrée le build sur Wakfuli ou Zenith."
                .into())
        }
    };
    if build.items.is_empty() {
        return Err("Ce build n'a aucun équipement.".into());
    }
    Ok(build)
}
