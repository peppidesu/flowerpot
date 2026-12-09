import { useEffect, useReducer, useRef, useState } from "react";
import type { ClientMsg, Kind, ReactionIcon, ServerMsg } from "./protocol";
import { CursorStore, initialView, reducer } from "./roomStore";
import type { RoomView } from "./roomStore";
import { browserUid } from "./identity";
import { clamp01 } from "./util";

export interface RoomApi extends RoomView {
  /** mutable high-frequency cursor positions (NOT React state) */
  cursors: CursorStore;
  /** record my pointer position (normalised to the scene); sent at <= 30/s. `inside`: over the garden itself */
  setMyCursor: (x: number, y: number, inside?: boolean) => void;
  /** last known pointer position, for spawning reactions */
  getMyCursor: () => { x: number; y: number };
  setTyping: (kind: Kind | null) => void;
  addPlant: (kind: Kind, text: string) => void;
  water: (id: string) => void;
  editPlant: (id: string, kind: Kind, text: string) => void;
  removePlant: (id: string) => void;
  react: (icon: ReactionIcon) => void;
  dismissReaction: (key: number) => void;
  dismissToast: (key: number) => void;
  /** show a local hint in the toast slot */
  notify: (text: string) => void;
  setDone: (done: boolean) => void;
  setLocked: (locked: boolean) => void;
  focus: (id: string | null) => void;
  transferOwner: (peerId: string) => void;
  mock: boolean;
}

const noop = () => {};
const MAX_BACKOFF = 8000;

function mockCount(): number | null {
  if (!import.meta.env.DEV) return null;
  const p = new URLSearchParams(window.location.search);
  if (!p.has("mock")) return null;
  const n = Number(p.get("mock"));
  return Number.isFinite(n) && n > 0 ? Math.min(400, Math.floor(n)) : 12;
}

interface Connection {
  /** current sender; a no-op while disconnected */
  send: (msg: ClientMsg) => void;
  close: () => void;
}

interface ConnectOpts {
  room: string;
  name: string;
  uid: string;
  deliver: (msg: ServerMsg) => void;
  onStatus: (status: "reconnecting") => void;
  /** called each time a socket opens (initial connect and every reconnect) */
  onOpen: (send: (msg: ClientMsg) => void) => void;
}

/** Dev-only fake room (tree-shaken in production builds). */
function connectMock(opts: ConnectOpts, plants: number): Connection {
  const conn: Connection = { send: noop, close: noop };
  let cancelled = false;
  void import("./mock").then((m) => {
    if (cancelled) return;
    const session = m.startMock({ name: opts.name, plants, deliver: opts.deliver });
    conn.send = session.send;
    conn.close = () => {
      cancelled = true;
      session.stop();
    };
  });
  conn.close = () => {
    cancelled = true;
  };
  return conn;
}

/** Real WebSocket with jittered exponential backoff. */
function connectSocket(opts: ConnectOpts): Connection {
  const conn: Connection = { send: noop, close: noop };
  let ws: WebSocket | null = null;
  let timer = 0;
  let attempt = 0;
  let closed = false;

  const connect = () => {
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const url = `${proto}://${window.location.host}/ws/${encodeURIComponent(opts.room)}?name=${encodeURIComponent(opts.name)}&uid=${encodeURIComponent(opts.uid)}`;
    const sock = new WebSocket(url);
    ws = sock;
    sock.onopen = () => {
      attempt = 0;
      conn.send = (msg) => {
        if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify(msg));
      };
      opts.onOpen(conn.send);
    };
    sock.onmessage = (ev) => {
      if (typeof ev.data !== "string") return;
      let msg: ServerMsg;
      try {
        msg = JSON.parse(ev.data) as ServerMsg;
      } catch {
        return; // ignore malformed frames
      }
      opts.deliver(msg);
    };
    sock.onclose = () => {
      if (closed || ws !== sock) return;
      conn.send = noop;
      opts.onStatus("reconnecting");
      const delay = Math.min(MAX_BACKOFF, 500 * 2 ** attempt) * (0.75 + Math.random() * 0.5);
      attempt += 1;
      timer = window.setTimeout(connect, delay);
    };
  };
  connect();

  conn.close = () => {
    closed = true;
    window.clearTimeout(timer);
    conn.send = noop;
    const sock = ws;
    if (sock) {
      sock.onopen = null;
      sock.onclose = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.close();
    }
  };
  return conn;
}

