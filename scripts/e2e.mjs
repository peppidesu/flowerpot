#!/usr/bin/env node
// End-to-end protocol check against the real backend (no dependencies, Node >= 22).
//
//   node scripts/e2e.mjs                 # spawns backend/target/release/flowerpot-backend itself
//   BASE=http://127.0.0.1:3001 node scripts/e2e.mjs --external   # use an already running server (no restart test)
//
// Env: FLOWERPOT_BIN (binary path), FLOWERPOT_EMBEDDER (default auto), PORT (default: random free).
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = process.env.FLOWERPOT_BIN || join(ROOT, "backend/target/release/flowerpot-backend");
const external = process.argv.includes("--external");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ok   " + m); } else { fail++; console.log("  FAIL " + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
}

let proc = null, base = process.env.BASE;
async function startServer(port, db) {
  proc = spawn(BIN, [], {
    env: { ...process.env, FLOWERPOT_ADDR: `127.0.0.1:${port}`, FLOWERPOT_DB: db, RUST_LOG: "warn",
      FLOWERPOT_STATIC_DIR: join(ROOT, "frontend/dist") },
    stdio: ["ignore", "inherit", "inherit"],
  });
  base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 300; i++) {
    try { const r = await fetch(base + "/api/health"); if (r.ok) return await r.json(); } catch {}
    await sleep(200);
  }
  throw new Error("server did not start");
}
async function stopServer() {
  if (!proc) return;
  const p = proc; proc = null;
  const done = new Promise((r) => p.once("exit", (code, sig) => r({ code, sig })));
  p.kill("SIGTERM");
  return done;
}

class Client {
  constructor(room, name, uid) { this.room = room; this.name = name; this.uid = uid; this.msgs = []; this.closed = false; this.waiters = []; }
  async open() {
    const wsBase = base.replace(/^http/, "ws");
    this.ws = new WebSocket(`${wsBase}/ws/${this.room}?name=${encodeURIComponent(this.name)}${this.uid ? `&uid=${this.uid}` : ""}`);
    this.ws.onmessage = (e) => {
      const m = JSON.parse(e.data); this.msgs.push(m);
      this.waiters = this.waiters.filter((w) => !w(m));
    };
    this.ws.onclose = () => { this.closed = true; };
    await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = () => rej(new Error("ws error")); });
    this.welcome = await this.next((m) => m.t === "welcome");
    return this;
  }
  send(o) { this.ws.send(typeof o === "string" ? o : JSON.stringify(o)); }
  next(pred, ms = 15000) {
    const found = this.msgs.find(pred);
    if (found) { this.msgs.splice(this.msgs.indexOf(found), 1); return Promise.resolve(found); }
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error("timeout waiting for message")), ms);
      this.waiters.push((m) => { if (pred(m)) { clearTimeout(t); this.msgs.splice(this.msgs.indexOf(m), 1); res(m); return true; } return false; });
    });
  }
  async none(pred, ms = 400) { await sleep(ms); return !this.msgs.some(pred); }
  close() { this.ws.close(); }
}

const isGenome = (g) => Array.isArray(g) && g.length === 16 && g.every((x) => typeof x === "number" && x >= 0 && x <= 1);
const dist = (a, b) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0));
const isHex = (c) => /^#[0-9a-fA-F]{6}$/.test(c);

