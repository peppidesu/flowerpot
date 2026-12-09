//! WebSocket endpoint: `GET /ws/{room}?name=...`.
//!
//! One task per connection runs a `select!` loop over: incoming frames, the room's broadcast channel, the
//! cursor-throttle timer, the idle deadline and server shutdown. Outgoing frames go through a bounded
//! channel to a dedicated writer task (which also sends keep-alive pings), so a slow socket can never stall
//! the room. Slow work (embedding, SQLite) runs in spawned tasks and reports back through the same channel.

use std::sync::Arc;
use std::time::Duration;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use axum::http::header::{HOST, ORIGIN};
use axum::response::Response;
use futures_util::stream::SplitSink;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use tokio::sync::mpsc;
use tokio::time::{Instant as TokioInstant, sleep_until, timeout};

use crate::db::{DbError, JoinInfo, NewPlant};
use crate::error::AppError;
use crate::hub::{JoinError, Joined, Room};
use crate::identity::{author_tag, new_uid, valid_uid};
use crate::limits::{CursorThrottle, RateLimiter};
use crate::protocol::{
    Author, ClientMsg, Kind, MAX_PLANTS_PER_ROOM, Peer, ServerMsg, You, clamp_unit, sanitize_name, sanitize_text,
    valid_reaction, valid_room_slug,
};
use crate::state::AppState;

/// Largest accepted client frame. A max-length note is ~1.2 KB of JSON; this leaves generous headroom.
const MAX_FRAME_BYTES: usize = 8 * 1024;
const OUT_QUEUE: usize = 256;
const PING_EVERY: Duration = Duration::from_secs(25);
const IDLE_TIMEOUT: Duration = Duration::from_secs(75);
const WRITE_TIMEOUT: Duration = Duration::from_secs(10);
/// ~30 cursor relays per second per peer.
const CURSOR_INTERVAL: Duration = Duration::from_millis(33);
const RATE_WINDOW: Duration = Duration::from_secs(10);

#[derive(Deserialize)]
pub struct WsParams {
    name: Option<String>,
    /// Persistent per-browser id (see `identity`). Optional: without it the connection gets a one-off identity.
    uid: Option<String>,
}

pub async fn ws_handler(
    State(state): State<AppState>,
    Path(room): Path<String>,
    Query(params): Query<WsParams>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<Response, AppError> {
    if !origin_allowed(&headers, &state.allowed_origins) {
        return Err(AppError::forbidden("cross-origin WebSocket connections are not allowed"));
    }
    if !valid_room_slug(&room) {
        return Err(AppError::bad_request("invalid room: use 1-32 characters of a-z, 0-9 and '-'"));
    }
    let name = params
        .name
        .as_deref()
        .and_then(sanitize_name)
        .ok_or_else(|| AppError::bad_request("name is required (1-24 characters)"))?;
    let uid = match params.uid {
        Some(uid) if valid_uid(&uid) => uid,
        Some(_) => return Err(AppError::bad_request("invalid uid: use 16-64 characters of A-Z, a-z, 0-9 and '-'")),
        None => new_uid(),
    };
    Ok(ws
        .max_message_size(MAX_FRAME_BYTES)
        .max_frame_size(MAX_FRAME_BYTES)
        .on_upgrade(move |socket| run_connection(state, room, name, uid, socket)))
}

/// Browsers attach `Origin` to WebSocket handshakes but, unlike `fetch`, do not apply CORS to them. Without
/// this check any web page a teammate happens to visit could open a socket to an (internal) Flowerpot server
/// through their browser and read or spam a retro. Requests without `Origin` (CLIs, tests) are not made by a
/// web page and are allowed; browser pages must be same-origin (`Origin` authority == `Host`) or be listed in
/// `FLOWERPOT_ALLOWED_ORIGINS`.
pub fn origin_allowed(headers: &HeaderMap, extra: &[String]) -> bool {
    let Some(origin) = headers.get(ORIGIN) else {
        return true;
    };
    let Ok(origin) = origin.to_str() else {
        return false;
    };
    let origin = origin.trim_end_matches('/');
    if extra.iter().any(|o| o.eq_ignore_ascii_case(origin)) {
        return true;
    }
    let host = headers.get(HOST).and_then(|h| h.to_str().ok());
    match (origin.split_once("://"), host) {
        (Some((_, authority)), Some(host)) => authority.eq_ignore_ascii_case(host),
        _ => false,
    }
}

/// Removes the peer from the room (broadcasting `peer_leave`) however the connection task ends.
struct PeerGuard {
    state: AppState,
    room: Arc<Room>,
    id: String,
}

impl Drop for PeerGuard {
    fn drop(&mut self) {
        self.state.hub.leave(&self.room, &self.id);
    }
}

fn frame(msg: &ServerMsg) -> Message {
    Message::Text(msg.to_json().into())
}

struct Session {
    guard: PeerGuard,
    joined: Joined,
    info: JoinInfo,
}

/// Join the room and take a consistent plants snapshot (see `hub.rs` for why `write_lock` is held).
async fn join_room(state: &AppState, slug: &str, name: &str, uid: &str) -> Result<Session, &'static str> {
    let room = state.hub.room(slug);
    let write = room.write_lock.lock().await;
    let joined = match room.join(name, uid) {
        Err(JoinError::Full) => return Err("this room is full"),
        Ok(joined) => joined,
    };
    let guard = PeerGuard { state: state.clone(), room: Arc::clone(&room), id: joined.you.id.clone() };
    let info = state.db.join(slug, uid).await.map_err(|e| {
        tracing::error!("loading room {slug}: {e}");
        "could not load room"
    })?;
    room.sync(&info.owner_uid, info.locked);
    // owners / done lists now include the newcomer (who also gets the state in its welcome)
    room.broadcast_meta();
    drop(write);
    Ok(Session { guard, joined, info })
}

