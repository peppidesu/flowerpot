//! End-to-end: boots the real server on an ephemeral port (hash embedder + temp SQLite) and drives it
//! with real WebSocket / HTTP clients.

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use flowerpot_backend::embed::hash::{HASH_EMBEDDER_NAME, HashEmbedder};
use flowerpot_backend::{AppState, Db, serve};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use tokio::task::JoinHandle;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

struct TestServer {
    addr: SocketAddr,
    stop: Option<oneshot::Sender<()>>,
    handle: JoinHandle<std::io::Result<()>>,
}

impl TestServer {
    async fn start(db: &Path, static_dir: Option<PathBuf>) -> TestServer {
        let db = Db::open(db).expect("open db");
        let state = AppState::new(db, Arc::new(HashEmbedder::new()), static_dir);
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let (stop, rx) = oneshot::channel::<()>();
        let handle = tokio::spawn(serve(listener, state, async move {
            let _ = rx.await;
        }));
        TestServer { addr, stop: Some(stop), handle }
    }

    /// Graceful shutdown; must complete even with WebSocket clients still connected.
    async fn shutdown(mut self) {
        let _ = self.stop.take().unwrap().send(());
        tokio::time::timeout(Duration::from_secs(10), self.handle)
            .await
            .expect("server did not shut down in time")
            .unwrap()
            .unwrap();
    }

    async fn ws(&self, room: &str, name: &str) -> Ws {
        let (ws, _) = connect_async(format!("ws://{}/ws/{room}?name={name}", self.addr)).await.expect("ws connect");
        ws
    }

    /// Connect with a persistent per-browser uid.
    async fn ws_uid(&self, room: &str, name: &str, uid: &str) -> Ws {
        let url = format!("ws://{}/ws/{room}?name={name}&uid={uid}", self.addr);
        let (ws, _) = connect_async(url).await.expect("ws connect");
        ws
    }

    async fn get(&self, path: &str) -> (u16, String, String) {
        http_get(self.addr, path).await
    }
}

/// Minimal HTTP/1.0 GET (no chunked encoding to deal with).
async fn http_get(addr: SocketAddr, path: &str) -> (u16, String, String) {
    let mut s = TcpStream::connect(addr).await.unwrap();
    s.write_all(format!("GET {path} HTTP/1.0\r\nHost: test\r\n\r\n").as_bytes()).await.unwrap();
    let mut buf = Vec::new();
    s.read_to_end(&mut buf).await.unwrap();
    let text = String::from_utf8(buf).unwrap();
    let (head, body) = text.split_once("\r\n\r\n").expect("http response");
    let status = head.split_whitespace().nth(1).unwrap().parse().unwrap();
    (status, head.to_ascii_lowercase(), body.to_owned())
}

async fn send(ws: &mut Ws, v: Value) {
    ws.send(Message::text(v.to_string())).await.unwrap();
}

/// Next JSON text frame (5 s timeout), skipping control frames.
async fn recv(ws: &mut Ws) -> Value {
    loop {
        let m = tokio::time::timeout(Duration::from_secs(5), ws.next())
            .await
            .expect("timed out waiting for a message")
            .expect("socket closed")
            .expect("ws error");
        if let Message::Text(t) = m {
            return serde_json::from_str(t.as_str()).unwrap();
        }
    }
}

/// Receive until a message with `t == tag` arrives (other traffic is skipped).
async fn recv_t(ws: &mut Ws, tag: &str) -> Value {
    loop {
        let v = recv(ws).await;
        if v["t"] == tag {
            return v;
        }
    }
}

/// Receive one message of each tag, in whatever order they arrive (others skipped). Returned in `tags` order.
async fn recv_each(ws: &mut Ws, tags: &[&str]) -> Vec<Value> {
    let mut got: Vec<Option<Value>> = vec![None; tags.len()];
    while got.iter().any(Option::is_none) {
        let v = recv(ws).await;
        if let Some(i) = tags.iter().position(|t| v["t"] == *t) {
            got[i].get_or_insert(v);
        }
    }
    got.into_iter().flatten().collect()
}

