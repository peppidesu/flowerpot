use std::net::SocketAddr;
use std::path::PathBuf;

use crate::embed::{EmbedderChoice, default_model_dir};

#[derive(Debug, Clone)]
pub struct Config {
    pub addr: SocketAddr,
    pub db_path: PathBuf,
    pub static_dir: PathBuf,
    pub embedder: EmbedderChoice,
    pub model_dir: PathBuf,
    /// `FLOWERPOT_ALLOWED_ORIGINS`: comma-separated extra browser origins for the WebSocket, e.g. when a
    /// reverse proxy rewrites the `Host` header. Same-origin pages are always allowed.
    pub allowed_origins: Vec<String>,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        Self::from_lookup(|k| std::env::var(k).ok())
    }

    /// `lookup` abstracts the environment so this is testable without touching process state.
    pub fn from_lookup(lookup: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let get = |k: &str| lookup(k).filter(|v| !v.trim().is_empty());
        let addr = get("FLOWERPOT_ADDR").unwrap_or_else(|| "127.0.0.1:3001".into());
        Ok(Self {
            addr: addr.parse().map_err(|e| format!("invalid FLOWERPOT_ADDR {addr:?}: {e}"))?,
            db_path: get("FLOWERPOT_DB").unwrap_or_else(|| "./flowerpot.db".into()).into(),
            static_dir: get("FLOWERPOT_STATIC_DIR").unwrap_or_else(|| "../frontend/dist".into()).into(),
            embedder: EmbedderChoice::parse(&get("FLOWERPOT_EMBEDDER").unwrap_or_default())?,
            model_dir: get("FLOWERPOT_MODEL_DIR").map(PathBuf::from).unwrap_or_else(default_model_dir),
            allowed_origins: get("FLOWERPOT_ALLOWED_ORIGINS")
                .map(|v| {
                    v.split(',').map(|o| o.trim().trim_end_matches('/').to_owned()).filter(|o| !o.is_empty()).collect()
                })
                .unwrap_or_default(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_and_overrides() {
        let c = Config::from_lookup(|_| None).unwrap();
        assert_eq!(c.addr, "127.0.0.1:3001".parse().unwrap());
        assert_eq!(c.db_path, PathBuf::from("./flowerpot.db"));
        assert_eq!(c.static_dir, PathBuf::from("../frontend/dist"));
        assert_eq!(c.embedder, EmbedderChoice::Auto);

        let c = Config::from_lookup(|k| match k {
            "FLOWERPOT_ADDR" => Some("0.0.0.0:8080".into()),
            "FLOWERPOT_EMBEDDER" => Some("hash".into()),
            "FLOWERPOT_DB" => Some("/tmp/x.db".into()),
            "FLOWERPOT_MODEL_DIR" => Some("/tmp/m".into()),
            _ => None,
        })
        .unwrap();
        assert_eq!(c.addr.port(), 8080);
        assert_eq!(c.embedder, EmbedderChoice::Hash);
        assert_eq!(c.model_dir, PathBuf::from("/tmp/m"));
    }

    #[test]
    fn bad_values_are_errors() {
        assert!(Config::from_lookup(|k| (k == "FLOWERPOT_ADDR").then(|| "nope".into())).is_err());
        assert!(Config::from_lookup(|k| (k == "FLOWERPOT_EMBEDDER").then(|| "gpt".into())).is_err());
    }
}