async fn run_connection(state: AppState, slug: String, name: String, uid: String, mut socket: WebSocket) {
    let Session { guard, joined, info } = match join_room(&state, &slug, &name, &uid).await {
        Ok(s) => s,
        Err(msg) => {
            let _ = socket.send(frame(&ServerMsg::error(msg))).await;
            let _ = socket.close().await;
            return;
        }
    };
    let Joined { you, peers, mut rx } = joined;
    let room = Arc::clone(&guard.room);
    tracing::info!(room = %slug, peer = %you.id, name = %you.name, "peer joined");

    let welcome = ServerMsg::Welcome {
        you: You { peer: you.clone(), tag: author_tag(&slug, Some(&uid)) },
        peers,
        plants: info.plants,
        room: room.meta(),
        water_used: info.water_used,
    };
    if socket.send(frame(&welcome)).await.is_err() {
        return;
    }

    let (sink, mut stream) = socket.split();
    let (out, out_rx) = mpsc::channel::<Message>(OUT_QUEUE);
    let writer = tokio::spawn(writer_task(sink, out_rx));

    let mut shutdown = state.shutdown_signal();
    let mut limits = Limits::new();
    let mut cursor = CursorThrottle::new(CURSOR_INTERVAL);
    let mut last_seen = tokio::time::Instant::now();

    loop {
        let flush_at = cursor.deadline().map(TokioInstant::from_std);
        let idle_at = last_seen + IDLE_TIMEOUT;
        tokio::select! {
            _ = async { let _ = shutdown.wait_for(|stop| *stop).await; } => break,
            ev = rx.recv() => match ev {
                Ok(ev) => {
                    if ev.except.as_deref() == Some(you.id.as_str())
                        || ev.only.as_deref().is_some_and(|only| only != you.id)
                    {
                        continue;
                    }
                    if out.send(Message::Text(ev.json.clone())).await.is_err() {
                        break;
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(n)) => {
                    // Missing plants/leaves would desync the client: drop it so it reconnects and gets a fresh welcome.
                    tracing::warn!(peer = %you.id, skipped = n, "client too slow; disconnecting");
                    break;
                }
                Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
            },
            _ = async { sleep_until(flush_at.unwrap_or(idle_at)).await }, if flush_at.is_some() => {
                if let Some((x, y)) = cursor.take_due(std::time::Instant::now()) {
                    room.broadcast(Some(&you.id), &ServerMsg::Cursor { id: you.id.clone(), x, y });
                }
            }
            _ = sleep_until(idle_at) => {
                tracing::info!(peer = %you.id, "idle timeout");
                break;
            }
            incoming = stream.next() => {
                last_seen = tokio::time::Instant::now();
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        handle_text(&state, &room, &you, &uid, &out, &mut limits, &mut cursor, text.as_str()).await;
                    }
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                    Some(Ok(_)) => {} // ping/pong (answered by the stack) and binary (ignored)
                }
            }
        }
    }

    // Tell everyone first, then wind down the socket.
    drop(guard);
    tracing::info!(room = %slug, peer = %you.id, "peer left");
    drop(out);
    if timeout(Duration::from_secs(2), writer).await.is_err() {
        tracing::debug!(peer = %you.id, "writer did not finish in time");
    }
}

