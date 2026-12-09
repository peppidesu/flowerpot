# Flowerpot — spec / contract

A doodly, multiplayer retrospective board for remote teams.
**Flowers** = positive notes, **weeds** = negative notes, **seeds** = great ideas.
Everyone in a room sees each other's cursors live, and the shared flower pot grows
as people submit notes.

## Stack (fixed)

- Frontend: React 19 + TypeScript + Vite, **React Compiler** (`babel-plugin-react-compiler`). No meta-framework.
- Backend: Rust + axum (HTTP + WebSocket) + SQLite (`rusqlite` bundled or `sqlx`), tokio.
- Embeddings: computed **server side** with a small sentence-embedding model (target: all-MiniLM-L6-v2, 384 dims).
- Layout: `backend/` (Cargo crate), `frontend/` (Vite app). Repo root has README + this spec.
- Dev: backend on `127.0.0.1:3001`, Vite on `5173` proxying `/api` and `/ws` to the backend.
  Prod: axum serves `frontend/dist` (SPA fallback to `index.html`) when the directory exists
  (`FLOWERPOT_STATIC_DIR`, default `../frontend/dist`).
- Toolchains are NOT on PATH (NixOS). Run everything via
  `nix shell nixpkgs#cargo nixpkgs#rustc nixpkgs#gcc nixpkgs#pkg-config nixpkgs#openssl nixpkgs#nodejs -c <cmd>`.
  (Add other nixpkgs if needed, e.g. `nixpkgs#sqlite`, `nixpkgs#cmake`.) crates.io, npm and huggingface.co are reachable.

## Concepts

- **Room**: slug `^[a-z0-9-]{1,32}$`. Created lazily. Each room has one pot and many plants. Persisted in SQLite.
- **Plant**: one submitted note. `kind` ∈ `flower | weed | seed`.
- **Genome**: 16 floats in `[0,1]` derived deterministically from the text embedding (see below).
  The frontend renders a unique procedural plant from `(kind, genome)`. Similar notes → similar-looking plants.
- **Peer**: a connected user. A display name (chosen client side, kept in localStorage), a server-assigned colour
  and a per-connection `id`. No auth. Separately, each browser has a persistent random **`uid`** (localStorage,
  sent only in the handshake, never broadcast) that ties room ownership, "done", authorship and the water budget
  to a person across reloads (see "Retro flow"). Clearing storage makes you a new person.

## Retro flow

1. **Planting.** Everyone adds notes. Anyone can mark themselves *done*; everyone sees who is done (`done`).
2. **Owner locks the board** whenever they choose (when everyone is done, or sooner). While locked: no new notes
   (`add_plant` → error), and watering opens. The owner can unlock again (which also ends any spotlight).
3. **Presenting.** The owner spotlights one note at a time (`focus`); everyone sees it enlarged and the rest dimmed,
   so everyone is on the same page. Notes are readable by everyone at all times (no hiding before the lock).
4. **Water (dot voting).** Only while locked. Each person has as many waters as there are plants in the room (the
   budget grows if a note is added after an unlock). Several waters may go on one plant ("stacking"), but never on
   your own note. The count is persisted per `uid`, so a reload cannot refill the can.

- **Editing and removing notes.** An author can edit (text and/or kind) or remove their own note, only while the
  board is unlocked. The room owner can remove *any* note at any time (moderation) but cannot edit other people's text.
  Editing re-runs the embedding, so the plant's genome (its look) follows the new text. Waters on an edited or removed
  note are cleared and the voters' budgets refunded (each affected person gets a `budget` message). Removing the
  spotlighted note ends the spotlight. Notes without a recorded author (from before authors existed) can only be
  removed, by the owner.
- **Owner** = the `uid` that first joined a new room (rooms from before owners existed are adopted by their next
  joiner). Persisted. The owner can `transfer_owner` to any connected peer. If the owner is not connected, nobody
  can lock/focus until they return.
- **Author tag**: each plant carries `authorTag`, a keyed hash of (room, author `uid`) with a per-process random key. A
  client recognises its own notes by `plant.authorTag === you.tag`; nobody learns anyone's `uid`. Tags change when
  the server restarts (welcome always carries a matching set).

## Embedding → genome