/// Receive the `plant_added` for the note with exactly this text (other people's notes are skipped).
async fn recv_plant_with_text(ws: &mut Ws, text: &str) -> Value {
    loop {
        let p = recv_t(ws, "plant_added").await["plant"].clone();
        if p["text"] == text {
            return p;
        }
    }
}

/// Everything that arrives within `dur`.
async fn drain(ws: &mut Ws, dur: Duration) -> Vec<Value> {
    let mut out = Vec::new();
    let end = tokio::time::Instant::now() + dur;
    while let Ok(Some(Ok(m))) = tokio::time::timeout_at(end, ws.next()).await {
        if let Message::Text(t) = m {
            out.push(serde_json::from_str(t.as_str()).unwrap());
        }
    }
    out
}

fn assert_genome(g: &Value) {
    let g = g.as_array().expect("genome array");
    assert_eq!(g.len(), 16);
    for v in g {
        let f = v.as_f64().unwrap();
        assert!((0.0..=1.0).contains(&f), "gene {f} out of range");
    }
}

#[tokio::test]
async fn full_session_persistence_and_export() {
    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("e2e.db");
    let server = TestServer::start(&db_path, None).await;

    // health
    let (status, _, body) = server.get("/api/health").await;
    assert_eq!(status, 200);
    let health: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(health, json!({ "ok": true, "embedder": HASH_EMBEDDER_NAME }));

    // empty room, lazily created, no 404
    let (status, _, body) = server.get("/api/rooms/retro-1").await;
    assert_eq!(status, 200);
    assert_eq!(serde_json::from_str::<Value>(&body).unwrap(), json!({ "room": "retro-1", "plants": [] }));

    // --- A joins
    const ADA: &str = "ada-uid-000000000000";
    const BOB: &str = "bob-uid-000000000000";
    let mut a = server.ws_uid("retro-1", "Ada", ADA).await;
    let welcome_a = recv(&mut a).await;
    assert_eq!(welcome_a["t"], "welcome");
    let a_id = welcome_a["you"]["id"].as_str().unwrap().to_owned();
    assert_eq!(welcome_a["you"]["name"], "Ada");
    let color = welcome_a["you"]["color"].as_str().unwrap();
    assert!(color.len() == 7 && color.starts_with('#'));
    assert_eq!(welcome_a["peers"], json!([]));
    assert_eq!(welcome_a["plants"], json!([]));
    // first in a new room = owner; board open; nothing watered yet
    assert_eq!(welcome_a["room"], json!({ "locked": false, "focus": null, "owners": [a_id], "done": [] }));
    assert_eq!(welcome_a["waterUsed"], 0);
    let a_tag = welcome_a["you"]["tag"].as_str().unwrap().to_owned();
    assert_eq!(a_tag.len(), 16);
    assert!(!a_tag.contains(ADA));

    // --- B joins; sees A, A sees B
    let mut b = server.ws_uid("retro-1", "Bob", BOB).await;
    let welcome_b = recv(&mut b).await;
    assert_eq!(welcome_b["room"]["owners"], json!([a_id]));
    assert_ne!(welcome_b["you"]["tag"], a_tag.as_str());
    let b_id = welcome_b["you"]["id"].as_str().unwrap().to_owned();
    let peers = welcome_b["peers"].as_array().unwrap();
    assert_eq!(peers.len(), 1);
    assert_eq!(peers[0]["id"], a_id.as_str());
    assert_eq!(peers[0]["name"], "Ada");
    assert!(peers[0]["x"].is_number() && peers[0]["y"].is_number());
    assert_ne!(welcome_b["you"]["color"], welcome_a["you"]["color"]);
    let join = recv_t(&mut a, "peer_join").await;
    assert_eq!(join["peer"]["id"], b_id.as_str());
    assert_eq!(join["peer"]["name"], "Bob");

    // --- other room is isolated
    let mut other = server.ws("elsewhere", "Zed").await;
    assert_eq!(recv(&mut other).await["peers"], json!([]));

    // --- cursor: relayed to others, clamped, never echoed
    send(&mut a, json!({ "t": "cursor", "x": 0.25, "y": 7.0 })).await;
    let cur = recv_t(&mut b, "cursor").await;
    assert_eq!(cur, json!({ "t": "cursor", "id": a_id, "x": 0.25, "y": 1.0 }));
    assert!(drain(&mut a, Duration::from_millis(150)).await.iter().all(|m| m["t"] != "cursor"));
    assert!(drain(&mut other, Duration::from_millis(50)).await.iter().all(|m| m["t"] != "cursor"));

    // --- cursor throttling: a burst is coalesced but ends at the final position
    for i in 0..200 {
        send(&mut a, json!({ "t": "cursor", "x": f64::from(i) / 200.0, "y": 0.5 })).await;
    }
    let burst = drain(&mut b, Duration::from_millis(400)).await;
    let cursors: Vec<&Value> = burst.iter().filter(|m| m["t"] == "cursor").collect();
    assert!(!cursors.is_empty() && cursors.len() < 100, "relayed {} of 200", cursors.len());
    assert_eq!(cursors.last().unwrap()["x"], 199.0 / 200.0);

    // --- typing relay
    send(&mut b, json!({ "t": "typing", "kind": "seed" })).await;
    assert_eq!(recv_t(&mut a, "typing").await, json!({ "t": "typing", "id": b_id, "kind": "seed" }));
    send(&mut b, json!({ "t": "typing", "kind": null })).await;
    assert_eq!(recv_t(&mut a, "typing").await, json!({ "t": "typing", "id": b_id, "kind": null }));

    // --- malformed / unknown / invalid messages are ignored, connection survives
    a.send(Message::text("not json at all")).await.unwrap();
    send(&mut a, json!({ "t": "bogus" })).await;
    send(&mut a, json!({ "t": "add_plant", "kind": "tree", "text": "x" })).await;
    send(&mut a, json!({ "t": "cursor", "x": "left", "y": 0 })).await;
    send(&mut a, json!({ "t": "reaction", "icon": "poop", "x": 0.5, "y": 0.5 })).await;
    a.send(Message::Binary(vec![1, 2, 3].into())).await.unwrap();

    // --- add_plant -> plant_added to everyone including the author
    send(&mut a, json!({ "t": "add_plant", "kind": "flower", "text": "  Great teamwork this sprint!  " })).await;
    let added_a = recv_t(&mut a, "plant_added").await;
    let added_b = recv_t(&mut b, "plant_added").await;
    assert_eq!(added_a, added_b);
    let plant = &added_a["plant"];
    assert_eq!(plant["kind"], "flower");
    assert_eq!(plant["text"], "Great teamwork this sprint!");
    assert_eq!(plant["author"]["name"], "Ada");
    assert_eq!(plant["author"]["color"], welcome_a["you"]["color"]);
    assert_eq!(plant["slot"], 0);
    assert_eq!(plant["waters"], 0);
    assert!(plant["createdAt"].as_i64().unwrap() > 1_600_000_000_000);
    assert_genome(&plant["genome"]);
    let plant_id = plant["id"].as_str().unwrap().to_owned();
    assert!(plant.get("embedding").is_none());
    assert_eq!(plant["authorTag"], a_tag.as_str());

    // --- reaction -> everyone including the sender; allow-listed icons only
    send(&mut a, json!({ "t": "reaction", "icon": "heart", "x": 0.4, "y": -2.0 })).await;
    for ws in [&mut a, &mut b] {
        let r = recv_t(ws, "reaction").await;
        assert_eq!(r, json!({ "t": "reaction", "id": a_id, "icon": "heart", "x": 0.4, "y": 0.0 }));
    }

    // --- more plants (weed + seed), then rate limit: 3 add_plant per 10 s per connection
    send(&mut a, json!({ "t": "add_plant", "kind": "weed", "text": "The deploy pipeline is painfully slow" })).await;
    let weed = recv_t(&mut b, "plant_added").await;
    assert_eq!(weed["plant"]["slot"], 1);
    send(&mut a, json!({ "t": "add_plant", "kind": "seed", "text": "What if we automated the changelog?" })).await;
    let seed = recv_t(&mut b, "plant_added").await;
    assert_eq!(seed["plant"]["slot"], 2);
    send(&mut a, json!({ "t": "add_plant", "kind": "flower", "text": "one too many" })).await;
    let err = recv_t(&mut a, "error").await;
    assert!(err["message"].as_str().unwrap().contains("slow down"), "{err}");
    // empty / too long notes are rejected with an error (not counted against the limit)
    send(&mut b, json!({ "t": "add_plant", "kind": "weed", "text": "   " })).await;
    assert_eq!(recv_t(&mut b, "error").await["t"], "error");
    send(&mut b, json!({ "t": "add_plant", "kind": "weed", "text": "y".repeat(281) })).await;
    assert_eq!(recv_t(&mut b, "error").await["t"], "error");

    // --- "I'm done" is visible to everyone
    send(&mut b, json!({ "t": "done", "done": true })).await;
    assert_eq!(recv_t(&mut a, "room").await["room"]["done"], json!([b_id]));

    // --- watering is closed while writing; only the owner can lock
    send(&mut b, json!({ "t": "water", "id": plant_id })).await;
    assert!(recv_t(&mut b, "error").await["message"].as_str().unwrap().contains("locks the board"));
    send(&mut b, json!({ "t": "lock", "locked": true })).await;
    assert!(recv_t(&mut b, "error").await["message"].as_str().unwrap().contains("owner"));
    send(&mut a, json!({ "t": "lock", "locked": true })).await;
    for ws in [&mut a, &mut b] {
        assert_eq!(recv_t(ws, "room").await["room"]["locked"], true);
    }
    // locked: no new notes
    send(&mut b, json!({ "t": "add_plant", "kind": "weed", "text": "too late" })).await;
    assert!(recv_t(&mut b, "error").await["message"].as_str().unwrap().contains("locked"));

    // --- water -> plant_watered to everyone + budget to the waterer. Budget = 3 plants; stacking is fine.
    // (the budget goes straight to the waterer, the plant_watered via the room: either may arrive first)
    send(&mut b, json!({ "t": "water", "id": plant_id })).await;
    let watered = json!({ "t": "plant_watered", "id": plant_id, "waters": 1, "by": b_id });
    assert_eq!(recv_t(&mut a, "plant_watered").await, watered);
    assert_eq!(recv_each(&mut b, &["plant_watered", "budget"]).await, [watered, json!({ "t": "budget", "used": 1 })]);
    send(&mut b, json!({ "t": "water", "id": plant_id })).await;
    assert_eq!(recv_t(&mut a, "plant_watered").await["waters"], 2);
    assert_eq!(recv_each(&mut b, &["plant_watered", "budget"]).await[1]["used"], 2);
    // not your own note
    send(&mut a, json!({ "t": "water", "id": plant_id })).await;
    assert!(recv_t(&mut a, "error").await["message"].as_str().unwrap().contains("your own"));
    // unknown plant -> error, connection stays open
    send(&mut a, json!({ "t": "water", "id": "does-not-exist" })).await;
    assert_eq!(recv_t(&mut a, "error").await["t"], "error");
    // spend the last water, then the can is empty
    let seed_id = seed["plant"]["id"].as_str().unwrap().to_owned();
    send(&mut b, json!({ "t": "water", "id": seed_id })).await;
    assert_eq!(recv_each(&mut b, &["plant_watered", "budget"]).await[1]["used"], 3);
    send(&mut b, json!({ "t": "water", "id": seed_id })).await;
    assert!(recv_t(&mut b, "error").await["message"].as_str().unwrap().contains("empty"));

    // --- spotlight: owner only
    send(&mut b, json!({ "t": "focus", "id": plant_id })).await;
    assert!(recv_t(&mut b, "error").await["message"].as_str().unwrap().contains("owner"));
    send(&mut a, json!({ "t": "focus", "id": plant_id })).await;
    assert_eq!(recv_t(&mut b, "room").await["room"]["focus"], plant_id.as_str());

    // --- hand the room over to Bob
    send(&mut a, json!({ "t": "transfer_owner", "to": b_id })).await;
    assert_eq!(recv_t(&mut b, "room").await["room"]["owners"], json!([b_id]));
    send(&mut a, json!({ "t": "lock", "locked": false })).await;
    assert!(recv_t(&mut a, "error").await["message"].as_str().unwrap().contains("owner"));

    // --- peer_leave on clean close ...
    b.close(None).await.unwrap();
    let leave = recv_t(&mut a, "peer_leave").await;
    assert_eq!(leave["id"], b_id.as_str());
    // ... and on an abrupt drop (no close handshake)
    let c = server.ws("retro-1", "Cleo").await;
    let join = recv_t(&mut a, "peer_join").await;
    let c_id = join["peer"]["id"].as_str().unwrap().to_owned();
    drop(c);
    let leave = recv_t(&mut a, "peer_leave").await;
    assert_eq!(leave["id"], c_id.as_str());

    // --- HTTP views
    let (status, _, body) = server.get("/api/rooms/retro-1").await;
    assert_eq!(status, 200);
    let room: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(room["room"], "retro-1");
    let plants = room["plants"].as_array().unwrap();
    assert_eq!(plants.len(), 3);
    assert_eq!(plants[0]["waters"], 2);
    assert_eq!(plants[0]["slot"], 0);
    assert_eq!(plants[2]["kind"], "seed");
    plants.iter().for_each(|p| assert_genome(&p["genome"]));

    let (status, head, md) = server.get("/api/rooms/retro-1/export.md").await;
    assert_eq!(status, 200);
    assert!(head.contains("content-type: text/markdown"), "{head}");
    let (f, w, s) =
        (md.find("## 🌸 Flowers").unwrap(), md.find("## 🌱 Weeds").unwrap(), md.find("## 💡 Seeds").unwrap());
    assert!(f < w && w < s, "{md}");
    assert!(md.contains("- Great teamwork this sprint! — Ada (2 💧)"), "{md}");
    assert!(md.contains("- The deploy pipeline is painfully slow — Ada (0 💧)"), "{md}");
    assert!(md.contains("What if we automated the changelog?"), "{md}");

    // bad slugs
    for path in ["/api/rooms/Bad_Slug", "/api/rooms/Bad_Slug/export.md"] {
        let (status, _, body) = server.get(path).await;
        assert_eq!(status, 400, "{path}");
        assert!(serde_json::from_str::<Value>(&body).unwrap()["error"].is_string());
    }
    let (status, _, body) = server.get("/api/nope").await;
    assert_eq!(status, 404);
    assert!(serde_json::from_str::<Value>(&body).unwrap()["error"].is_string());

    // --- websocket handshake validation happens before the upgrade
    for url in [
        format!("ws://{}/ws/retro-1", server.addr),                         // no name
        format!("ws://{}/ws/retro-1?name=", server.addr),                   // empty name
        format!("ws://{}/ws/retro-1?name={}", server.addr, "n".repeat(25)), // name too long
        format!("ws://{}/ws/Not_A_Slug?name=x", server.addr),               // bad slug
    ] {
        assert!(connect_async(&url).await.is_err(), "{url} should be rejected");
    }

    // --- restart with A still connected: shutdown must drain, data must persist
    drop(other);
    server.shutdown().await;
    // the socket ends (after any updates still queued for it)
    while let Some(Ok(Message::Text(_) | Message::Ping(_) | Message::Pong(_))) =
        tokio::time::timeout(Duration::from_secs(5), a.next()).await.expect("socket not closed")
    {}

    let server = TestServer::start(&db_path, None).await;
    // Bob comes back (same uid): still the owner, the lock persisted, his spend too
    let mut d = server.ws_uid("retro-1", "Bob", BOB).await;
    let welcome = recv(&mut d).await;
    assert_eq!(welcome["t"], "welcome");
    let d_id = welcome["you"]["id"].as_str().unwrap().to_owned();
    assert_eq!(welcome["room"]["owners"], json!([d_id]));
    assert_eq!(welcome["room"]["locked"], true);
    assert_eq!(welcome["room"]["focus"], Value::Null, "the spotlight is not persisted");
    assert_eq!(welcome["waterUsed"], 3);
    send(&mut d, json!({ "t": "lock", "locked": false })).await;
    while recv_t(&mut d, "room").await["room"]["locked"] != false {} // (skips the update from our own join)
    let plants = welcome["plants"].as_array().unwrap();
    assert_eq!(plants.len(), 3);
    assert_eq!(plants[0]["id"], plant_id.as_str());
    assert_eq!(plants[0]["waters"], 2);
    assert_eq!(plants[0]["text"], "Great teamwork this sprint!");
    assert_eq!(plants[0]["authorTag"].as_str().map(str::len), Some(16));
    assert_eq!(plants[0]["genome"], added_a["plant"]["genome"]);
    assert_eq!(welcome["peers"], json!([]));
    // slots keep increasing after restart
    send(&mut d, json!({ "t": "add_plant", "kind": "seed", "text": "post-restart idea" })).await;
    assert_eq!(recv_t(&mut d, "plant_added").await["plant"]["slot"], 3);
    let (_, _, md) = server.get("/api/rooms/retro-1/export.md").await;
    assert!(md.contains("post-restart idea"));
    server.shutdown().await;
}