async fn writer_task(mut sink: SplitSink<WebSocket, Message>, mut rx: mpsc::Receiver<Message>) {
    let mut ping = tokio::time::interval(PING_EVERY);
    ping.tick().await; // the first tick is immediate
    loop {
        let msg = tokio::select! {
            m = rx.recv() => match m {
                Some(m) => m,
                None => break,
            },
            _ = ping.tick() => Message::Ping(Default::default()),
        };
        match timeout(WRITE_TIMEOUT, sink.send(msg)).await {
            Ok(Ok(())) => {}
            _ => break,
        }
    }
    let _ = timeout(WRITE_TIMEOUT, sink.close()).await;
}

struct Limits {
    add_plant: RateLimiter,
    water: RateLimiter,
    typing: RateLimiter,
    reaction: RateLimiter,
    /// done / lock / focus / transfer
    control: RateLimiter,
    /// edit / remove a note
    edit: RateLimiter,
}

impl Limits {
    fn new() -> Self {
        Self {
            add_plant: RateLimiter::new(3, RATE_WINDOW),
            water: RateLimiter::new(20, RATE_WINDOW),
            typing: RateLimiter::new(30, RATE_WINDOW),
            reaction: RateLimiter::new(30, RATE_WINDOW),
            control: RateLimiter::new(30, RATE_WINDOW),
            edit: RateLimiter::new(10, RATE_WINDOW),
        }
    }
}

async fn send_error(out: &mpsc::Sender<Message>, msg: impl Into<String>) {
    let _ = out.send(frame(&ServerMsg::error(msg))).await;
}

#[allow(clippy::too_many_arguments)]
async fn handle_text(
    state: &AppState,
    room: &Arc<Room>,
    me: &Peer,
    uid: &str,
    out: &mpsc::Sender<Message>,
    limits: &mut Limits,
    cursor: &mut CursorThrottle,
    text: &str,
) {
    // Malformed / unknown messages are ignored on purpose.
    let Ok(msg) = serde_json::from_str::<ClientMsg>(text) else { return };
    let now = std::time::Instant::now();
    match msg {
        ClientMsg::Cursor { x, y } => {
            let (Some(x), Some(y)) = (clamp_unit(x), clamp_unit(y)) else { return };
            room.set_pos(&me.id, x, y);
            if let Some((x, y)) = cursor.offer(now, x, y) {
                room.broadcast(Some(&me.id), &ServerMsg::Cursor { id: me.id.clone(), x, y });
            }
        }
        ClientMsg::Typing { kind } => {
            if limits.typing.check(now) {
                room.broadcast(Some(&me.id), &ServerMsg::Typing { id: me.id.clone(), kind });
            }
        }
        ClientMsg::Reaction { icon, x, y } => {
            let (Some(x), Some(y)) = (clamp_unit(x), clamp_unit(y)) else { return };
            if valid_reaction(&icon) && limits.reaction.check(now) {
                room.broadcast(None, &ServerMsg::Reaction { id: me.id.clone(), icon, x, y });
            }
        }
        ClientMsg::Water { id } => {
            if id.len() > 64 {
                return;
            }
            if !limits.water.check(now) {
                send_error(out, "slow down: too many waterings").await;
                return;
            }
            if !room.is_locked() {
                return send_error(out, "watering opens once the owner locks the board").await;
            }
            tokio::spawn(water_task(state.clone(), Arc::clone(room), me.id.clone(), uid.to_owned(), out.clone(), id));
        }
        ClientMsg::Done { done } => {
            if limits.control.check(now) {
                room.set_done(uid, done);
                room.broadcast_meta();
            }
        }
        ClientMsg::Lock { locked } => {
            if !room.is_owner(uid) {
                return send_error(out, "only the room owner can lock the board").await;
            }
            if limits.control.check(now) {
                tokio::spawn(lock_task(state.clone(), Arc::clone(room), out.clone(), locked));
            }
        }
        ClientMsg::Focus { id } => {
            if !room.is_owner(uid) {
                return send_error(out, "only the room owner can spotlight notes").await;
            }
            if id.as_ref().is_some_and(|id| id.len() > 64) || !limits.control.check(now) {
                return;
            }
            room.set_focus(id);
            room.broadcast_meta();
        }
        ClientMsg::TransferOwner { to } => {
            if !room.is_owner(uid) {
                return send_error(out, "only the room owner can hand the room over").await;
            }
            let Some(target) = room.uid_of(&to) else {
                return send_error(out, "they are no longer in the room").await;
            };
            if limits.control.check(now) {
                tokio::spawn(transfer_task(state.clone(), Arc::clone(room), out.clone(), target));
            }
        }
        ClientMsg::EditPlant { id, kind, text } => {
            if id.len() > 64 {
                return;
            }
            let text = match sanitize_text(&text) {
                Ok(t) => t,
                Err(e) => return send_error(out, e).await,
            };
            if room.is_locked() {
                return send_error(out, "the board is locked: notes can't be edited").await;
            }
            if !limits.edit.check(now) {
                return send_error(out, "slow down: too many edits").await;
            }
            tokio::spawn(edit_task(state.clone(), Arc::clone(room), uid.to_owned(), out.clone(), id, kind, text));
        }
        ClientMsg::RemovePlant { id } => {
            if id.len() > 64 {
                return;
            }
            if !limits.edit.check(now) {
                return send_error(out, "slow down: too many changes").await;
            }
            let as_owner = room.is_owner(uid);
            tokio::spawn(remove_task(state.clone(), Arc::clone(room), uid.to_owned(), as_owner, out.clone(), id));
        }
        ClientMsg::AddPlant { kind, text } => {
            let text = match sanitize_text(&text) {
                Ok(t) => t,
                Err(e) => return send_error(out, e).await,
            };
            if room.is_locked() {
                return send_error(out, "the board is locked: no new notes").await;
            }
            if !limits.add_plant.check(now) {
                return send_error(out, "slow down: you can plant 3 notes every 10 seconds").await;
            }
            let author = (me.clone(), uid.to_owned());
            tokio::spawn(add_plant_task(state.clone(), Arc::clone(room), author, out.clone(), kind, text));
        }
    }
}

