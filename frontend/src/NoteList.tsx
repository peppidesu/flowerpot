import { Icon } from "./Icons";
import type { Kind } from "./protocol";
import type { ClientPlant } from "./roomStore";
import { KIND_INFO } from "./util";

const KINDS: Kind[] = ["flower", "weed", "seed"];

interface NoteListProps {
  plants: ClientPlant[];
  myTag: string | undefined;
  locked: boolean;
  /** the note being presented */
  focusId: string | null;
  /** the note pinned by clicking in the list (shown as a hover card on the pot) */
  pinnedId: string | null;
  /** the owner can present a note by clicking it once the board is locked */
  canPresent: boolean;
  /** waters I can still spend (and whether this note may be watered by me) */
  waterLeft: number;
  /** drawer state on small screens (the list is always visible on wide ones) */
  open: boolean;
  onClose: () => void;
  onHover: (id: string | null) => void;
  onPick: (id: string) => void;
  onWater: (id: string) => void;
}

/** A plain, readable list of every note beside the pot, grouped by kind. */
export function NoteList(p: NoteListProps) {
  return (
    <aside className={`noteList ${p.open ? "open" : ""}`} aria-label="All notes">
      <header className="noteListHead">
        <h2>Notes <small>{p.plants.length}</small></h2>
        <button type="button" className="btn small closeList" onClick={p.onClose} aria-label="Close the list">
          <Icon name="close" size={16} />
        </button>
      </header>
      <div className="noteScroll">
        {KINDS.map((kind) => {
          const items = p.plants.filter((x) => x.kind === kind);
          const info = KIND_INFO[kind];
          return (
            <section key={kind} className={`noteGroup ${kind}`} aria-label={info.plural}>
              <h3>
                <span aria-hidden="true">{info.emoji}</span> {info.label === "Seed" ? "Seeds (ideas)" : `${info.label}s`}
                <small>{items.length}</small>
              </h3>
              {items.length === 0 ? (
                <p className="noteEmpty">Nothing here yet.</p>
              ) : (
                <ul>
                  {items.map((n) => {
                    const mine = n.authorTag !== "" && n.authorTag === p.myTag;
                    const canWater = p.locked && !mine && p.waterLeft > 0;
                    return (
                      <li key={n.id} className={`noteItem ${n.id === p.focusId ? "focused" : ""} ${n.id === p.pinnedId ? "pinned" : ""}`}>
                        <button
                          type="button"
                          className="noteBody"
                          onClick={() => p.onPick(n.id)}
                          onPointerEnter={() => p.onHover(n.id)}
                          onPointerLeave={() => p.onHover(null)}
                          onFocus={() => p.onHover(n.id)}
                          onBlur={() => p.onHover(null)}
                          title={p.canPresent ? "Present this note to everyone" : "Show this note on the pot"}
                        >
                          <span className="noteText">{n.text}</span>
                          <span className="noteMeta">
                            <span className="dot" style={{ background: n.author.color }} aria-hidden="true" />
                            {n.author.name}
                            {mine && <em>you</em>}
                          </span>
                        </button>
                        <button
                          type="button"
                          className={`noteWater ${canWater ? "" : "idle"}`}
                          onClick={() => p.onWater(n.id)}
                          disabled={!canWater}
                          aria-label={`${n.waters} ${n.waters === 1 ? "water" : "waters"}${canWater ? ". Water this note" : ""}`}
                          title={canWater ? "Water this note" : mine ? "Your own note" : p.locked ? "Your watering can is empty" : "Watering opens once the board is locked"}
                        >
                          <Icon name="drop" size={18} fill={n.waters > 0 ? "#7cc4ff" : "#fffdf6"} />
                          <b>{n.waters}</b>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </aside>
  );
}
