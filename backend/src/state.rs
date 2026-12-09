use std::ops::Deref;
use std::path::PathBuf;
use std::sync::Arc;

use tokio::sync::{Semaphore, watch};

use crate::db::Db;
use crate::embed::{EMBED_DIM, Embedder};
use crate::genome::Projections;
use crate::hub::Hub;

/// Max concurrent embedding jobs (each is CPU-bound on the blocking pool).
const MAX_CONCURRENT_EMBEDS: usize = 4;

pub struct Inner {
    pub db: Db,
    pub embedder: Arc<dyn Embedder>,
    pub projections: Arc<Projections>,
    pub hub: Hub,
    /// `Some(dir)` when a built frontend exists and should be served.
    pub static_dir: Option<PathBuf>,
    /// Extra browser origins allowed to open the WebSocket besides same-origin (see `ws::origin_allowed`).
    pub allowed_origins: Vec<String>,
    embed_slots: Semaphore,
    shutdown: watch::Sender<bool>,
}

/// Shared application state (cheap to clone).
#[derive(Clone)]
pub struct AppState(Arc<Inner>);

impl Deref for AppState {
    type Target = Inner;
    fn deref(&self) -> &Inner {
        &self.0
    }
}

#[derive(Debug, thiserror::Error)]
pub enum GenomeError {
    #[error("{0}")]
    Embed(#[from] crate::embed::EmbedError),
    #[error("embedding task failed: {0}")]
    Task(String),
}

impl AppState {
    pub fn new(db: Db, embedder: Arc<dyn Embedder>, static_dir: Option<PathBuf>) -> Self {
        Self::with_origins(db, embedder, static_dir, Vec::new())
    }

    pub fn with_origins(
        db: Db,
        embedder: Arc<dyn Embedder>,
        static_dir: Option<PathBuf>,
        allowed_origins: Vec<String>,
    ) -> Self {
        let (shutdown, _) = watch::channel(false);
        Self(Arc::new(Inner {
            db,
            embedder,
            projections: Arc::new(Projections::new(EMBED_DIM)),
            hub: Hub::default(),
            static_dir,
            allowed_origins,
            embed_slots: Semaphore::new(MAX_CONCURRENT_EMBEDS),
            shutdown,
        }))
    }

    /// Embed `text` off the async executor and derive its genome. Returns `(genome, embedding)`.
    pub async fn embed_text(&self, text: String) -> Result<(Vec<f32>, Vec<f32>), GenomeError> {
        let _permit = self.embed_slots.acquire().await.map_err(|e| GenomeError::Task(e.to_string()))?;
        let embedder = Arc::clone(&self.embedder);
        let projections = Arc::clone(&self.projections);
        tokio::task::spawn_blocking(move || {
            let e = embedder.embed(&text)?;
            Ok((projections.genome(&e), e))
        })
        .await
        .map_err(|e| GenomeError::Task(e.to_string()))?
    }

    pub fn shutdown_signal(&self) -> watch::Receiver<bool> {
        self.shutdown.subscribe()
    }

    pub fn begin_shutdown(&self) {
        self.shutdown.send_replace(true);
    }
}
