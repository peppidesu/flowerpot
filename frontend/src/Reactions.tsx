import type { CSSProperties } from "react";
import { STAGE_H, STAGE_W } from "./layout";
import { ReactionIcon } from "./ReactionIcon";
import type { ReactionFx } from "./roomStore";
import { hash01 } from "./util";

export function Reactions({ items, onDone }: { items: ReactionFx[]; onDone: (key: number) => void }) {
  return (
    <div className="reactionLayer" aria-hidden="true">
      {items.map((r) => (
        <div key={r.key} className="reactAnchor" style={{ translate: `${r.x * STAGE_W}px ${r.y * STAGE_H}px` }}>
          <span
            className="reactEmoji"
            style={{ "--dx": `${(hash01(`r${r.key}`) - 0.5) * 120}px`, "--rot": `${(hash01(`q${r.key}`) - 0.5) * 50}deg` } as CSSProperties}
            onAnimationEnd={() => onDone(r.key)}
          >
            <ReactionIcon icon={r.icon} size={48} />
          </span>
        </div>
      ))}
    </div>
  );
}
