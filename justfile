# Flowerpot tasks. Run `just` to list them.
# Needs cargo + node on PATH: `direnv allow` (see .envrc) or `nix develop`, or one-off: `nix develop -c just <task>`.
# Overrides, e.g.:  PORT=4000 just run      EMBEDDER=hash just dev-backend

set shell := ["sh", "-cu"]

port     := env("PORT", "3001")
embedder := env("EMBEDDER", "auto")   # auto | minilm | hash

_default:
    @just --list --unsorted

# npm install in frontend/ (once)
install:
    cd frontend && npm install

# backend on 127.0.0.1:$PORT (terminal 1)
dev-backend:
    cd backend && FLOWERPOT_ADDR=127.0.0.1:{{port}} FLOWERPOT_EMBEDDER={{embedder}} cargo run --release

# Vite on :5173, proxies /api and /ws to the backend (terminal 2)
dev-frontend:
    cd frontend && npm run dev

# frontend -> frontend/dist, backend -> backend/target/release/flowerpot-backend
build:
    cd frontend && npm run build
    cd backend && cargo build --release

# production: one process serves the API, the WebSocket and the built frontend
run: build
    cd backend && FLOWERPOT_ADDR=0.0.0.0:{{port}} FLOWERPOT_EMBEDDER={{embedder}} FLOWERPOT_STATIC_DIR=../frontend/dist ./target/release/flowerpot-backend

typecheck:
    cd frontend && npm run typecheck

lint:
    cd frontend && npm run lint
    cd backend && cargo clippy --all-targets -- -D warnings

test-backend:
    cd backend && cargo test

# everything: cargo test, clippy, eslint, tsc, plant renderer tests
test: test-backend lint typecheck
    cd frontend && npx tsx src/plants/plants.test.tsx

# protocol / limits / persistence suite against a freshly started release backend (it spawns and restarts it)
e2e: build
    node scripts/e2e.mjs

clean:
    rm -rf frontend/dist backend/target