export function useRoom(room: string, name: string): RoomApi {
  const [view, dispatch] = useReducer(reducer, initialView);
  const [cursors] = useState(() => new CursorStore());
  const sendRef = useRef<(msg: ClientMsg) => void>(noop);
  const pendingCursor = useRef<{ x: number; y: number } | null>(null);
  const lastCursor = useRef({ x: 0.5, y: 0.6 });
  /** last position over the garden: where my reactions pop up (not the clamped edge next to the rail) */
  const lastInside = useRef({ x: 0.5, y: 0.45 });
  const typingRef = useRef<Kind | null>(null);
  const mock = mockCount();

  // ---- connection (real WebSocket with backoff, or dev-only mock) ----
  useEffect(() => {
    const deliver = (msg: ServerMsg) => {
      switch (msg.t) {
        case "cursor":
          cursors.set(msg.id, clamp01(msg.x), clamp01(msg.y));
          break;
        case "welcome":
          cursors.clear();
          for (const p of msg.peers) cursors.set(p.id, clamp01(p.x), clamp01(p.y));
          dispatch({ type: "msg", msg });
          break;
        case "peer_leave":
          cursors.delete(msg.id);
          dispatch({ type: "msg", msg });
          break;
        default:
          dispatch({ type: "msg", msg });
      }
    };
    const opts: ConnectOpts = {
      room,
      name,
      uid: browserUid(),
      deliver,
      onStatus: (status) => dispatch({ type: "status", status }),
      onOpen: (send) => {
        // A reconnect is a fresh peer on the server: restore our "is planting…" indicator.
        if (typingRef.current) send({ t: "typing", kind: typingRef.current });
      },
    };
    const conn = import.meta.env.DEV && mock !== null ? connectMock(opts, mock) : connectSocket(opts);
    sendRef.current = (msg) => conn.send(msg);
    return () => {
      sendRef.current = noop;
      conn.close();
    };
  }, [room, name, cursors, mock]);

  // ---- outgoing cursor throttle: rAF loop, max ~30 msgs/s ----
  useEffect(() => {
    let raf = 0;
    let lastSent = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const p = pendingCursor.current;
      if (p && now - lastSent >= 33) {
        pendingCursor.current = null;
        lastSent = now;
        sendRef.current({ t: "cursor", x: p.x, y: p.y });
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const setMyCursor = (x: number, y: number, inside = true) => {
    lastCursor.current = { x, y };
    if (inside) lastInside.current = { x, y };
    pendingCursor.current = { x, y };
  };
  const getMyCursor = () => lastCursor.current;

  const setTyping = (kind: Kind | null) => {
    if (typingRef.current === kind) return;
    typingRef.current = kind;
    sendRef.current({ t: "typing", kind });
  };
  const addPlant = (kind: Kind, text: string) => {
    typingRef.current = null;
    sendRef.current({ t: "typing", kind: null });
    sendRef.current({ t: "add_plant", kind, text });
  };
  const water = (id: string) => {
    dispatch({ type: "localWater", id });
    sendRef.current({ t: "water", id });
  };
  const react = (icon: ReactionIcon) => {
    const { x, y } = lastInside.current;
    sendRef.current({ t: "reaction", icon, x, y });
  };

  return {
    ...view,
    cursors,
    mock: mock !== null,
    setMyCursor,
    getMyCursor,
    setTyping,
    addPlant,
    water,
    editPlant: (id, kind, text) => sendRef.current({ t: "edit_plant", id, kind, text }),
    removePlant: (id) => sendRef.current({ t: "remove_plant", id }),
    react,
    dismissReaction: (key) => dispatch({ type: "reactionDone", key }),
    dismissToast: (key) => dispatch({ type: "toastDone", key }),
    notify: (text) => dispatch({ type: "toast", text }),
    setDone: (done) => sendRef.current({ t: "done", done }),
    setLocked: (locked) => sendRef.current({ t: "lock", locked }),
    focus: (id) => sendRef.current({ t: "focus", id }),
    transferOwner: (to) => sendRef.current({ t: "transfer_owner", to }),
  };
}
