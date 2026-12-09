//! Real sentence embeddings: `sentence-transformers/all-MiniLM-L6-v2` (384 dims), run with candle
//! (pure Rust, CPU). We deliberately avoid onnxruntime: no native library to link or download, which
//! keeps the build reproducible on NixOS.
//!
//! The three model files are downloaded once from huggingface.co into `<model_dir>/all-MiniLM-L6-v2/`
//! and reused afterwards (fully offline once cached).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use candle_core::{Device, Tensor};
use candle_nn::VarBuilder;
use candle_transformers::models::bert::{BertModel, Config, DTYPE};
use tokenizers::{Tokenizer, TruncationParams};

use super::{EMBED_DIM, EmbedError, Embedder, l2_normalize};

pub const MINILM_NAME: &str = "all-MiniLM-L6-v2";
const REPO: &str = "sentence-transformers/all-MiniLM-L6-v2";
/// Pinned model revision (same one `flake.nix` packages), so a re-upload upstream can't change genomes.
const REVISION: &str = "1110a243fdf4706b3f48f1d95db1a4f5529b4d41";
const FILES: [&str; 3] = ["config.json", "tokenizer.json", "model.safetensors"];
/// all-MiniLM-L6-v2 was trained with a 256 token limit.
const MAX_TOKENS: usize = 256;

pub struct MiniLmEmbedder {
    model: BertModel,
    tokenizer: Tokenizer,
    device: Device,
}

impl MiniLmEmbedder {
    /// Load (downloading into the cache if needed). Blocking.
    ///
    /// If files that were already cached turn out to be unusable (truncated or corrupted by hand), they are
    /// deleted and fetched again once, rather than failing on every start (which in `auto` mode would
    /// silently pin the server to the hash fallback forever). A read-only dir (e.g. the Nix store) just errors.
    pub fn load(model_dir: &Path) -> Result<Self, String> {
        let dir = model_dir.join(MINILM_NAME);
        fs::create_dir_all(&dir).map_err(|e| format!("cannot create model dir {}: {e}", dir.display()))?;
        let downloaded = fetch_missing(&dir)?;
        match Self::from_dir(&dir) {
            Ok(m) => Ok(m),
            Err(e) if !downloaded => {
                tracing::warn!("cached model in {} is unusable ({e}); downloading it again", dir.display());
                for f in FILES {
                    let _ = fs::remove_file(dir.join(f));
                }
                fetch_missing(&dir)?;
                Self::from_dir(&dir).map_err(|e2| format!("{e2} (after re-download; first error: {e})"))
            }
            Err(e) => Err(e),
        }
    }

    fn from_dir(dir: &Path) -> Result<Self, String> {
        let device = Device::Cpu;
        let config: Config =
            serde_json::from_slice(&read(&dir.join("config.json"))?).map_err(|e| format!("bad config.json: {e}"))?;
        let weights = read(&dir.join("model.safetensors"))?;
        let vb = VarBuilder::from_buffered_safetensors(weights, DTYPE, &device)
            .map_err(|e| format!("bad model.safetensors: {e}"))?;
        let model = BertModel::load(vb, &config).map_err(|e| format!("cannot build model: {e}"))?;
        let mut tokenizer =
            Tokenizer::from_file(dir.join("tokenizer.json")).map_err(|e| format!("bad tokenizer.json: {e}"))?;
        tokenizer
            .with_truncation(Some(TruncationParams { max_length: MAX_TOKENS, ..Default::default() }))
            .map_err(|e| format!("tokenizer truncation: {e}"))?;
        tokenizer.with_padding(None);
        let me = Self { model, tokenizer, device };
        // Smoke test so a corrupt cache is detected at startup rather than on the first note.
        let v = me.embed("hello world").map_err(|e| e.to_string())?;
        if v.len() != EMBED_DIM {
            return Err(format!("model produced {} dims, expected {EMBED_DIM}", v.len()));
        }
        Ok(me)
    }

    fn embed_inner(&self, text: &str) -> Result<Vec<f32>, Box<dyn std::error::Error + Send + Sync>> {
        let enc = self.tokenizer.encode(text, true)?;
        let ids = Tensor::new(enc.get_ids(), &self.device)?.unsqueeze(0)?;
        let type_ids = ids.zeros_like()?;
        let mask = Tensor::new(enc.get_attention_mask(), &self.device)?.unsqueeze(0)?;
        let hidden = self.model.forward(&ids, &type_ids, Some(&mask))?; // (1, tokens, 384)
        // Mean pooling. A single unpadded sequence, so every token is attended: a plain mean is exact.
        let mut v = hidden.mean(1)?.squeeze(0)?.to_vec1::<f32>()?;
        l2_normalize(&mut v);
        Ok(v)
    }
}

impl Embedder for MiniLmEmbedder {
    fn name(&self) -> &str {
        MINILM_NAME
    }

    fn embed(&self, text: &str) -> Result<Vec<f32>, EmbedError> {
        self.embed_inner(text).map_err(|e| EmbedError::Failed(e.to_string()))
    }
}

/// Download whichever model files are missing. Returns whether anything was downloaded.
fn fetch_missing(dir: &Path) -> Result<bool, String> {
    let mut any = false;
    for f in FILES {
        let path = dir.join(f);
        if !path.metadata().map(|m| m.len() > 0).unwrap_or(false) {
            tracing::info!("downloading {REPO}/{f} into {}", dir.display());
            download(&format!("https://huggingface.co/{REPO}/resolve/{REVISION}/{f}"), &path)
                .map_err(|e| format!("download of {f} failed: {e}"))?;
            any = true;
        }
    }
    Ok(any)
}

fn read(p: &Path) -> Result<Vec<u8>, String> {
    fs::read(p).map_err(|e| format!("cannot read {}: {e}", p.display()))
}

/// Download `url` to `dest` atomically (via a `.part` file).
fn download(url: &str, dest: &Path) -> Result<(), String> {
    let agent: ureq::Agent =
        ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(900))).build().into();
    let resp = agent.get(url).call().map_err(|e| e.to_string())?;
    let mut part: PathBuf = dest.to_path_buf();
    part.as_mut_os_string().push(".part");
    let mut out = fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut reader = resp.into_body().into_reader();
    let n = io::copy(&mut reader, &mut out).map_err(|e| e.to_string())?;
    if n == 0 {
        let _ = fs::remove_file(&part);
        return Err("empty response".into());
    }
    drop(out);
    fs::rename(&part, dest).map_err(|e| e.to_string())
}
