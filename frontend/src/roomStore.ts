import type { Kind, Peer, Plant, ReactionIcon, RoomMeta, ServerMsg, You } from "./protocol";

/* ------------------------------------------------------------------ */
/* Mutable cursor store: high-frequency data kept OUT of React state.  */
/* ------------------------------------------------------------------ */

export interface CursorPos { x: number; y: number; at: number }

export class CursorStore {
  readonly pos = new Map<string, CursorPos>();
  private subs = new Set<(now: number, dt: number) => void>();
  private raf = 0;
  private last = 0;

  set(id: string, x: number, y: number): void {
    this.pos.set(id, { x, y, at: performance.now() });
  }
  delete(id: string): void {
    this.pos.delete(id);
  }
  clear(): void {
    this.pos.clear();
  }

  /** Subscribe to a shared rAF loop (runs only while somebody is subscribed). */
  onFrame(cb: (now: number, dt: number) => void): () => void {
    this.subs.add(cb);
    if (this.subs.size === 1) {
      this.last = performance.now();
      const loop = (now: number) => {
        const dt = Math.min(0.1, (now - this.last) / 1000);
        this.last = now;
        for (const s of this.subs) s(now, dt);
        this.raf = requestAnimationFrame(loop);
      };
      this.raf = requestAnimationFrame(loop);
    }
    return () => {
      this.subs.delete(cb);
      if (this.subs.size === 0) cancelAnimationFrame(this.raf);
    };
  }
}

/* ------------------------------------------------------------------ */
/* Low-frequency room state (reducer)                                  */
/* ------------------------------------------------------------------ */

export type Status = "connecting" | "open" | "reconnecting";

export interface ClientPlant extends Plant {
  /** arrived live via plant_added: play the grow-in animation */
  fresh: boolean;
  /** incremented on each water: restarts the rain animation */
  rain: number;
}
export interface PeerState extends Peer { typing: Kind | null }
export interface ReactionFx { key: number; icon: ReactionIcon; x: number; y: number; by: string }

export interface RoomView {
  status: Status;
  you: You | null;
  meta: RoomMeta;
  /** waters I have spent in this room (budget = number of plants) */
  waterUsed: number;
  peers: PeerState[];
  plants: ClientPlant[];
  reactions: ReactionFx[];
  toast: { key: number; text: string } | null;
  seq: number;
}

export const initialView: RoomView = {
  status: "connecting",
  you: null,
  meta: { locked: false, focus: null, owners: [], done: [] },
  waterUsed: 0,
  peers: [],
  plants: [],
  reactions: [],
  toast: null,
  seq: 0,
};

export type Action =
  | { type: "status"; status: Status }
  | { type: "msg"; msg: ServerMsg }
  | { type: "localWater"; id: string }
  | { type: "reactionDone"; key: number }
  | { type: "toast"; text: string }
  | { type: "toastDone"; key: number };

const toClient = (p: Plant, fresh: boolean): ClientPlant => ({ ...p, fresh, rain: 0 });

export function reducer(s: RoomView, a: Action): RoomView {
  switch (a.type) {
    case "status":
      return s.status === a.status ? s : { ...s, status: a.status };
    case "localWater":
      // Instant feedback is the rain animation only. The count comes from the server's plant_watered
      // (sent to everyone, including us), so a rejected or unsent water never makes counts diverge.
      return { ...s, plants: s.plants.map((p) => (p.id === a.id ? { ...p, rain: p.rain + 1 } : p)) };
    case "reactionDone":
      return { ...s, reactions: s.reactions.filter((r) => r.key !== a.key) };
    case "toast":
      return { ...s, toast: { key: s.seq + 1, text: a.text }, seq: s.seq + 1 };
    case "toastDone":
      return s.toast?.key === a.key ? { ...s, toast: null } : s;
    case "msg":
      return onMessage(s, a.msg);
  }
}

function onMessage(s: RoomView, m: ServerMsg): RoomView {
  switch (m.t) {
    case "welcome":
      return {
        ...s,
        status: "open",
        you: m.you,
        meta: m.room,
        waterUsed: m.waterUsed,
        peers: m.peers.filter((p) => p.id !== m.you.id).map((p) => ({ id: p.id, name: p.name, color: p.color, typing: null })),
        plants: [...m.plants].sort((a, b) => a.slot - b.slot).map((p) => toClient(p, false)),
      };
    case "peer_join":
      if (m.peer.id === s.you?.id || s.peers.some((p) => p.id === m.peer.id)) return s;
      return { ...s, peers: [...s.peers, { ...m.peer, typing: null }] };
    case "peer_leave":
      return { ...s, peers: s.peers.filter((p) => p.id !== m.id) };
    case "typing":
      return { ...s, peers: s.peers.map((p) => (p.id === m.id ? { ...p, typing: m.kind } : p)) };
    case "plant_added": {
      if (s.plants.some((p) => p.id === m.plant.id)) return s;
      const plants = [...s.plants, toClient(m.plant, true)].sort((a, b) => a.slot - b.slot);
      // the author obviously stopped typing
      const peers = s.peers.map((p) => (p.name === m.plant.author.name && p.typing ? { ...p, typing: null } : p));
      return { ...s, plants, peers };
    }
    case "plant_updated":
      // text / kind / look changed, and the waters on it were cleared; keep its place in the pot
      return { ...s, plants: s.plants.map((p) => (p.id === m.plant.id ? toClient(m.plant, false) : p)).sort((a, b) => a.slot - b.slot) };
    case "plant_removed":
      return { ...s, plants: s.plants.filter((p) => p.id !== m.id) };
    case "plant_watered":
      return {
        ...s,
        plants: s.plants.map((p) =>
          p.id === m.id ? { ...p, waters: m.waters, rain: m.by === s.you?.id ? p.rain : p.rain + 1 } : p,
        ),
      };
    case "reaction":
      return {
        ...s,
        reactions: [...s.reactions.slice(-40), { key: s.seq + 1, icon: m.icon, x: m.x, y: m.y, by: m.id }],
        seq: s.seq + 1,
      };
    case "room":
      return { ...s, meta: m.room };
    case "budget":
      return { ...s, waterUsed: m.used };
    case "error":
      return { ...s, toast: { key: s.seq + 1, text: m.message }, seq: s.seq + 1 };
    case "cursor":
      return s; // handled by the CursorStore, never touches React state
  }
}
