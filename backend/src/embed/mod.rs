//! Sentence embeddings. The rest of the app only sees the [`Embedder`] trait.
//!
//! Two implementations:
//! * [`minilm::MiniLmEmbedder`] — real `sentence-transformers/all-MiniLM-L6-v2` (pure-Rust inference via candle).
//! * [`hash::HashEmbedder`] — deterministic offline fallback (hashed char n-grams + words), for tests/CI and
//!   for when the model cannot be loaded.

pub mod hash;
pub mod minilm;

use std::path::PathBuf;
use std::sync::Arc;

/// Embedding dimensionality (all-MiniLM-L6-v2).
pub const EMBED_DIM: usize = 384;

#[derive(Debug, thiserror::Error)]
pub enum EmbedError {
    #[error("embedding failed: {0}")]
    Failed(String),
}

pub trait Embedder: Send + Sync {
    /// Human-readable identifier, reported by `/api/health`.
    fn name(&self) -> &str;

    /// L2-normalised embedding of length [`EMBED_DIM`]. Blocking / CPU-bound: call from `spawn_blocking`.
    fn embed(&self, text: &str) -> Result<Vec<f32>, EmbedError>;
}

pub fn l2_normalize(v: &mut [f32]) {
    let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm > 1e-12 {
        for x in v.iter_mut() {
            *x /= norm;
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EmbedderChoice {
    /// Try the real model, fall back to the hash embedder (loud warning) if it cannot be loaded.
    Auto,
    /// Real model only; failure to load is fatal.
    Model,
    /// Hash embedder only.
    Hash,
}

impl EmbedderChoice {
    pub fn parse(s: &str) -> Result<Self, String> {
        match s.trim().to_ascii_lowercase().as_str() {
            "" | "auto" => Ok(Self::Auto),
            "model" | "minilm" | "real" => Ok(Self::Model),
            "hash" | "fallback" => Ok(Self::Hash),
            other => Err(format!("unknown FLOWERPOT_EMBEDDER value {other:?} (use auto|minilm|hash)")),
        }
    }
}

/// Default model cache directory: `$FLOWERPOT_MODEL_DIR`, else `$XDG_CACHE_HOME/flowerpot/models`,
/// else `~/.cache/flowerpot/models`, else `./models`.
pub fn default_model_dir() -> PathBuf {
    if let Some(d) = std::env::var_os("XDG_CACHE_HOME").filter(|v| !v.is_empty()) {
        return PathBuf::from(d).join("flowerpot").join("models");
    }
    if let Some(h) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
        return PathBuf::from(h).join(".cache").join("flowerpot").join("models");
    }
    PathBuf::from("models")
}

/// Build the embedder according to `choice`. Blocking (may download ~90 MB on first run).
pub fn load_embedder(choice: EmbedderChoice, model_dir: &std::path::Path) -> Result<Arc<dyn Embedder>, String> {
    match choice {
        EmbedderChoice::Hash => Ok(Arc::new(hash::HashEmbedder::new())),
        EmbedderChoice::Model => minilm::MiniLmEmbedder::load(model_dir)
            .map(|e| Arc::new(e) as Arc<dyn Embedder>)
            .map_err(|e| format!("could not load embedding model: {e}")),
        EmbedderChoice::Auto => match minilm::MiniLmEmbedder::load(model_dir) {
            Ok(e) => Ok(Arc::new(e)),
            Err(e) => {
                tracing::warn!("==================================================================");
                tracing::warn!("COULD NOT LOAD THE SENTENCE-EMBEDDING MODEL: {e}");
                tracing::warn!("FALLING BACK to the hashed n-gram embedder: plant genomes will only");
                tracing::warn!("reflect surface text similarity, not meaning. Set FLOWERPOT_MODEL_DIR");
                tracing::warn!("or check network access to huggingface.co.");
                tracing::warn!("==================================================================");
                Ok(Arc::new(hash::HashEmbedder::new()))
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn choice_parsing() {
        assert_eq!(EmbedderChoice::parse("").unwrap(), EmbedderChoice::Auto);
        assert_eq!(EmbedderChoice::parse("HASH").unwrap(), EmbedderChoice::Hash);
        assert_eq!(EmbedderChoice::parse("minilm").unwrap(), EmbedderChoice::Model);
        assert!(EmbedderChoice::parse("bert-large").is_err());
    }

    #[test]
    fn auto_falls_back_to_hash_when_model_unavailable() {
        // /proc is not writable, so the model dir cannot be created: loading must fail and Auto must fall back.
        let dir = std::path::Path::new("/proc/flowerpot-no-such-dir");
        let e = load_embedder(EmbedderChoice::Auto, dir).expect("auto never fails");
        assert_eq!(e.name(), hash::HASH_EMBEDDER_NAME);
        assert!(load_embedder(EmbedderChoice::Model, dir).is_err());
    }
}
