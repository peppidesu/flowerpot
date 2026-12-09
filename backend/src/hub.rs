//! In-memory presence and per-room broadcast.
//!
//! Lock discipline (all `std::sync::Mutex`, never held across `.await`):
//! `Hub::rooms` -> `Room::presence`.
//!
//! The hub holds rooms *weakly*: a room lives exactly as long as something holds an `Arc` to it (a connection
//! or an in-flight `add_plant`/`water` task). Anyone joining while it is alive gets the same object, so there is
//! only ever one `write_lock` and one broadcast channel per slug. (Dropping empty rooms eagerly let a late write
//! land on a torn-down room's channel, where a peer who had just rejoined never saw it.) `Room::write_lock` is a tokio mutex used to make "persist a plant and
//! broadcast it" atomic with respect to "snapshot the plants and subscribe" (see `ws.rs`), so a joining client
//! neither misses nor double-receives a plant.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};

use axum::extract::ws::Utf8Bytes;
use tokio::sync::broadcast;

use crate::protocol::{MAX_PEERS_PER_ROOM, Peer, PeerPos, RoomMeta, ServerMsg};

/// Server-assigned peer colours (doodle-friendly, readable on warm paper).
pub const PEER_COLORS: [&str; 12] = [
    "#e63946", "#f4a261", "#2a9d8f", "#457b9d", "#9b5de5", "#f15bb5", "#00a896", "#fb8500", "#3a86ff", "#8ac926",
    "#ff595e", "#6a4c93",
];

const CHANNEL_CAPACITY: usize = 1024;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A pre-serialised broadcast frame; receivers skip frames whose `except` is their own peer id.
#[derive(Debug)]
pub struct Event {
    pub except: Option<String>,
    /// If set, only this peer receives the frame (e.g. a budget refund for one person).
    pub only: Option<String>,
    pub json: Utf8Bytes,
}

struct Member {
    peer: Peer,
    uid: String,
    x: f64,
    y: f64,
}

/// Live room state. `locked` / `owner_uid` mirror the database (written under `write_lock`); `done` and
/// `focus` live only here. `done` is keyed by uid, so it survives a reload while the room is alive.
struct Presence {
    members: HashMap<String, Member>,
    done: HashSet<String>,
    focus: Option<String>,
    locked: bool,
    owner_uid: Option<String>,
}

impl Presence {
    fn meta(&self) -> RoomMeta {
        let mut owners: Vec<String> = Vec::new();
        let mut done: Vec<String> = Vec::new();
        for m in self.members.values() {
            if self.owner_uid.as_deref() == Some(m.uid.as_str()) {
                owners.push(m.peer.id.clone());
            }
            if self.done.contains(&m.uid) {
                done.push(m.peer.id.clone());
            }
        }
        owners.sort();
        done.sort();
        RoomMeta { locked: self.locked, focus: self.focus.clone(), owners, done }
    }
}

pub struct Room {
    pub slug: String,
    pub write_lock: tokio::sync::Mutex<()>,
    presence: Mutex<Presence>,
    tx: broadcast::Sender<Arc<Event>>,
}

pub enum JoinError {
    Full,
}

pub struct Joined {
    pub you: Peer,
    /// Everyone else currently in the room.
    pub peers: Vec<PeerPos>,
    pub rx: broadcast::Receiver<Arc<Event>>,
}

impl Room {
    fn new(slug: &str) -> Self {
        let (tx, _) = broadcast::channel(CHANNEL_CAPACITY);
        Self {
            slug: slug.to_owned(),
            write_lock: tokio::sync::Mutex::new(()),
            presence: Mutex::new(Presence {
                members: HashMap::new(),
                done: HashSet::new(),
                focus: None,
                locked: false,
                owner_uid: None,
            }),
            tx,
        }
    }

    /// Send `msg` to every subscriber except peer `except`.
    pub fn broadcast(&self, except: Option<&str>, msg: &ServerMsg) {
        let ev = Arc::new(Event { except: except.map(str::to_owned), only: None, json: msg.to_json().into() });
        // Err only means nobody is subscribed, which is fine.
        let _ = self.tx.send(ev);
    }

    /// Send `msg` to one connected peer only.
    pub fn send_to(&self, peer_id: &str, msg: &ServerMsg) {
        let ev = Arc::new(Event { except: None, only: Some(peer_id.to_owned()), json: msg.to_json().into() });
        let _ = self.tx.send(ev);
    }

    /// Peer ids currently connected under a uid (a person may have several tabs open).
    pub fn peers_of_uid(&self, uid: &str) -> Vec<String> {
        lock(&self.presence).members.values().filter(|m| m.uid == uid).map(|m| m.peer.id.clone()).collect()
    }

    /// Stop spotlighting `plant_id` (it was removed). Returns whether anything changed.
    pub fn clear_focus_if(&self, plant_id: &str) -> bool {
        let mut p = lock(&self.presence);
        if p.focus.as_deref() == Some(plant_id) {
            p.focus = None;
            true
        } else {
            false
        }
    }

