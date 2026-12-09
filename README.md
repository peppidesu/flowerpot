# Flowerpot

A doodly, multiplayer retrospective board for remote teams. Everyone in a room sees each other's cursors live,
and a shared flower pot grows as people submit notes:

- **Flowers** = what went well
- **Weeds** = what bugged you
- **Seeds** = great ideas

Every note is embedded server-side with a sentence-embedding model and turned into a 16-number "genome" that drives a
unique procedural SVG plant, so similar notes grow similar-looking plants. Click a plant to water it (upvote), once the board is locked (see "How a retro runs").
"Export retro summary" gives a markdown digest sorted by waters.

Screenshots (captured by `scripts/browser-e2e.mjs`): `docs/screenshots/` - `garden-12.png` (12 notes, two live users),
`cursor-in-B.png`, `hover-card.png`, `mobile.png`, `landing.png`, `gallery.png`.

Stack: React 19 + TypeScript + Vite with the React Compiler; Rust (axum, tokio, rusqlite/SQLite, candle for MiniLM).
The binding protocol/data contract is [`SPEC.md`](SPEC.md).

## How a retro runs

1. **Planting.** Everyone adds notes (🌸 flowers = good, 🌿 weeds = bad, 🌰 seeds = great ideas) and ticks
   **Mark me done** when finished. The top bar shows who is done (a check on their avatar) and a `3/5 done` count.
2. **Lock.** The room owner (whoever opened the room first; shown with a crown) presses **Lock the board** when
   everyone is done, or sooner. Nobody can add notes while it's locked.
3. **Present.** The owner presses **Present notes** and walks through them (weeds, then flowers, then seeds, or
   by clicking a plant). Everyone sees the same note enlarged, the rest of the garden dims, and a pointer marks
   the plant, so the whole team is on the same page. Presenting is also where the owner can **Unlock**.
4. **Water.** Everyone has as many waters as there are plants, shown as `4/6 left`. Spend them on the notes that matter
   most to you: several on one plant is fine, but not on your own notes. Plants grow with each water.

**Edit and remove:** in the list, you can edit (text or kind) or remove your own notes until the board is locked; the owner
can remove any note at any time. Waters on a note that is edited or removed go back to the people who cast them.

A plain **list of every note** sits beside the pot (flowers, weeds, seeds), each with its author and water count:
hover or click a note to show it on the pot, water it with the drop button once the board is locked, and (as owner,
once locked) click a note to present it. On phones it opens from the **Notes** button.

The owner can hand the room to someone else by clicking their avatar. Ownership, "done" and your spent waters are
tied to a random id kept in your browser (localStorage), so reloading doesn't reset anything; clearing site data does.

## Prerequisites

Generic: Rust (stable, 2021+), Node >= 22 and npm, a C compiler. First start downloads the all-MiniLM-L6-v2 model
(~90 MB, from huggingface.co) into a cache; after that it runs offline. If the download fails the server falls back
to a deterministic hashed n-gram embedder (and says so in the log and in `/api/health`).

### Nix

The flake provides a dev shell (cargo, rustc, clippy, rustfmt, rust-analyzer, node, just) and the server package.

```sh
direnv allow                  # once; .envrc does `use flake`, so the shell loads on cd
nix develop                   # ...or enter it by hand

nix build                     # ./result/bin/flowerpot: backend + bundled frontend + pinned MiniLM model
nix run                       # same, run directly (listens on 127.0.0.1:3001, DB at ./flowerpot.db)
nix build .#backend           # also: .#frontend (the dist dir), .#model (the pinned model files)
```

The package wraps the binary with defaults for `FLOWERPOT_STATIC_DIR` (bundled frontend), `FLOWERPOT_MODEL_DIR`
(all-MiniLM-L6-v2 pinned by Hugging Face revision + hash, so it never downloads at runtime) and
`FLOWERPOT_EMBEDDER=minilm`. All three can still be overridden from the environment. Set `FLOWERPOT_ADDR` and
`FLOWERPOT_DB` for a real deployment.

