import { useState } from "react";
import type { KeyboardEvent } from "react";
import { Icon } from "./Icons";
import { MAX_TEXT } from "./protocol";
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
  /** I may rewrite this note (my own, while the board is unlocked) */
  canEdit: (plant: ClientPlant) => boolean;
  /** I may remove this note (my own while unlocked, or anything if I'm the room owner) */
  canRemove: (plant: ClientPlant) => boolean;
  /** drawer state on small screens (the list is always visible on wide ones) */
  open: boolean;
  onClose: () => void;
  onHover: (id: string | null) => void;
  onPick: (id: string) => void;
  onWater: (id: string) => void;
  onEdit: (id: string, kind: Kind, text: string) => void;
  onRemove: (id: string) => void;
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
                  {items.map((n) => (
                    <NoteRow key={n.id} plant={n} list={p} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </aside>
  );
}

type Mode = "view" | "edit" | "confirm";

function NoteRow({ plant: n, list: p }: { plant: ClientPlant; list: NoteListProps }) {
  const [mode, setMode] = useState<Mode>("view");
  const [kind, setKind] = useState<Kind>(n.kind);
  const [text, setText] = useState(n.text);

  const mine = n.authorTag !== "" && n.authorTag === p.myTag;
  const canWater = p.locked && !mine && p.waterLeft > 0;
  const canEdit = p.canEdit(n);
  const canRemove = p.canRemove(n);
  const asOwner = canRemove && !mine; // removing someone else's note: moderation

  const startEdit = () => {
    setKind(n.kind);
    setText(n.text);
    setMode("edit");
  };
  const trimmed = text.trim();
  const changed = trimmed !== n.text || kind !== n.kind;
  const save = () => {
    if (!trimmed) return;
    if (changed) p.onEdit(n.id, kind, trimmed);
    setMode("view");
  };
  const onEditKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") setMode("view");
    else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      save();
    }
  };

  const cls = `noteItem ${n.id === p.focusId ? "focused" : ""} ${n.id === p.pinnedId ? "pinned" : ""} ${mode !== "view" ? "busy" : ""}`;

  if (mode === "edit") {
    return (
      <li className={cls}>
        <form
          className="noteEdit"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="editKinds" role="radiogroup" aria-label="Kind of note">
            {KINDS.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                className={`editKind ${k} ${kind === k ? "on" : ""}`}
                onClick={() => setKind(k)}
                title={KIND_INFO[k].label}
              >
                <span aria-hidden="true">{KIND_INFO[k].emoji}</span> {KIND_INFO[k].label}
              </button>
            ))}
          </div>
          <textarea
            value={text}
            maxLength={MAX_TEXT}
            rows={3}
            autoFocus
            aria-label="Edit your note"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onEditKey}
          />
          <div className="editActions">
            <span className={`counter ${text.length > MAX_TEXT - 30 ? "warn" : ""}`}>{text.length}/{MAX_TEXT}</span>
            <button type="button" className="btn small" onClick={() => setMode("view")}>Cancel</button>
            <button type="submit" className="btn small save" disabled={!trimmed}>Save</button>
          </div>
          {changed && n.waters > 0 && <p className="editNote">Waters on this note will be cleared.</p>}
        </form>
      </li>
    );
  }

  if (mode === "confirm") {
    return (
      <li className={cls}>
        <div className="noteConfirm" role="alertdialog" aria-label="Remove this note?">
          <span>
            Remove {asOwner ? <>{n.author.name}'s note</> : "this note"}?
            {n.waters > 0 && <small> Its {n.waters} {n.waters === 1 ? "water goes" : "waters go"} back to the voters.</small>}
          </span>
          <span className="confirmActions">
            <button type="button" className="btn small" onClick={() => setMode("view")} autoFocus>Keep</button>
            <button
              type="button"
              className="btn small danger"
              onClick={() => {
                p.onRemove(n.id);
                setMode("view");
              }}
            >
              Remove
            </button>
          </span>
        </div>
      </li>
    );
  }

  return (
    <li className={cls}>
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
      {(canEdit || canRemove) && (
        <span className="noteActions">
          {canEdit && (
            <button type="button" className="noteAct" onClick={startEdit} aria-label="Edit this note" title="Edit this note">
              <Icon name="pencil" size={16} />
            </button>
          )}
          {canRemove && (
            <button
              type="button"
              className="noteAct"
              onClick={() => setMode("confirm")}
              aria-label={asOwner ? `Remove ${n.author.name}'s note (room owner)` : "Remove this note"}
              title={asOwner ? "Remove this note (room owner)" : "Remove this note"}
            >
              <Icon name="trash" size={16} />
            </button>
          )}
        </span>
      )}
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
}