    /// Add a peer. Subscription, snapshot and the `peer_join` broadcast all happen under the presence lock so
    /// that every other peer is seen exactly once (either in `peers` or via a later `peer_join`).
    pub fn join(&self, name: &str, uid: &str) -> Result<Joined, JoinError> {
        let mut p = lock(&self.presence);
        if p.members.len() >= MAX_PEERS_PER_ROOM {
            return Err(JoinError::Full);
        }
        let rx = self.tx.subscribe();
        let color = pick_color(p.members.values().map(|m| m.peer.color.as_str()));
        let you = Peer { id: uuid::Uuid::new_v4().to_string(), name: name.to_owned(), color };
        let peers = p.members.values().map(|m| PeerPos { peer: m.peer.clone(), x: m.x, y: m.y }).collect();
        p.members.insert(you.id.clone(), Member { peer: you.clone(), uid: uid.to_owned(), x: 0.5, y: 0.5 });
        self.broadcast(Some(&you.id), &ServerMsg::PeerJoin { peer: you.clone() });
        Ok(Joined { you, peers, rx })
    }

    pub fn set_pos(&self, id: &str, x: f64, y: f64) {
        if let Some(m) = lock(&self.presence).members.get_mut(id) {
            m.x = x;
            m.y = y;
        }
    }

    /// Adopt the persisted owner / lock state (called under `write_lock` when someone joins).
    pub fn sync(&self, owner_uid: &str, locked: bool) {
        let mut p = lock(&self.presence);
        p.owner_uid = Some(owner_uid.to_owned());
        p.locked = locked;
    }

    pub fn meta(&self) -> RoomMeta {
        lock(&self.presence).meta()
    }

    /// Broadcast the current room state to everyone.
    pub fn broadcast_meta(&self) {
        let meta = lock(&self.presence).meta();
        self.broadcast(None, &ServerMsg::Room { room: meta });
    }

    pub fn is_owner(&self, uid: &str) -> bool {
        lock(&self.presence).owner_uid.as_deref() == Some(uid)
    }

    pub fn is_locked(&self) -> bool {
        lock(&self.presence).locked
    }

    /// The uid behind a connected peer id.
    pub fn uid_of(&self, peer_id: &str) -> Option<String> {
        lock(&self.presence).members.get(peer_id).map(|m| m.uid.clone())
    }

    pub fn set_done(&self, uid: &str, done: bool) {
        let mut p = lock(&self.presence);
        if done {
            p.done.insert(uid.to_owned());
        } else {
            p.done.remove(uid);
        }
    }

    /// Unlocking also ends any spotlight.
    pub fn set_locked(&self, locked: bool) {
        let mut p = lock(&self.presence);
        p.locked = locked;
        if !locked {
            p.focus = None;
        }
    }

    pub fn set_focus(&self, id: Option<String>) {
        lock(&self.presence).focus = id;
    }

    pub fn set_owner(&self, uid: &str) {
        lock(&self.presence).owner_uid = Some(uid.to_owned());
    }

    pub fn peer_count(&self) -> usize {
        lock(&self.presence).members.len()
    }
}

/// Least-used palette colour (first unused one while the room has fewer peers than colours).
fn pick_color<'a>(used: impl Iterator<Item = &'a str>) -> String {
    let mut counts = [0usize; PEER_COLORS.len()];
    for c in used {
        if let Some(i) = PEER_COLORS.iter().position(|p| *p == c) {
            counts[i] += 1;
        }
    }
    let (idx, _) = counts.iter().enumerate().min_by_key(|(_, n)| **n).unwrap_or((0, &0));
    PEER_COLORS[idx].to_owned()
}

#[derive(Default)]
pub struct Hub {
    rooms: Mutex<HashMap<String, Weak<Room>>>,
}

impl Hub {
    /// Get the live room for `slug`, or create it.
    pub fn room(&self, slug: &str) -> Arc<Room> {
        let mut rooms = lock(&self.rooms);
        if let Some(room) = rooms.get(slug).and_then(Weak::upgrade) {
            return room;
        }
        // Creating a room is rare: a good moment to forget rooms nobody holds any more.
        rooms.retain(|_, w| w.strong_count() > 0);
        let room = Arc::new(Room::new(slug));
        rooms.insert(slug.to_owned(), Arc::downgrade(&room));
        room
    }

    /// Remove a peer and broadcast `peer_leave`. Idempotent. The room itself goes away when the last `Arc`
    /// (connection or in-flight task) is dropped.
    pub fn leave(&self, room: &Arc<Room>, peer_id: &str) {
        let mut p = lock(&room.presence);
        if p.members.remove(peer_id).is_some() {
            room.broadcast(None, &ServerMsg::PeerLeave { id: peer_id.to_owned() });
            let meta = p.meta();
            room.broadcast(None, &ServerMsg::Room { room: meta });
        }
    }

