//! Flowerpot backend: axum HTTP + WebSocket server, SQLite persistence, sentence-embedding -> plant genome.

pub mod config;
pub mod db;
pub mod embed;
pub mod error;
pub mod export;
pub mod genome;
pub mod http;
pub mod hub;
pub mod identity;
pub mod limits;
pub mod protocol;
pub mod state;
pub mod ws;

pub use db::Db;
pub use http::{router, serve};
pub use state::AppState;
