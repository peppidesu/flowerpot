//! HTTP routes, static serving and server bootstrap.

use std::future::Future;

use axum::extract::{Path, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get};
use axum::{Json, Router};
use serde_json::json;
use tokio::net::TcpListener;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;

use crate::error::AppError;
use crate::export::render_markdown;
use crate::protocol::{RoomState, valid_room_slug};
use crate::state::AppState;
use crate::ws::ws_handler;

pub fn router(state: AppState) -> Router {
    let api = Router::new()
        .route("/api/health", get(health))
        .route("/api/rooms/{room}", get(get_room))
        .route("/api/rooms/{room}/export.md", get(export_md))
        .route("/ws/{room}", get(ws_handler))
        // Unknown API paths must 404 as JSON, never fall through to the SPA.
        .route("/api/{*rest}", any(not_found));

    let app = match &state.static_dir {
        Some(dir) => {
            let spa = ServeDir::new(dir).fallback(ServeFile::new(dir.join("index.html")));
            api.fallback_service(spa)
        }
        None => api.fallback(not_found),
    };
    app.layer(TraceLayer::new_for_http()).with_state(state)
}

/// Serve until `shutdown` resolves; then close WebSockets and drain.
pub async fn serve(
    listener: TcpListener,
    state: AppState,
    shutdown: impl Future<Output = ()> + Send + 'static,
) -> std::io::Result<()> {
    let app = router(state.clone());
    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            shutdown.await;
            state.begin_shutdown();
        })
        .await
}

async fn not_found() -> AppError {
    AppError::not_found("not found")
}

async fn health(State(state): State<AppState>) -> Json<serde_json::Value> {
    Json(json!({ "ok": true, "embedder": state.embedder.name() }))
}

fn check_slug(room: &str) -> Result<(), AppError> {
    if valid_room_slug(room) {
        Ok(())
    } else {
        Err(AppError::bad_request("invalid room: use 1-32 characters of a-z, 0-9 and '-'"))
    }
}

async fn get_room(State(state): State<AppState>, Path(room): Path<String>) -> Result<Json<RoomState>, AppError> {
    check_slug(&room)?;
    let plants = state.db.plants(&room).await?;
    Ok(Json(RoomState { room, plants }))
}

async fn export_md(State(state): State<AppState>, Path(room): Path<String>) -> Result<Response, AppError> {
    check_slug(&room)?;
    let plants = state.db.plants(&room).await?;
    let body = render_markdown(&room, &plants);
    Ok((StatusCode::OK, [(header::CONTENT_TYPE, HeaderValue::from_static("text/markdown; charset=utf-8"))], body)
        .into_response())
}
