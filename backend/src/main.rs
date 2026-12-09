use std::sync::Arc;

use flowerpot_backend::config::Config;
use flowerpot_backend::embed::load_embedder;
use flowerpot_backend::{AppState, Db, serve};
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")))
        .init();
    if let Err(e) = run().await {
        tracing::error!("fatal: {e}");
        std::process::exit(1);
    }
}

async fn run() -> Result<(), String> {
    let cfg = Config::from_env()?;

    // Loading (and, on first run, downloading) the model is blocking work.
    let (choice, model_dir) = (cfg.embedder, cfg.model_dir.clone());
    tracing::info!("loading embedder ({choice:?}), model dir {}", model_dir.display());
    let embedder =
        tokio::task::spawn_blocking(move || load_embedder(choice, &model_dir)).await.map_err(|e| e.to_string())??;
    tracing::info!("embedder ready: {}", embedder.name());

    let db_path = cfg.db_path.clone();
    let db = tokio::task::spawn_blocking(move || Db::open(&db_path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("cannot open database {}: {e}", cfg.db_path.display()))?;

    let static_dir = cfg.static_dir.join("index.html").is_file().then(|| cfg.static_dir.clone());
    match &static_dir {
        Some(d) => tracing::info!("serving frontend from {}", d.display()),
        None => tracing::info!("no built frontend at {} (API only)", cfg.static_dir.display()),
    }

    let state = AppState::with_origins(db, Arc::clone(&embedder), static_dir, cfg.allowed_origins.clone());
    let listener = TcpListener::bind(cfg.addr).await.map_err(|e| format!("cannot bind {}: {e}", cfg.addr))?;
    tracing::info!("listening on http://{}", listener.local_addr().map_err(|e| e.to_string())?);
    serve(listener, state, shutdown_signal()).await.map_err(|e| e.to_string())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let term = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut s) => {
                s.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! { _ = ctrl_c => {}, _ = term => {} }
    tracing::info!("shutting down");
}