async function main() {
  const dbdir = mkdtempSync(join(tmpdir(), "fp-e2e-"));
  const db = join(dbdir, "e2e.db");
  if (!external) {
    if (!existsSync(BIN)) throw new Error("backend binary missing: " + BIN + " (cargo build --release)");
    const port = Number(process.env.PORT) || (await freePort());
    await startServer(port, db);
  } else if (!base) throw new Error("--external needs BASE");
  const room = "e2e-" + Math.random().toString(36).slice(2, 8);
  console.log("server:", base, "room:", room);

  console.log("\n[1] HTTP");
  const health = await (await fetch(base + "/api/health")).json();
  console.log("  health:", JSON.stringify(health));
  ok(health.ok === true && typeof health.embedder === "string", "GET /api/health");
  const empty = await (await fetch(`${base}/api/rooms/${room}`)).json();
  ok(empty.room === room && Array.isArray(empty.plants) && empty.plants.length === 0, "GET /api/rooms/:room lazily empty");
  ok((await fetch(`${base}/api/rooms/BAD_SLUG!`)).status === 400, "bad slug -> 400");
  ok((await fetch(`${base}/api/nope`)).status === 404, "unknown /api path -> 404");

  console.log("\n[2] presence + welcome + cursors");
  const A = await new Client(room, "Alice").open();
  ok(A.welcome.you && isHex(A.welcome.you.color) && A.welcome.you.name === "Alice" && typeof A.welcome.you.id === "string", "welcome.you has id/name/#rrggbb colour");
  ok(Array.isArray(A.welcome.peers) && A.welcome.peers.length === 0 && Array.isArray(A.welcome.plants), "A welcome: no peers, plants[]");
  const B = await new Client(room, "Bob").open();
  const C = await new Client(room, "Carol").open();
  ok(B.welcome.peers.length === 1 && B.welcome.peers[0].id === A.welcome.you.id && typeof B.welcome.peers[0].x === "number", "B welcome lists A with x,y");
  const pj = await A.next((m) => m.t === "peer_join" && m.peer.name === "Bob");
  ok(pj.peer.id === B.welcome.you.id && isHex(pj.peer.color), "A got peer_join for Bob");
  const colors = new Set([A, B, C].map((c) => c.welcome.you.color));
  ok(colors.size === 3, "three distinct colours: " + [...colors].join(" "));

  A.send({ t: "cursor", x: 0.25, y: 0.75 });
  const cur = await B.next((m) => m.t === "cursor" && m.id === A.welcome.you.id);
  ok(cur.x === 0.25 && cur.y === 0.75, "cursor relayed to B");
  await C.next((m) => m.t === "cursor");
  ok(true, "cursor relayed to C");
  ok(await A.none((m) => m.t === "cursor"), "cursor never echoed to sender");
  A.send({ t: "cursor", x: 9, y: -3 });
  await sleep(120);
  A.send({ t: "cursor", x: 9, y: -3 });
  let clamped; { const t0 = Date.now(); while (Date.now() - t0 < 2000) { clamped = B.msgs.filter((m) => m.t === "cursor").pop(); if (clamped && clamped.x === 1 && clamped.y === 0) break; await sleep(50); } }
  ok(clamped && clamped.x === 1 && clamped.y === 0, "out-of-range cursor clamped to [0,1] -> (1,0)");

  A.send({ t: "typing", kind: "weed" });
  const ty = await B.next((m) => m.t === "typing" && m.kind === "weed");
  ok(ty.id === A.welcome.you.id, "typing relayed");
  A.send({ t: "typing", kind: null });
  ok((await B.next((m) => m.t === "typing" && m.kind === null)).id === A.welcome.you.id, "typing null relayed");

  console.log("\n[3] add_plant with very different sentences");
  const notes = [
    ["flower", "Great teamwork on the release!"],
    ["weed", "The deploy pipeline is flaky and slow"],
    ["seed", "We should pair-program with customers"],
  ];
  const plants = [];
  for (const [kind, text] of notes) {
    A.send({ t: "add_plant", kind, text });
    const [pa, pb, pc] = await Promise.all([A, B, C].map((c) => c.next((m) => m.t === "plant_added" && m.plant.text === text)));
    plants.push(pa.plant);
    ok(pb.plant.id === pa.plant.id && pc.plant.id === pa.plant.id, `plant_added to all peers incl. author: "${text}"`);
    const p = pa.plant;
    ok(p.kind === kind && p.text === text && p.waters === 0 && isGenome(p.genome) && Number.isInteger(p.slot) && typeof p.createdAt === "number" &&
      p.author.name === "Alice" && isHex(p.author.color) && /^[0-9a-f-]{36}$/.test(p.id), "  plant shape valid (uuid, genome[16] in [0,1], slot, author)");
    console.log(`  genome ${kind.padEnd(6)} ${p.slot}: [${p.genome.map((x) => x.toFixed(2)).join(" ")}]`);
    await sleep(50);
  }
  ok(plants.map((p) => p.slot).join() === "0,1,2", "slots 0,1,2 monotonic");
  // Near-duplicate of note 0 should be closer than the unrelated notes.
  // (A hit its 3-per-10s budget; use Bob for the paraphrase)
  B.send({ t: "add_plant", kind: "flower", text: "Awesome teamwork shipping the release!" });
  const sim = (await A.next((m) => m.t === "plant_added" && m.plant.text.startsWith("Awesome"))).plant;
  const dSim = dist(sim.genome, plants[0].genome), dFar = Math.min(dist(sim.genome, plants[1].genome), dist(sim.genome, plants[2].genome));
  console.log(`  genome distance paraphrase=${dSim.toFixed(3)} vs nearest-unrelated=${dFar.toFixed(3)}`);
  ok(dSim < dFar, "paraphrase has closer genome than unrelated notes");
  const pairs = [[0, 1], [0, 2], [1, 2]].map(([i, j]) => dist(plants[i].genome, plants[j].genome));
  console.log("  pairwise genome distances (unrelated):", pairs.map((d) => d.toFixed(3)).join(" "));
  ok(pairs.every((d) => d > 0.2), "unrelated notes yield clearly distinct genomes (> 0.2)");
  const maxSlot = sim.slot;

  console.log("\n[4] reaction");
  A.send({ t: "reaction", icon: "heart", x: 0.4, y: 0.6 });
  const rA = await A.next((m) => m.t === "reaction"); const rB = await B.next((m) => m.t === "reaction");
  ok(rA.icon === "heart" && rA.x === 0.4 && rB.id === A.welcome.you.id, "reaction relayed to all incl. sender");
  A.send({ t: "reaction", icon: "poop", x: 0.4, y: 0.6 });
  ok(await B.none((m) => m.t === "reaction" && m.icon === "poop"), "icon outside allow-list ignored");

  console.log("\n[5] invalid / oversized / malformed input (socket must stay open)");
  const errOf = async (c, msg, label) => {
    c.msgs = c.msgs.filter((m) => m.t !== "error");
    c.send(msg);
    const e = await c.next((m) => m.t === "error", 3000).catch(() => null);
    ok(e && typeof e.message === "string" && !c.closed, `${label} -> error message${e ? ` ("${e.message}")` : ""}, socket open`);
  };
  await errOf(B, { t: "add_plant", kind: "flower", text: "x".repeat(281) }, "281-char text");
  await errOf(B, { t: "add_plant", kind: "flower", text: "    " }, "blank text");
  // malformed/unknown: ignored silently, still alive
  for (const junk of ["not json {", '{"t":"bogus"}', '{"t":"add_plant","kind":"tree","text":"hi"}', '{"t":"cursor","x":"a"}', "[]", "null", '{"t":"water"}']) B.send(junk);
  B.send({ t: "typing", kind: "flower" });
  const stillAlive = await A.next((m) => m.t === "typing" && m.id === B.welcome.you.id && m.kind === "flower", 3000).catch(() => null);
  ok(!!stillAlive && !B.closed, "malformed/unknown messages ignored; connection still relays afterwards");
  // Bob has made 0 successful plants so far -> 3 allowed, 4th limited.
  const lim = new Client(room, "Limiter"); await lim.open();
  for (let i = 0; i < 3; i++) lim.send({ t: "add_plant", kind: "seed", text: `rate limit probe number ${i} about coffee` });
  for (let i = 0; i < 3; i++) await lim.next((m) => m.t === "plant_added", 10000);
  ok(true, "3 add_plant within 10s accepted");
  await errOf(lim, { t: "add_plant", kind: "seed", text: "fourth plant in ten seconds" }, "4th add_plant within 10s (rate limit)");

  console.log("\n[5b] owner / done / lock / spotlight / water budget");
  const aId = A.welcome.you.id, bId = B.welcome.you.id;
  ok(A.welcome.room.owners.length === 1 && A.welcome.room.owners[0] === aId && B.welcome.room.owners[0] === aId, "first joiner is the owner");
  ok(A.welcome.room.locked === false && A.welcome.waterUsed === 0 && typeof A.welcome.you.tag === "string", "welcome has room meta, waterUsed and you.tag");
  ok(plants.every((p) => p.authorTag === A.welcome.you.tag), "own notes carry my author tag");
  B.send({ t: "done", done: true });
  ok(!!(await A.next((m) => m.t === "room" && m.room.done.includes(bId))), "done relayed to everyone");
  await errOf(B, { t: "lock", locked: true }, "non-owner lock");
  await errOf(B, { t: "focus", id: plants[0].id }, "non-owner focus");
  await errOf(B, { t: "water", id: plants[0].id }, "water before the board is locked");
  A.send({ t: "lock", locked: true });
  ok(!!(await B.next((m) => m.t === "room" && m.room.locked === true)), "lock broadcast to everyone");
  await errOf(B, { t: "add_plant", kind: "weed", text: "too late for this one" }, "add_plant while locked");
  B.send({ t: "water", id: plants[0].id });
  const w = await A.next((m) => m.t === "plant_watered");
  ok(w.id === plants[0].id && w.waters === 1 && w.by === bId, "plant_watered {id,waters:1,by}");
  ok((await B.next((m) => m.t === "budget")).used === 1, "waterer gets budget {used:1}");
  B.send({ t: "water", id: plants[0].id });
  ok((await A.next((m) => m.t === "plant_watered" && m.waters === 2)).waters === 2, "stacking: second water on the same plant");
  await errOf(A, { t: "water", id: plants[0].id }, "watering your own note");
  await errOf(B, { t: "water", id: "00000000-0000-0000-0000-000000000000" }, "water on unknown id");
  // budget = number of plants (7): "lim" spends exactly 7 on A's weed, the 8th is refused
  const budget = 3 + 1 + 3;
  for (let i = 0; i < budget; i++) lim.send({ t: "water", id: plants[1].id });
  for (let i = 0; i < budget; i++) await lim.next((m) => m.t === "budget" && m.used === i + 1, 5000);
  ok(true, `budget: ${budget} waters accepted (one per plant)`);
  await errOf(lim, { t: "water", id: plants[1].id }, `water #${budget + 1} (budget spent)`);
  A.send({ t: "focus", id: plants[0].id });
  ok(!!(await C.next((m) => m.t === "room" && m.room.focus === plants[0].id)), "spotlight reaches everyone");
  A.send({ t: "transfer_owner", to: bId });
  ok(!!(await C.next((m) => m.t === "room" && m.room.owners[0] === bId)), "ownership handed to Bob");
  await errOf(A, { t: "lock", locked: false }, "former owner lock");
  B.send({ t: "lock", locked: false });
  ok(!!(await A.next((m) => m.t === "room" && m.room.locked === false && m.room.focus === null)), "unlock by the new owner also clears the spotlight");
  ok(!A.closed && !B.closed && !C.closed, "other sockets still open");

  console.log("\n[6] leave");
  lim.close();
  const pl = await A.next((m) => m.t === "peer_leave" && m.id === lim.welcome.you.id);
  ok(!!pl, "peer_leave on close");

  console.log("\n[7] joiner sees existing plants in welcome");
  const D = await new Client(room, "Dave").open();
  const total = 3 + 1 + 3;
  ok(D.welcome.plants.length === total, `welcome.plants has ${D.welcome.plants.length}/${total} plants`);
  ok(D.welcome.plants.every((p, i, a) => i === 0 || a[i - 1].slot < p.slot), "welcome.plants ordered by slot");
  ok(D.welcome.plants.find((p) => p.id === plants[0].id).waters === 2, "waters count visible to joiner");
  ok(D.welcome.room.owners.length === 1 && D.welcome.room.owners[0] === B.welcome.you.id && D.welcome.room.locked === false, "joiner sees Bob as owner, board open");
  ok(D.welcome.plants.every((p) => p.authorTag !== D.welcome.you.tag), "joiner owns none of the notes");
  D.close();

  console.log("\n[8] export.md + REST state");
  const md = await (await fetch(`${base}/api/rooms/${room}/export.md`)).text();
  ok(/Flowers/.test(md) && /Weeds/.test(md) && /Seeds/.test(md) && md.includes("Great teamwork on the release!"), "export.md has sections and notes");
  ok(md.indexOf("Great teamwork") < md.indexOf("Awesome teamwork") , "export sorted by waters desc (2 waters first)");
  console.log(md.split("\n").map((l) => "    | " + l).join("\n"));
  const rs = await (await fetch(`${base}/api/rooms/${room}`)).json();
  ok(rs.plants.length === total, "REST RoomState has all plants");

  // author tags are keyed per server process (they change on restart, together with `you.tag`): not compared
  const stable = (plants) => JSON.stringify(plants.map(({ authorTag, ...rest }) => rest));
  const before = stable(rs.plants);
  A.close(); B.close(); C.close();
  await sleep(300);

  if (!external) {
    console.log("\n[9] persistence across backend restart");
    const port = Number(new URL(base).port);
    const r = await stopServer();
    ok(r.code === 0 || r.sig === "SIGTERM", `backend stopped (exit ${r.code} ${r.sig ?? ""})`);
    await startServer(port, db);
    const after = await (await fetch(`${base}/api/rooms/${room}`)).json();
    ok(stable(after.plants) === before, "plants (text, genome, waters, slots) identical after restart");
    const E = await new Client(room, "Eve").open();
    ok(E.welcome.plants.length === total, "welcome after restart has all plants");
    ok(E.welcome.room.owners.length === 0, "ownership persisted by uid: a new visitor is not made owner");
    E.send({ t: "add_plant", kind: "flower", text: "Post-restart plant" });
    const np = (await E.next((m) => m.t === "plant_added")).plant;
    ok(np.slot === maxSlot + 4, `slot numbering continues (${np.slot}, expected ${maxSlot + 4})`);
    E.close();
    await sleep(200);
    await stopServer();
  }
  rmSync(dbdir, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (e) => { console.error("FATAL", e); await stopServer(); process.exit(2); });