async fn add_plant_task(
    state: AppState,
    room: Arc<Room>,
    (me, author_uid): (Peer, String),
    out: mpsc::Sender<Message>,
    kind: Kind,
    text: String,
) {
    let (genome, embedding) = match state.embed_text(text.clone()).await {
        Ok(v) => v,
        Err(e) => {
            tracing::error!("embedding failed: {e}");
            return send_error(&out, "could not process your note").await;
        }
    };
    let new = NewPlant { kind, text, author: Author { name: me.name, color: me.color }, genome, embedding, author_uid };
    // Persist + broadcast atomically w.r.t. joiners taking their plants snapshot.
    let _write = room.write_lock.lock().await;
    match state.db.insert_plant(&room.slug, new).await {
        Ok(plant) => room.broadcast(None, &ServerMsg::PlantAdded { plant }),
        Err(DbError::RoomFull) => {
            send_error(&out, format!("this pot is full ({MAX_PLANTS_PER_ROOM} plants)")).await;
        }
        // locked while the note was being embedded
        Err(DbError::Locked) => send_error(&out, "the board was locked before your note landed").await,
        Err(e) => {
            tracing::error!("saving plant: {e}");
            send_error(&out, "could not save your note").await;
        }
    }
}

/// Tell everyone whose waters were refunded (their can just got fuller) their new total.
async fn notify_budgets(state: &AppState, room: &Room, uids: Vec<String>) {
    for uid in uids {
        let used = state.db.water_used_of(&room.slug, &uid).await.unwrap_or(0);
        for peer in room.peers_of_uid(&uid) {
            room.send_to(&peer, &ServerMsg::Budget { used });
        }
    }
}

/// Map the database's refusal reasons to messages a person can act on.
fn change_error(e: &DbError) -> &'static str {
    match e {
        DbError::Locked => "the board is locked: only the room owner can remove notes now",
        DbError::NotAllowed => "you can only change your own notes",
        DbError::NoSuchPlant => "no such note",
        _ => "could not change that note",
    }
}

async fn edit_task(
    state: AppState,
    room: Arc<Room>,
    uid: String,
    out: mpsc::Sender<Message>,
    plant_id: String,
    kind: Kind,
    text: String,
) {
    let (genome, embedding) = match state.embed_text(text.clone()).await {
        Ok(v) => v,
        Err(e) => {
            tracing::error!("embedding failed: {e}");
            return send_error(&out, "could not process your note").await;
        }
    };
    let _write = room.write_lock.lock().await;
    match state.db.edit_plant(&room.slug, &plant_id, &uid, kind, text, genome, embedding).await {
        Ok((plant, refunded)) => {
            room.broadcast(None, &ServerMsg::PlantUpdated { plant });
            notify_budgets(&state, &room, refunded).await;
        }
        Err(DbError::Locked) => send_error(&out, "the board was locked before your edit landed").await,
        Err(e @ (DbError::NotAllowed | DbError::NoSuchPlant)) => send_error(&out, change_error(&e)).await,
        Err(e) => {
            tracing::error!("editing plant: {e}");
            send_error(&out, "could not save your edit").await;
        }
    }
}