#[tokio::test]
async fn watering_is_rate_limited() {
    let dir = tempfile::tempdir().unwrap();
    let server = TestServer::start(&dir.path().join("w.db"), None).await;
    let mut owner = server.ws("water-room", "Ada").await;
    recv(&mut owner).await;
    send(&mut owner, json!({ "t": "add_plant", "kind": "flower", "text": "water me" })).await;
    let id = recv_t(&mut owner, "plant_added").await["plant"]["id"].as_str().unwrap().to_owned();
    send(&mut owner, json!({ "t": "lock", "locked": true })).await;
    recv_t(&mut owner, "room").await;
    let mut a = server.ws("water-room", "Bob").await;
    recv(&mut a).await;
    for _ in 0..25 {
        send(&mut a, json!({ "t": "water", "id": id })).await;
    }
    let msgs = drain(&mut a, Duration::from_millis(800)).await;
    let waters = msgs.iter().filter(|m| m["t"] == "plant_watered").count();
    let error_text = |m: &&Value| m["t"] == "error";
    let slow = msgs.iter().filter(error_text).filter(|m| m["message"].as_str().unwrap().contains("slow down")).count();
    let empty = msgs.iter().filter(error_text).filter(|m| m["message"].as_str().unwrap().contains("empty")).count();
    // 20 pass the rate limiter; of those, the budget (1 plant = 1 water) lets exactly one through
    assert_eq!((waters, empty, slow), (1, 19, 5));
    server.shutdown().await;
}

