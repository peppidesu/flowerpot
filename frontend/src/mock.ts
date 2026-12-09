// DEV-ONLY mock session (`?mock` or `?mock=60`): fakes a couple of peers and plants
// so the UI can be exercised without the backend. Imported dynamically behind
// `import.meta.env.DEV`, so it is tree-shaken out of production builds.
import { REACTIONS } from "./protocol";
import type { ClientMsg, Kind, Peer, Plant, RoomMeta, ServerMsg, You } from "./protocol";
import { hash01 } from "./util";

const TEXTS: Record<Kind, string[]> = {
  flower: [
    "Great pairing session on the billing bug",
    "Deploy went smoothly for once!",
    "Priya's onboarding doc saved me hours",
    "We shipped the redesign on time",
    "Standups were short and useful",
    "Customer sent a lovely thank-you note",
  ],
  weed: [
    "Flaky CI is eating our afternoons",
    "Too many meetings on Thursdays",
    "Unclear ownership of the alerts rota",
    "Staging env was down for two days",
    "Tickets arrive without acceptance criteria",
  ],
  seed: [
    "Try a weekly demo-and-tell for the whole company",
    "Auto-generate release notes from PR titles",
    "Pair-rotation roulette every Friday",
    "A shared bug-bash day each quarter",
  ],
};

const COLORS = ["#ff7a6b", "#6c8cff", "#3bb98d", "#e6a700", "#b46be0"];

export function fakeGenome(seed: string): number[] {
  return Array.from({ length: 16 }, (_, i) => Math.round((0.05 + 0.9 * hash01(`${seed}:${i}`)) * 10000) / 10000);
}

export interface MockOpts {
  name: string;
  plants: number;
  deliver: (msg: ServerMsg) => void;
}

export function startMock({ name, plants: count, deliver }: MockOpts): { send: (m: ClientMsg) => void; stop: () => void } {
  const you: You = { id: "me", name, color: "#ff9f1c", tag: "mock-me" };
  const meta: RoomMeta = { locked: false, focus: null, owners: ["me"], done: ["p2"] };
  let used = 0;
  const pushMeta = () => deliver({ t: "room", room: { ...meta, done: [...meta.done], owners: [...meta.owners] } });
  const others: Peer[] = [
    { id: "p1", name: "Sam", color: COLORS[0] },
    { id: "p2", name: "Priya", color: COLORS[1] },
    { id: "p3", name: "Lee", color: COLORS[2] },
  ];
  let slot = 0;
  const initialPlants = new Map<string, Plant>(); // every live plant, so edits and removals can find them
  const makePlant = (kind: Kind, text: string, by: Peer): Plant => {
    const id = `mock-${slot}`;
    const plant: Plant = {
      id,
      kind,
      text,
      author: { name: by.name, color: by.color },
      genome: fakeGenome(id + text),
      slot: slot++,
      waters: Math.floor(hash01(id) * 4),
      createdAt: Date.now() - (count - slot) * 60000,
      authorTag: by.id === "me" ? "mock-me" : `mock-${by.id}`,
    };
    initialPlants.set(id, plant);
    return plant;
  };

  const initial: Plant[] = [];
  for (let i = 0; i < count; i++) {
    const r = hash01(`k${i}`);
    const kind: Kind = r < 0.5 ? "flower" : r < 0.8 ? "weed" : "seed";
    const list = TEXTS[kind];
    initial.push(makePlant(kind, `${list[i % list.length]}${i >= list.length ? ` (#${i})` : ""}`, others[i % others.length]));
  }

  const waters = new Map(initial.map((p) => [p.id, p.waters]));
  const timers: number[] = [];
  const t0 = performance.now();

  const boot = window.setTimeout(() => {
    deliver({
      t: "welcome",
      you,
      peers: others.slice(0, 2).map((p, i) => ({ ...p, x: 0.3 + i * 0.3, y: 0.5 })),
      plants: initial,
      room: meta,
      waterUsed: 0,
    });
  }, 80);
  timers.push(boot);

  // wandering cursors for Sam & Priya (Lee joins later)
  timers.push(
    window.setInterval(() => {
      const t = (performance.now() - t0) / 1000;
      others.slice(0, 2).forEach((p, i) => {
        deliver({
          t: "cursor",
          id: p.id,
          x: 0.5 + 0.38 * Math.sin(t * (0.5 + i * 0.23) + i * 2),
          y: 0.5 + 0.3 * Math.sin(t * (0.7 + i * 0.31) + i),
        });
      });
      // Priya goes idle for a while to exercise the fade-out
    }, 33),
  );

  timers.push(window.setTimeout(() => deliver({ t: "peer_join", peer: others[2] }), 2500));
  timers.push(window.setTimeout(() => deliver({ t: "typing", id: "p1", kind: "weed" }), 3500));
  timers.push(
    window.setTimeout(() => {
      deliver({ t: "typing", id: "p1", kind: null });
      const p = makePlant("weed", "Dependencies are a jungle", others[0]);
      waters.set(p.id, 0);
      deliver({ t: "plant_added", plant: p });
    }, 9000),
  );
  timers.push(
    window.setInterval(() => {
      deliver({ t: "reaction", id: "p2", icon: REACTIONS[Math.floor(Math.random() * REACTIONS.length)], x: 0.3 + Math.random() * 0.4, y: 0.4 + Math.random() * 0.3 });
    }, 6000),
  );

  const send = (m: ClientMsg) => {
    if (m.t === "add_plant") {
      window.setTimeout(() => {
        const p = makePlant(m.kind, m.text.trim(), you);
        waters.set(p.id, 0);
        deliver({ t: "plant_added", plant: p });
      }, 150);
    } else if (m.t === "water") {
      if (!meta.locked) return deliver({ t: "error", message: "watering opens once the owner locks the board" });
      if (used >= waters.size) return deliver({ t: "error", message: "your watering can is empty" });
      const w = (waters.get(m.id) ?? 0) + 1;
      waters.set(m.id, w);
      used += 1;
      deliver({ t: "plant_watered", id: m.id, waters: w, by: you.id });
      deliver({ t: "budget", used });
    } else if (m.t === "edit_plant") {
      if (meta.locked) return deliver({ t: "error", message: "the board is locked: notes can't be edited" });
      const old = initialPlants.get(m.id);
      if (!old) return;
      const next = { ...old, kind: m.kind, text: m.text.trim(), genome: fakeGenome(m.id + m.text), waters: 0 };
      initialPlants.set(m.id, next);
      waters.set(m.id, 0);
      deliver({ t: "plant_updated", plant: next });
    } else if (m.t === "remove_plant") {
      if (!initialPlants.delete(m.id)) return;
      waters.delete(m.id);
      deliver({ t: "plant_removed", id: m.id });
    } else if (m.t === "done") {
      meta.done = m.done ? [...meta.done.filter((d) => d !== "me"), "me"] : meta.done.filter((d) => d !== "me");
      pushMeta();
    } else if (m.t === "lock") {
      meta.locked = m.locked;
      if (!m.locked) meta.focus = null;
      pushMeta();
    } else if (m.t === "focus") {
      meta.focus = m.id;
      pushMeta();
    } else if (m.t === "transfer_owner") {
      meta.owners = [m.to];
      pushMeta();
    } else if (m.t === "reaction") {
      deliver({ t: "reaction", id: you.id, icon: m.icon, x: m.x, y: m.y });
    }
  };

  return {
    send,
    stop: () => timers.forEach((t) => (window.clearTimeout(t), window.clearInterval(t))),
  };
}