After changing `frontend/package-lock.json`, update `npmDepsHash` in `flake.nix`
(`prefetch-npm-deps frontend/package-lock.json`, available in the dev shell). Cargo deps are read from
`backend/Cargo.lock` directly. If you `git init` the repo, new files must be `git add`-ed before Nix can see them.

Tasks live in the `justfile` (`just` lists them; it's in the dev shell). Without direnv, prefix one-off runs with
`nix develop -c`, e.g. `nix develop -c just test`.

## Dev workflow (two terminals)

```sh
just install        # once: npm install in frontend/
just dev-backend    # terminal 1: backend on 127.0.0.1:3001
just dev-frontend   # terminal 2: Vite on http://localhost:5173, proxies /api and /ws to :3001
```

Open http://localhost:5173, enter a name and a room, and open a second tab/browser in the same room.
Frontend extras: `http://localhost:5173/?mock` fakes peers and plants (dev only); `#/gallery` is the plant art gallery
(60 samples per kind, growth slider, genome editor, interpolation strips).

## Production build / run

```sh
just build          # frontend -> frontend/dist, backend -> backend/target/release/flowerpot-backend
just run            # one process serves the API, the WebSocket and the SPA (with index.html fallback) on :3001
```

or by hand: `cd backend && FLOWERPOT_STATIC_DIR=../frontend/dist ./target/release/flowerpot-backend`.

## NixOS module

The flake exports `nixosModules.default` (`services.flowerpot`): a hardened systemd service (dynamic user, state in
`/var/lib/flowerpot`) running the packaged server with the bundled frontend and embedding model.

```nix
# flake.nix of your system
inputs.flowerpot.url = "git+ssh://git@github.com/peppidesu/flowerpot";

nixosConfigurations.myhost = nixpkgs.lib.nixosSystem {
  modules = [
    flowerpot.nixosModules.default
    {
      services.flowerpot = {
        enable = true;
        # address = "127.0.0.1";  port = 3001;     # defaults: local only, put a reverse proxy in front
        # openFirewall = true;                     # when listening on the network directly
        # allowedOrigins = [ "https://retro.example.com" ];  # only if your proxy rewrites Host
      };

      # TLS + WebSockets through nginx (keeps the Host header, so no allowedOrigins needed):
      services.nginx.virtualHosts."retro.example.com" = {
        enableACME = true;
        forceSSL = true;
        locations."/" = {
          proxyPass = "http://127.0.0.1:3001";
          proxyWebsockets = true;
          recommendedProxySettings = true;
        };
      };
    }
  ];
};
```

Options: `enable`, `package`, `address`, `port`, `openFirewall`, `allowedOrigins`, `embedder` (`minilm` | `auto` |
`hash`), `logLevel` (`RUST_LOG`), `environment` (extra variables). Logs: `journalctl -u flowerpot`.

## Tests

```sh
just test           # cargo test, clippy -D warnings, eslint, tsc, plant renderer tests
just e2e            # node scripts/e2e.mjs: protocol/limits/persistence test against the real release backend
```

`scripts/e2e.mjs` has no dependencies (Node's built-in WebSocket). It starts the backend on a free port with a temp
database, checks the protocol with 3-4 clients (welcome/peers/cursor clamping & no echo/typing/plant_added/water/
reaction/errors/rate limits/malformed input), prints the genomes for very different sentences, then restarts the
backend and verifies persistence. `scripts/browser-e2e.mjs` drives two headless Chromium pages through
[playwright-core](https://www.npmjs.com/package/playwright-core) (not a repo dependency):

```sh
npm i --prefix /tmp/pw playwright-core
BASE=http://127.0.0.1:3001 PW_DIR=/tmp/pw CHROMIUM=$(which chromium) node scripts/browser-e2e.mjs docs/screenshots
```

## Environment variables (backend)

| var                    | default                          | meaning |
|------------------------|----------------------------------|---------|
| `FLOWERPOT_ADDR`       | `127.0.0.1:3001`                 | listen address |
| `FLOWERPOT_DB`         | `./flowerpot.db`                 | SQLite file (WAL mode) |
| `FLOWERPOT_STATIC_DIR` | `../frontend/dist`               | built frontend; served only if it contains `index.html` |
| `FLOWERPOT_EMBEDDER`   | `auto`                           | `auto` (MiniLM, else hash fallback), `minilm` (fail if unavailable), `hash` |
| `FLOWERPOT_MODEL_DIR`  | `$XDG_CACHE_HOME/flowerpot/models` or `~/.cache/flowerpot/models` | model cache |
| `FLOWERPOT_ALLOWED_ORIGINS` | (none)                      | comma-separated extra browser origins allowed to open the WebSocket. Same-origin is always allowed; set this only if a reverse proxy rewrites `Host` (e.g. `https://retro.example.com`) |
| `RUST_LOG`             | `info`                           | log filter |

## How embedding -> genome works

1. The server embeds the note text with all-MiniLM-L6-v2 (candle, pure Rust, mean pooling, L2-normalised, 384 dims),
   off the async executor (`spawn_blocking`).
2. `genome[i] = round4(sigmoid(K * dot(e, P_i)))` for i in 0..16, where `P_i` are 16 fixed unit vectors from a seeded
   splitmix64 (deterministic across runs) and `K = 22` is a gain calibrated so genes spread over roughly 0.05-0.95
   (see `backend/src/genome.rs`; `cargo run --release --bin genome_stats` prints per-gene stats).
3. Only the genome (and the raw embedding blob in SQLite) is stored; clients receive the genome. The frontend
   `PlantArt` renders it deterministically: kind picks the archetype family (flowers, weeds, seeds), genome indices
   drive hue, petal count/length/width/roundness, stem height/curve, leaves, droop, spikiness, ruffles, wobble and
   accent details (see the table in `SPEC.md`). Because the map is smooth, paraphrases land close in genome space
   (statistically; 16 dimensions do not guarantee it for every pair).

## Project layout

```
SPEC.md                    protocol, data model, genome contract
flake.nix .envrc           Nix dev shell + server package (nix build / nix run)
nix/module.nix             NixOS module: services.flowerpot
justfile                   dev/build/test tasks (`just` lists them)
backend/                   Rust crate flowerpot-backend (axum + rusqlite + candle)
  src/ws.rs hub.rs         WebSocket sessions, per-room broadcast, rate limits (limits.rs)
  src/embed/               MiniLM (candle) and hash fallback embedders
  src/genome.rs            embedding -> 16-float genome
  src/http.rs export.rs    REST API, markdown export, static serving + SPA fallback
  tests/                   end-to-end (hash embedder) and real-model tests
frontend/                  Vite + React 19 + React Compiler app
  src/Room.tsx Stage.tsx   room UI, scaled 16:10 pot scene
  src/useRoom.ts           WebSocket hook with reconnect/backoff, cursor store
  src/layout.ts            deterministic plant placement by slot using plantBounds()
  src/plants/              procedural SVG plants (PlantArt, plantBounds, Gallery)
scripts/                   e2e.mjs (protocol), browser-e2e.mjs (two-browser UI test + screenshots)
docs/screenshots/          output of browser-e2e.mjs
```

## Known limitations

- **No auth.** A room's name is its only secret: anyone who knows it can read and add notes. Generated names end
  in 6 random characters (~10^12 combinations), but a hand-typed name like `team-retro` is easy to guess. For
  anything confidential, put the server behind your SSO / VPN reverse proxy.
- WebSockets only accept same-origin pages (plus `FLOWERPOT_ALLOWED_ORIGINS`), so other websites can't use a
  visitor's browser to reach an internal server. Behind a proxy, forward the `Host` header (nginx:
  `proxy_set_header Host $host;`) or list the public origin.
- Abuse limits are per connection (3 notes / 10 s, 20 waters / 10 s, 64 peers and 500 plants per room); there are
  no per-IP limits, so a determined client could open many sockets or rooms. Use proxy-level connection limits
  on a public deployment.
- Identity is a random per-browser id, not an account: someone who clears their site data (or opens a private
  window) is a new person with a full watering can and a fresh "done" state. The budget is a social nudge for a
  trusting team, not an anti-fraud measure. If the owner never returns, nobody can lock or present until they do.
- The model is fetched at a pinned Hugging Face revision; the Nix package additionally checks its hashes. A
  corrupt cached copy is re-downloaded once on startup.