#[tokio::test]
async fn concurrent_joiners_see_each_plant_exactly_once() {
    // A plant added while others are joining must reach a joiner either in `welcome.plants` or as a
    // `plant_added`, never both and never neither.
    let dir = tempfile::tempdir().unwrap();
    let server = TestServer::start(&dir.path().join("c.db"), None).await;
    let mut author = server.ws("race", "Ada").await;
    recv(&mut author).await;
    send(&mut author, json!({ "t": "add_plant", "kind": "seed", "text": "racing" })).await;
    let mut joiners = Vec::new();
    for i in 0..8 {
        joiners.push(server.ws("race", &format!("J{i}")).await);
    }
    for ws in &mut joiners {
        let welcome = recv(ws).await;
        let in_welcome = welcome["plants"].as_array().unwrap().len();
        let later = drain(ws, Duration::from_millis(300)).await.iter().filter(|m| m["t"] == "plant_added").count();
        assert_eq!(in_welcome + later, 1);
    }
    server.shutdown().await;
}

#[tokio::test]
async fn serves_spa_and_assets_with_fallback() {
    let dir = tempfile::tempdir().unwrap();
    let dist = dir.path().join("dist");
    std::fs::create_dir_all(dist.join("assets")).unwrap();
    std::fs::write(dist.join("index.html"), "<!doctype html><title>flowerpot</title>").unwrap();
    std::fs::write(dist.join("assets/app.js"), "console.log(1)").unwrap();
    let server = TestServer::start(&dir.path().join("s.db"), Some(dist)).await;

    let (status, head, body) = server.get("/").await;
    assert_eq!((status, body.contains("flowerpot")), (200, true));
    assert!(head.contains("text/html"));
    let (status, _, body) = server.get("/assets/app.js").await;
    assert_eq!((status, body.as_str()), (200, "console.log(1)"));
    // client-side routes fall back to index.html
    for path in ["/room/some-room", "/gallery", "/deep/er/route"] {
        let (status, _, body) = server.get(path).await;
        assert_eq!((status, body.contains("flowerpot")), (200, true), "{path}");
    }
    // API still wins over the SPA fallback
    let (status, _, body) = server.get("/api/health").await;
    assert_eq!(status, 200);
    assert!(body.contains("\"ok\":true"));
    let (status, _, body) = server.get("/api/unknown").await;
    assert_eq!(status, 404);
    assert!(!body.contains("flowerpot"));
    server.shutdown().await;
}