    pub fn live_rooms(&self) -> usize {
        lock(&self.rooms).values().filter(|w| w.strong_count() > 0).count()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn join_leave_presence() {
        let hub = Hub::default();
        let room = hub.room("r");
        let a = room.join("A", "uid-A-000000000000").ok().unwrap();
        assert!(a.peers.is_empty());
        let mut a_rx = a.rx;
        let b = room.join("B", "uid-B-000000000000").ok().unwrap();
        assert_eq!(b.peers.len(), 1);
        assert_eq!(b.peers[0].peer.id, a.you.id);
        assert_ne!(a.you.color, b.you.color);
        // A sees B's join (its own join event is tagged `except = A` and skipped by the connection loop)
        let _own = a_rx.try_recv().unwrap();
        let ev = a_rx.try_recv().unwrap();
        assert!(ev.json.as_str().contains("peer_join"));
        assert_eq!(ev.except.as_deref(), Some(b.you.id.as_str()));
        room.set_pos(&a.you.id, 0.1, 0.2);
        let c = room.join("C", "uid-C-000000000000").ok().unwrap();
        let pa = c.peers.iter().find(|p| p.peer.id == a.you.id).unwrap();
        assert_eq!((pa.x, pa.y), (0.1, 0.2));

        hub.leave(&room, &b.you.id);
        hub.leave(&room, &b.you.id); // idempotent: no second peer_leave
        let leaves =
            std::iter::from_fn(|| a_rx.try_recv().ok()).filter(|e| e.json.as_str().contains("peer_leave")).count();
        assert_eq!(leaves, 1);
        assert_eq!(hub.live_rooms(), 1);
        hub.leave(&room, &a.you.id);
        hub.leave(&room, &c.you.id);
        // Empty, but still held (here by `room`; in the server by an in-flight write): a rejoin must get the
        // very same room, so the late write's broadcast reaches the new peer.
        let again = hub.room("r");
        assert!(Arc::ptr_eq(&again, &room));
        let mut d_rx = again.join("D", "uid-D-000000000000").ok().unwrap().rx;
        room.broadcast(None, &ServerMsg::PeerLeave { id: "late-write".into() });
        assert!(std::iter::from_fn(|| d_rx.try_recv().ok()).any(|e| e.json.as_str().contains("late-write")));
        drop((again, room, d_rx));
        assert_eq!(hub.live_rooms(), 0);
        assert_eq!(hub.room("r").peer_count(), 0);
    }

    #[test]
    fn meta_tracks_owner_done_and_focus_by_uid() {
        let hub = Hub::default();
        let room = hub.room("m");
        let a = room.join("A", "uid-a-000000000000000").ok().unwrap();
        let b = room.join("B", "uid-b-000000000000000").ok().unwrap();
        room.sync("uid-a-000000000000000", false);
        room.set_done("uid-b-000000000000000", true);
        let m = room.meta();
        assert_eq!(m.owners, vec![a.you.id.clone()]);
        assert_eq!(m.done, vec![b.you.id.clone()]);
        assert!(room.is_owner("uid-a-000000000000000") && !room.is_owner("uid-b-000000000000000"));
        assert_eq!(room.uid_of(&b.you.id).as_deref(), Some("uid-b-000000000000000"));
        // B reloads: new peer id, same uid -> still done
        hub.leave(&room, &b.you.id);
        let b2 = room.join("B", "uid-b-000000000000000").ok().unwrap();
        assert_eq!(room.meta().done, vec![b2.you.id.clone()]);
        // focus ends when unlocking
        room.set_locked(true);
        room.set_focus(Some("plant".into()));
        assert_eq!(room.meta().focus.as_deref(), Some("plant"));
        room.set_locked(false);
        assert_eq!(room.meta().focus, None);
        room.set_owner("uid-b-000000000000000");
        assert_eq!(room.meta().owners, vec![b2.you.id.clone()]);
    }

    #[test]
    fn room_capacity() {
        let hub = Hub::default();
        let room = hub.room("full");
        let mut keep = Vec::new();
        for i in 0..MAX_PEERS_PER_ROOM {
            keep.push(room.join(&format!("p{i}"), &format!("uid-p{i}-0000000000000")).ok().unwrap());
        }
        assert!(matches!(room.join("x", "uid-x-000000000000"), Err(JoinError::Full)));
        let id = keep[0].you.id.clone();
        hub.leave(&room, &id);
        assert!(room.join("x", "uid-x-000000000000").is_ok());
    }

    #[test]
    fn colors_cycle_without_repeats_until_exhausted() {
        let used: Vec<&str> = PEER_COLORS.to_vec();
        let c = pick_color(used.iter().copied());
        assert!(PEER_COLORS.contains(&c.as_str()));
        assert_eq!(pick_color(std::iter::empty()), PEER_COLORS[0]);
    }
}
