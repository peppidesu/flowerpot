import { useEffect, useRef } from "react";
import { STAGE_H, STAGE_W } from "./layout";
import type { PeerState, CursorStore } from "./roomStore";

const IDLE_MS = 5000;

/** Remote cursors: positions live in a mutable store and are applied via rAF (no React re-renders). */
export function Cursors({ peers, store }: { peers: PeerState[]; store: CursorStore }) {
  return (
    <div className="cursorLayer" aria-hidden="true">
      {peers.map((p) => (
        <RemoteCursor key={p.id} id={p.id} name={p.name} color={p.color} store={store} />
      ))}
    </div>
  );
}

function RemoteCursor({ id, name, color, store }: { id: string; name: string; color: string; store: CursorStore }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cx = NaN;
    let cy = NaN;
    return store.onFrame((now, dt) => {
      const t = store.pos.get(id);
      if (!t) {
        el.style.opacity = "0";
        return;
      }
      const tx = t.x * STAGE_W;
      const ty = t.y * STAGE_H;
      if (Number.isNaN(cx)) {
        cx = tx;
        cy = ty;
      }
      const k = 1 - Math.exp(-dt * 16); // frame-rate independent lerp
      cx += (tx - cx) * k;
      cy += (ty - cy) * k;
      el.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0)`;
      el.style.opacity = now - t.at > IDLE_MS ? "0" : "1";
    });
  }, [store, id]);

  return (
    <div className="cursor" ref={ref}>
      <div className="cursorScale">
        <svg className="arrow" viewBox="0 0 28 32" width="28" height="32">
          <path
            d="M 3 3 L 4 27 L 10 21 L 15 30 L 20 27.5 L 15 19 L 24 18.5 Z"
            fill={color}
            stroke="#2b2230"
            strokeWidth="3"
            strokeLinejoin="round"
          />
        </svg>
        <span className="cursorTag" style={{ background: color }}>{name}</span>
      </div>
    </div>
  );
}