Server computes embedding `e ∈ R^384` (L2-normalised) for `text`, then
`genome[i] = sigmoid(k * dot(e, P_i))` for i in 0..16, where `P_i` are 16 fixed pseudo-random unit vectors
generated from a constant seed (deterministic across runs, e.g. a hand-rolled xorshift/splitmix seeded with
`0xF10WER`-style constant; do NOT use a thread RNG), and `k` is a gain chosen so genome values are well spread in
roughly `[0.05, 0.95]` over typical sentences (calibrate empirically with a handful of sample sentences and
document the chosen `k`). Quantise/round to 4 decimals before storing. Only the genome (and optionally the raw
embedding blob for future use) is stored/sent; the embedding itself is not sent to clients.

Genome index meanings (shared by backend docs and frontend renderer; the renderer is free to combine them
but each index must drive at least one visible trait):

| idx | trait            | idx | trait              |
|-----|------------------|-----|--------------------|
| 0   | hue offset       | 8   | leaf count         |
| 1   | saturation/lightness shift | 9 | leaf size    |
| 2   | petal/blade count| 10  | centre/bulb size   |
| 3   | petal length     | 11  | droop / lean       |
| 4   | petal width      | 12  | spikiness/jaggedness|
| 5   | petal roundness  | 13  | layers/ruffles     |
| 6   | stem height      | 14  | wobble/asymmetry   |
| 7   | stem curvature   | 15  | accent detail (spots, thorns, seed-coat pattern) |

Kind decides the *archetype*: flowers = petalled blooms in warm/cheerful palettes; weeds = scraggly, spiky,
droopy, murky-green/brown/purple-ish palettes with thorns/jagged leaves; seeds = a glowing/sparkly seed
(or a sprouting seedling with a lightbulb-ish shine) — a "great idea". Genome varies the look within the archetype.

## HTTP API

All JSON. Errors: `{ "error": "message" }` with a sensible status code.

- `GET /api/health` → `{ "ok": true, "embedder": "<model name or fallback name>" }`
- `GET /api/rooms/:room` → `RoomState` (below) without peers (HTTP has no presence). 404 never — lazily created empty room.
- `GET /api/rooms/:room/export.md` → `text/markdown` retro summary: three sections (🌸 Flowers, 🌱 Weeds, 💡 Seeds), each plant as a bullet sorted by waters desc then time, with author and water count.

## WebSocket protocol

Endpoint: `GET /ws/:room?name=<urlencoded display name, 1..24 chars>&uid=<browser uid>` (upgrade). `uid` is 16..64 chars of
`[A-Za-z0-9-]`; optional (a missing one gets a one-off identity), but a malformed one is a 400. The handshake is refused with 403
if it carries an `Origin` that is neither same-origin (authority == `Host`) nor listed in `FLOWERPOT_ALLOWED_ORIGINS`;
requests without `Origin` (non-browser clients) are allowed. Messages are JSON text frames,
tagged by field `"t"`. Unknown / malformed client messages are ignored (never crash the connection).
Client coordinates are **normalised to the pot scene** (`x,y ∈ [0,1]`, scene is a fixed 16:10 box, scaled by the client)
so cursors line up on any screen size.

### Types

```ts
type Kind = "flower" | "weed" | "seed";
interface Peer   { id: string; name: string; color: string /* #rrggbb */ }
interface Plant {
  id: string;            // uuid
  kind: Kind;
  text: string;          // 1..280 chars, trimmed
  author: { name: string; color: string };
  genome: number[];      // length 16, each in [0,1]
  slot: number;          // 0-based, monotonically increasing per room; client lays plants out by slot
  waters: number;
  createdAt: number;     // unix ms
  authorTag: string;     // pseudonymous author id: equals you.tag for your own notes ("" for legacy notes)
}
interface RoomMeta { locked: boolean; focus: string | null /* plant id */; owners: string[]; done: string[] } // peer ids of *connected* owner / done peers
interface RoomState { room: string; plants: Plant[] }   // ordered by slot
```

### Server → client

