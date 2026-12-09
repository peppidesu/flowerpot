# flowerpot-backend

Rust (axum 0.8 + rusqlite + candle) backend for Flowerpot: HTTP API, WebSocket rooms, SQLite persistence,
server-side sentence embeddings -> 16-float plant genomes, and static serving of the built frontend
(SPA fallback to `index.html`). The protocol is defined in `../SPEC.md`.

## Run

Toolchains are not on PATH on NixOS:

```sh
nix shell nixpkgs#cargo nixpkgs#rustc nixpkgs#gcc nixpkgs#pkg-config nixpkgs#openssl nixpkgs#nodejs -c cargo run --release
```

First start downloads `sentence-transformers/all-MiniLM-L6-v2` (~90 MB) into the model cache; later starts are offline.

| env var                 | default                      | meaning                                                          |
|-------------------------|------------------------------|------------------------------------------------------------------|
| `FLOWERPOT_ADDR`        | `127.0.0.1:3001`             | listen address                                                   |
| `FLOWERPOT_DB`          | `./flowerpot.db`             | SQLite file (WAL)                                                |
| `FLOWERPOT_STATIC_DIR`  | `../frontend/dist`           | built frontend, served only if it contains `index.html`          |
| `FLOWERPOT_EMBEDDER`    | `auto`                       | `auto` (model, else hash fallback + loud warning), `minilm` (model or fail), `hash` |
| `FLOWERPOT_MODEL_DIR`   | `$XDG_CACHE_HOME/flowerpot/models` or `~/.cache/flowerpot/models` | model cache |
| `RUST_LOG`              | `info`                       | log filter                                                       |

`GET /api/health` -> `{"ok":true,"embedder":"all-MiniLM-L6-v2"}` (or `"hash-ngram-384 (fallback)"`).

## Embeddings

* `embed::minilm::MiniLmEmbedder`: all-MiniLM-L6-v2 via **candle** (pure Rust, CPU, mean pooling, L2-normalised).
  Chosen over fastembed/ort because there is no native onnxruntime to download or link, so it builds and runs
  unchanged on NixOS. Files are fetched over HTTPS with `ureq` (rustls) into `<model dir>/all-MiniLM-L6-v2/`.
* `embed::hash::HashEmbedder`: deterministic offline fallback (hashed words, bigrams, char 3/4-grams -> 384 dims).
  Used for tests/CI and when the model cannot load.
* Both implement the `Embedder` trait; embedding always runs in `spawn_blocking` behind a small semaphore.

## Genome

`genome[i] = round4(sigmoid(K * dot(e, P_i)))`, 16 fixed unit vectors `P_i` from a seeded splitmix64 (see
`src/genome.rs`, where the calibration of `K = 22` is documented). Spread statistics:

```sh
cargo run --release --bin genome_stats            # real model;  FLOWERPOT_EMBEDDER=hash for the fallback
K=18 cargo run --release --bin genome_stats       # try another gain
```

## Test

```sh
cargo test                                # unit + e2e (hash embedder, temp SQLite, ephemeral port, 2 ws clients)
cargo test --test real_model -- --nocapture   # real MiniLM; skips itself if the model cannot be loaded
cargo clippy --all-targets -- -D warnings
```

## Notes for client authors

* `welcome.peers` lists everyone *except* the joining peer; a new peer starts at (0.5, 0.5) until it sends a cursor.
* Cursor relays are throttled to ~30/s per peer with a trailing edge (the last position always arrives).
* Errors (`{"t":"error"}`) never close the connection. Violating the handshake (bad slug, missing/overlong `name`)
  fails the HTTP upgrade with 400 JSON. A client that falls too far behind is disconnected; reconnecting gives a fresh `welcome`.
* Server pings every 25 s; connections silent for 75 s are dropped.
* `export.md` is served as `text/markdown` without `Content-Disposition`; use fetch + blob or `<a download>`.