async fn remove_task(
    state: AppState,
    room: Arc<Room>,
    uid: String,
    as_owner: bool,
    out: mpsc::Sender<Message>,
    plant_id: String,
) {
    let _write = room.write_lock.lock().await;
    match state.db.remove_plant(&room.slug, &plant_id, &uid, as_owner).await {
        Ok(refunded) => {
            room.broadcast(None, &ServerMsg::PlantRemoved { id: plant_id.clone() });
            if room.clear_focus_if(&plant_id) {
                room.broadcast_meta();
            }
            notify_budgets(&state, &room, refunded).await;
        }
        Err(e @ (DbError::Locked | DbError::NotAllowed | DbError::NoSuchPlant)) => {
            send_error(&out, change_error(&e)).await;
        }
        Err(e) => {
            tracing::error!("removing plant: {e}");
            send_error(&out, "could not remove that note").await;
        }
    }
}

async fn water_task(
    state: AppState,
    room: Arc<Room>,
    by: String,
    uid: String,
    out: mpsc::Sender<Message>,
    plant_id: String,
) {
    let _write = room.write_lock.lock().await;
    match state.db.water(&room.slug, &plant_id, &uid).await {
        Ok(w) => {
            room.broadcast(None, &ServerMsg::PlantWatered { id: plant_id, waters: w.waters, by });
            let _ = out.send(frame(&ServerMsg::Budget { used: w.used })).await;
        }
        Err(DbError::NoSuchPlant) => send_error(&out, "no such plant").await,
        Err(DbError::NotLocked) => send_error(&out, "watering opens once the owner locks the board").await,
        Err(DbError::OwnPlant) => send_error(&out, "you can't water your own note").await,
        Err(DbError::NoWaterLeft { budget }) => {
            send_error(&out, format!("your watering can is empty (you had {budget} waters)")).await;
        }
        Err(e) => {
            tracing::error!("watering: {e}");
            send_error(&out, "could not water that plant").await;
        }
    }
}

async fn lock_task(state: AppState, room: Arc<Room>, out: mpsc::Sender<Message>, locked: bool) {
    let _write = room.write_lock.lock().await;
    match state.db.set_locked(&room.slug, locked).await {
        Ok(()) => {
            room.set_locked(locked);
            room.broadcast_meta();
        }
        Err(e) => {
            tracing::error!("locking: {e}");
            send_error(&out, "could not change the lock").await;
        }
    }
}

async fn transfer_task(state: AppState, room: Arc<Room>, out: mpsc::Sender<Message>, to_uid: String) {
    let _write = room.write_lock.lock().await;
    match state.db.set_owner(&room.slug, &to_uid).await {
        Ok(()) => {
            room.set_owner(&to_uid);
            room.broadcast_meta();
        }
        Err(e) => {
            tracing::error!("transferring ownership: {e}");
            send_error(&out, "could not hand the room over").await;
        }
    }
}

#[cfg(test)]
mod origin_tests {
    use super::*;
    use axum::http::HeaderValue;

    fn h(origin: Option<&str>, host: &str) -> HeaderMap {
        let mut m = HeaderMap::new();
        m.insert(HOST, HeaderValue::from_str(host).unwrap());
        if let Some(o) = origin {
            m.insert(ORIGIN, HeaderValue::from_str(o).unwrap());
        }
        m
    }

    #[test]
    fn same_origin_and_non_browser_allowed() {
        assert!(origin_allowed(&h(None, "retro.example:3001"), &[]));
        assert!(origin_allowed(&h(Some("http://retro.example:3001"), "retro.example:3001"), &[]));
        assert!(origin_allowed(&h(Some("https://Retro.Example"), "retro.example"), &[]));
    }

    #[test]
    fn cross_origin_rejected_unless_listed() {
        assert!(!origin_allowed(&h(Some("https://evil.example"), "retro.example"), &[]));
        assert!(!origin_allowed(&h(Some("null"), "retro.example"), &[]));
        assert!(!origin_allowed(&h(Some("http://retro.example.evil.example"), "retro.example"), &[]));
        let extra = vec!["https://retro.corp".to_owned()];
        assert!(origin_allowed(&h(Some("https://retro.corp/"), "10.0.0.5:3001"), &extra));
    }
}