```ts
{ t: "welcome", you: Peer & { tag: string }, peers: (Peer & { x: number; y: number })[], plants: Plant[], room: RoomMeta, waterUsed: number }
{ t: "room", room: RoomMeta }                                  // lock / focus / owner / done changed (also on join & leave)
{ t: "budget", used: number }                                  // to the waterer only: waters spent so far
{ t: "peer_join",  peer: Peer }
{ t: "peer_leave", id: string }
{ t: "cursor",   id: string, x: number, y: number }          // relayed from other peers (never echoed to sender)
{ t: "typing",   id: string, kind: Kind | null }              // peer started/stopped composing a note (null = stopped)
{ t: "plant_added",   plant: Plant }                          // broadcast to ALL peers incl. author
{ t: "plant_watered", id: string, waters: number, by: string /* peer id */ }
{ t: "plant_updated", plant: Plant }                           // edited: new text/kind/genome, waters reset to 0, same slot
{ t: "plant_removed", id: string }
{ t: "reaction", id: string, icon: string, x: number, y: number }   // transient, relayed to ALL incl. sender
{ t: "error", message: string }                               // e.g. rate limit / validation; connection stays open
```

### Client → server

```ts
{ t: "cursor", x: number, y: number }          // clamp to [0,1]; server may throttle relays (~30/s per peer)
{ t: "typing", kind: Kind | null }
{ t: "add_plant", kind: Kind, text: string }   // server validates, embeds, persists, broadcasts plant_added
{ t: "water", id: string }              // only while locked; not your own note; at most (#plants) in total
{ t: "edit_plant", id: string, kind: Kind, text: string }   // author only, unlocked
{ t: "remove_plant", id: string }                            // author (unlocked) or owner (any time)
{ t: "done", done: boolean }
{ t: "lock", locked: boolean }          // owner only
{ t: "focus", id: string | null }       // owner only: spotlight a plant for everyone
{ t: "transfer_owner", to: string }     // owner only: peer id of a connected peer
{ t: "reaction", icon: string, x: number, y: number }    // icon from the allow-list: "laugh" | "heart" | "thumbs-up" (else ignored); drawn as outline doodles client side
```

Presence is in-memory only. Room broadcast uses per-room tokio broadcast channels (or equivalent).
Limits: text ≤ 280 chars, ≤ 3 `add_plant` per 10 s per connection, ≤ 20 `water` per 10 s, ≤ 30 done/lock/focus/transfer per 10 s, ≤ 10 edit/remove per 10 s, max 64 peers per room, max 500 plants per room.
Embedding runs off the async executor (spawn_blocking). The embedder is loaded once at startup and shared.

## SQLite

File path from `FLOWERPOT_DB` (default `./flowerpot.db`). Tables (suggested):
`rooms(slug PK, created_at, owner_uid, locked)`, `plants(id PK, room, slot, kind, text, author_name, author_color, genome BLOB/JSON, waters, created_at, author_uid)`,
`water_log(room, uid, plant_id, created_at)` (the per-person budget), with an index on `(room, slot)`. Migrations run at startup (idempotent). WAL mode.

## Frontend modules & ownership

- `frontend/src/plants/**` — procedural SVG plant renderers. Public API (stable contract):
  ```ts
  export function PlantArt(props: { kind: Kind; genome: number[]; size?: number /* px height, default 160 */; growth?: number /* 0..1 animation progress, default 1 */; seed?: string /* stable id for per-plant jitter */; className?: string }): JSX.Element
  export function plantBounds(kind: Kind, genome: number[]): { width: number; height: number } // aspect info for layout
  ```
  Pure functions of `(kind, genome)`; deterministic; no Math.random at render time.
  `growth` 0→1 drives a CSS/SVG-friendly grow-in (stem rises, then bloom pops). Also `plants/Gallery.tsx` dev page (route `#/gallery`) showing a grid of ~60 sample genomes per kind.
- Everything else (`App`, ws client hook, cursors, pot scene, note composer, plant tooltip/popover, export button, theming/CSS) belongs to the app shell.
- `frontend/src/protocol.ts` — the TS types above (shell owns it; plants module imports `Kind` from it).

## Visual style

"Doodly": flat fills (no gradients/shadows except tiny flat offset shadows), **thick dark outlines** (~3–4px at 1x,
`stroke-linecap/linejoin: round`), slightly wobbly hand-drawn feel (SVG `feTurbulence` + `feDisplacementMap` filter with
a very low scale, applied sparingly and cheaply, and/or hand-jittered paths), warm off-white paper background,
chunky playful rounded font (self-hosted or system fallback stack; no external font CDN), bouncy easing on animations.
Plants pop out of the pot with squash & stretch. Cursors are cute: coloured hand-drawn arrow with a name tag, smooth-interpolated.
Respect `prefers-reduced-motion`.