#[tokio::test]
async fn no_static_dir_gives_json_404() {
    let dir = tempfile::tempdir().unwrap();
    let server = TestServer::start(&dir.path().join("n.db"), None).await;
    let (status, _, body) = server.get("/").await;
    assert_eq!(status, 404);
    assert!(body.contains("\"error\""));
    server.shutdown().await;
}

#[tokio::test]
async fn edit_and_remove_notes() {
    const ADA: &str = "ada-uid-000000000000";
    const BOB: &str = "bob-uid-000000000000";
    let dir = tempfile::tempdir().unwrap();
    let server = TestServer::start(&dir.path().join("er.db"), None).await;
    let mut a = server.ws_uid("edit-room", "Ada", ADA).await; // first in: the owner
    recv_t(&mut a, "welcome").await;
    let mut b = server.ws_uid("edit-room", "Bob", BOB).await;
    recv_t(&mut b, "welcome").await;

    send(&mut a, json!({ "t": "add_plant", "kind": "flower", "text": "Ada's flower" })).await;
    let a_plant = recv_plant_with_text(&mut a, "Ada's flower").await;
    send(&mut b, json!({ "t": "add_plant", "kind": "weed", "text": "The deploy pipeline is painfully slow" })).await;
    let b_plant = recv_plant_with_text(&mut b, "The deploy pipeline is painfully slow").await;
    let (a_id, b_id) = (a_plant["id"].as_str().unwrap().to_owned(), b_plant["id"].as_str().unwrap().to_owned());

    // the author edits: text, kind and (re-embedded) genome change; slot and author stay; everyone is told
    send(&mut b, json!({ "t": "edit_plant", "id": b_id, "kind": "seed", "text": "We should automate the changelog" }))
        .await;
    for ws in [&mut a, &mut b] {
        let u = recv_t(ws, "plant_updated").await["plant"].clone();
        assert_eq!(
            (u["id"].as_str(), u["kind"].as_str(), u["slot"].clone()),
            (Some(b_id.as_str()), Some("seed"), b_plant["slot"].clone())
        );
        assert_eq!(u["text"], "We should automate the changelog");
        assert_ne!(u["genome"], b_plant["genome"], "the genome follows the new text");
        assert_eq!(u["authorTag"], b_plant["authorTag"]);
    }
    // you can only edit your own note (even the owner), and invalid text is refused
    send(&mut a, json!({ "t": "edit_plant", "id": b_id, "kind": "flower", "text": "hijacked" })).await;
    assert!(recv_t(&mut a, "error").await["message"].as_str().unwrap().contains("your own"));
    send(&mut b, json!({ "t": "edit_plant", "id": b_id, "kind": "seed", "text": "   " })).await;
    assert_eq!(recv_t(&mut b, "error").await["t"], "error");
    // a non-owner can't remove someone else's note; the owner can, even before locking
    send(&mut b, json!({ "t": "remove_plant", "id": a_id })).await;
    assert!(recv_t(&mut b, "error").await["message"].as_str().unwrap().contains("your own"));
    send(&mut b, json!({ "t": "add_plant", "kind": "flower", "text": "Bob's second note" })).await;
    let b2 = recv_plant_with_text(&mut b, "Bob's second note").await["id"].as_str().unwrap().to_owned();
    send(&mut a, json!({ "t": "remove_plant", "id": b2 })).await;
    for ws in [&mut a, &mut b] {
        assert_eq!(recv_t(ws, "plant_removed").await, json!({ "t": "plant_removed", "id": b2 }));
    }

    // locked: authors can no longer edit or remove, but the owner can; a removal refunds the waters cast on it
    // and clears the spotlight if that note was being presented
    send(&mut a, json!({ "t": "lock", "locked": true })).await;
    recv_t(&mut b, "room").await;
    send(&mut b, json!({ "t": "edit_plant", "id": b_id, "kind": "seed", "text": "too late" })).await;
    assert!(recv_t(&mut b, "error").await["message"].as_str().unwrap().contains("locked"));
    send(&mut b, json!({ "t": "remove_plant", "id": b_id })).await;
    assert!(recv_t(&mut b, "error").await["message"].as_str().unwrap().contains("locked"));
    send(&mut b, json!({ "t": "water", "id": a_id })).await;
    assert_eq!(recv_each(&mut b, &["plant_watered", "budget"]).await[1]["used"], 1);
    send(&mut a, json!({ "t": "focus", "id": a_id })).await;
    assert_eq!(recv_t(&mut b, "room").await["room"]["focus"], a_id.as_str());
    // Ada (owner) removes her own watered, spotlighted note
    send(&mut a, json!({ "t": "remove_plant", "id": a_id })).await;
    assert_eq!(recv_t(&mut b, "plant_removed").await["id"], a_id.as_str());
    let after = recv_each(&mut b, &["room", "budget"]).await;
    assert_eq!(after[0]["room"]["focus"], Value::Null, "the spotlight ended");
    assert_eq!(after[1]["used"], 0, "Bob's water came back");
    // the owner can also remove someone else's note while locked
    send(&mut a, json!({ "t": "remove_plant", "id": b_id })).await;
    while recv_t(&mut a, "plant_removed").await["id"] != b_id.as_str() {} // (skips Ada's own earlier removal)
    let (_, _, body) = server.get("/api/rooms/edit-room").await;
    assert_eq!(serde_json::from_str::<Value>(&body).unwrap()["plants"], json!([]));
    server.shutdown().await;
}
