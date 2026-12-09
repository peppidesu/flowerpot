import { useEffect, useRef, useState } from "react";
import { Composer } from "./Composer";
import { saveName } from "./identity";
import { navigate, roomUrl } from "./nav";
import { Icon } from "./Icons";
import { NoteList } from "./NoteList";
import { REACTIONS } from "./protocol";
import { RetroBar } from "./RetroBar";
import { ReactionIcon, reactionLabel } from "./ReactionIcon";
import type { Kind } from "./protocol";
import type { ClientPlant, PeerState, Status } from "./roomStore";
import { Stage } from "./Stage";
import { useRoom } from "./useRoom";
import { clamp01, cleanName, copyText, initials, KIND_INFO, toMarkdown } from "./util";

const KIND_ORDER: Record<Kind, number> = { weed: 0, flower: 1, seed: 2 };

/** Order the owner walks through notes when presenting: weeds, then flowers, then seeds, oldest first. */
function presentationOrder(plants: ClientPlant[]): ClientPlant[] {
  return [...plants].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.slot - b.slot);
}

const STATUS_TEXT: Record<Status, string> = {
  connecting: "Connecting...",
  open: "Live",
  reconnecting: "Reconnecting...",
};

export function Room({ room, name }: { room: string; name: string }) {
  const api = useRoom(room, name);
  const { setMyCursor, dismissToast } = api;
  const stageRef = useRef<HTMLDivElement>(null);

  // Track my pointer over the whole window, normalised to the (scaled) scene box.
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const el = stageRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      setMyCursor(clamp01(x), clamp01(y), x >= 0 && x <= 1 && y >= 0 && y <= 1);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [setMyCursor]);

  const toastKey = api.toast?.key;
  useEffect(() => {
    if (toastKey === undefined) return;
    const t = window.setTimeout(() => dismissToast(toastKey), 4500);
    return () => window.clearTimeout(t);
  }, [toastKey, dismissToast]);

  const counts: Record<Kind, number> = { flower: 0, weed: 0, seed: 0 };
  for (const p of api.plants) counts[p.kind] += 1;

  // ---- retro flow: owner, done, lock, water budget, presenting ----
  const meId = api.you?.id ?? "";
  const { meta } = api;
  const isOwner = meta.owners.includes(meId);
  const ownerPeer = api.peers.find((p) => meta.owners.includes(p.id)) ?? null;
  const waterBudget = api.plants.length;
  const waterLeft = Math.max(0, waterBudget - api.waterUsed);
  const order = presentationOrder(api.plants);
  const focusIndex = order.findIndex((p) => p.id === meta.focus);
  const presenting = meta.focus !== null && focusIndex >= 0;
  const isMine = (p: ClientPlant) => p.authorTag !== "" && p.authorTag === api.you?.tag;

  const hintFor = (p: ClientPlant): string => {
    if (isOwner && presenting) return "click to present";
    if (!meta.locked) return "watering opens once the board is locked";
    if (isMine(p)) return "your note";
    if (waterLeft === 0) return "your watering can is empty";
    return "click to water";
  };
  const tryWater = (id: string) => {
    const p = api.plants.find((x) => x.id === id);
    if (!p) return;
    if (!meta.locked) return api.notify("Watering opens once the board is locked.");
    if (isMine(p)) return api.notify("That's your own note: water someone else's!");
    if (waterLeft === 0) return api.notify("Your watering can is empty.");
    api.water(id);
  };
  const onPlantClick = (id: string) => (isOwner && presenting ? api.focus(id) : tryWater(id));

  // ---- side list: hover/pin a note to show its card on the pot; the owner clicks to present once locked ----
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const canPresentFromList = isOwner && meta.locked;
  const onPickNote = (id: string) => {
    if (canPresentFromList) api.focus(id);
    else setPinnedId((cur) => (cur === id ? null : id));
  };
  const presenter = isOwner && presenting
    ? {
        index: focusIndex,
        total: order.length,
        onPrev: () => api.focus(order[Math.max(0, focusIndex - 1)].id),
        onNext: () => api.focus(order[Math.min(order.length - 1, focusIndex + 1)].id),
        onStop: () => api.focus(null),
      }
    : null;

  return (
    <div className="room">
      <TopBar
        room={room}
        name={name}
        status={api.status}
        you={api.you?.color ?? null}
        peers={api.peers}
        mock={api.mock}
        owners={meta.owners}
        done={meta.done}
        meId={meId}
        isOwner={isOwner}
        onTransfer={(p) => {
          if (window.confirm(`Make ${p.name} the room owner? They'll be able to lock the board and present notes; you won't.`)) {
            api.transferOwner(p.id);
          }
        }}
      />

      <RetroBar
        locked={meta.locked}
        isOwner={isOwner}
        ownerName={ownerPeer?.name ?? null}
        iAmDone={meta.done.includes(meId)}
        doneCount={meta.done.length}
        peopleCount={api.peers.length + 1}
        waterLeft={waterLeft}
        waterBudget={waterBudget}
        presenting={presenting}
        canPresent={order.length > 0}
        onDone={api.setDone}
        onLock={api.setLocked}
        onPresent={() => order.length > 0 && api.focus(order[0].id)}
      />

      <div className="stageArea">
        <Stage
          plants={api.plants}
          peers={api.peers}
          reactions={api.reactions}
          cursors={api.cursors}
          onWater={onPlantClick}
          onReactionDone={api.dismissReaction}
          stageRef={stageRef}
          hintFor={hintFor}
          focusId={presenting ? meta.focus : null}
          presenter={presenter}
          highlightId={hoverId ?? pinnedId}
        />

        <button type="button" className="btn small listToggle" onClick={() => setListOpen(true)}>
          Notes <b>{api.plants.length}</b>
        </button>
        <NoteList
          plants={api.plants}
          myTag={api.you?.tag}
          locked={meta.locked}
          focusId={presenting ? meta.focus : null}
          pinnedId={pinnedId}
          canPresent={canPresentFromList}
          waterLeft={waterLeft}
          open={listOpen}
          onClose={() => setListOpen(false)}
          onHover={setHoverId}
          onPick={onPickNote}
          onWater={tryWater}
          canEdit={(plant) => !meta.locked && isMine(plant)}
          canRemove={(plant) => isOwner || (!meta.locked && isMine(plant))}
          onEdit={api.editPlant}
          onRemove={api.removePlant}
        />

        <ul className="legend" aria-label="Garden counts">
          {(Object.keys(counts) as Kind[]).map((k) => (
            <li key={k} className={k}>
              <span aria-hidden="true">{KIND_INFO[k].emoji}</span>
              <b>{counts[k]}</b> {counts[k] === 1 ? KIND_INFO[k].label.toLowerCase() : KIND_INFO[k].plural}
            </li>
          ))}
        </ul>

        <div className="reactRail" role="group" aria-label="Send a reaction">
          {REACTIONS.map((icon) => (
            <button key={icon} type="button" className="btn reactBtn" onClick={() => api.react(icon)} aria-label={reactionLabel(icon)} title={reactionLabel(icon)}>
              <ReactionIcon icon={icon} size={26} />
            </button>
          ))}
        </div>

        {api.toast && (
          <div className="toast" role="alert" key={api.toast.key}>
            {api.toast.text}
          </div>
        )}
        {api.status !== "open" && (
          <div className="offlineBanner" role="status">
            {api.status === "connecting" ? "Finding the garden..." : "Lost the garden, trying to reconnect..."}
          </div>
        )}
      </div>

      <footer className="dock">
        <Composer onSubmit={api.addPlant} setTyping={api.setTyping} offline={api.status !== "open"} locked={meta.locked} />
        <ExportBox room={room} plants={api.plants} />
      </footer>
    </div>
  );
}

interface TopBarProps {
  room: string;
  name: string;
  status: Status;
  you: string | null;
  peers: PeerState[];
  mock: boolean;
  owners: string[];
  done: string[];
  meId: string;
  isOwner: boolean;
  onTransfer: (peer: PeerState) => void;
}

/** Owner crown / done check on an avatar. */
function Badges({ owner, done }: { owner: boolean; done: boolean }) {
  return (
    <>
      {owner && (
        <span className="badgeIcon crown" title="Room owner">
          <Icon name="crown" size={14} fill="#ffd23f" />
        </span>
      )}
      {done && (
        <span className="badgeIcon check" title="Done">
          <Icon name="check" size={12} fill="none" />
        </span>
      )}
    </>
  );
}

function TopBar({ room, name, status, you, peers, mock, owners, done, meId, isOwner, onTransfer }: TopBarProps) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);

  const copyInvite = () => {
    void copyText(roomUrl(room)).then((ok) => {
      if (!ok) {
        window.prompt("Copy this invite link:", roomUrl(room));
        return;
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };
  const shown = peers.slice(0, 8);

  return (
    <header className="topbar">
      <button type="button" className="logo" onClick={() => navigate("/")} aria-label="Flowerpot home">
        <span aria-hidden="true">🌷</span> Flowerpot
      </button>

      <div className="roomChip">
        <span className="roomName" title={room}>{room}</span>
        <button type="button" className="btn small" onClick={copyInvite}>
          {copied ? "Copied!" : "Copy invite link"}
        </button>
      </div>

      <div className="spacer" />

      {mock && <span className="mockBadge">mock mode</span>}
      <span className={`status ${status}`} role="status">
        <i aria-hidden="true" />
        {STATUS_TEXT[status]}
      </span>

      <ul className="peers" aria-label={`${peers.length + 1} in the garden`}>
        {shown.map((p) => {
          const label = `${p.name}${owners.includes(p.id) ? " (owner)" : ""}${done.includes(p.id) ? ", done" : ""}${p.typing ? ", writing a note" : ""}`;
          const face = (
            <>
              <span aria-hidden="true">{initials(p.name)}</span>
              <Badges owner={owners.includes(p.id)} done={done.includes(p.id)} />
            </>
          );
          return (
            <li key={p.id} className={p.typing ? "typing" : ""} style={{ background: p.color }}>
              {isOwner ? (
                <button type="button" className="peerBtn" title={`${label}: click to make them the room owner`} aria-label={`${label}. Make room owner`} onClick={() => onTransfer(p)}>
                  {face}
                </button>
              ) : (
                <span className="peerFace" title={label}>
                  {face}
                  <span className="sr">{label}</span>
                </span>
              )}
            </li>
          );
        })}
        {peers.length > shown.length && <li className="more">+{peers.length - shown.length}</li>}
      </ul>

      {editing ? (
        <form
          className="nameEdit"
          onSubmit={(e) => {
            e.preventDefault();
            const n = cleanName(draft);
            if (n) saveName(n);
            setEditing(false);
          }}
        >
          <input value={draft} maxLength={24} autoFocus onChange={(e) => setDraft(e.target.value)} onBlur={() => setEditing(false)} aria-label="Your name" />
        </form>
      ) : (
        <button
          type="button"
          className="youChip"
          title="Change your name"
          onClick={() => {
            setDraft(name);
            setEditing(true);
          }}
        >
          <span className="avatar" style={{ background: you ?? "#ccc" }} aria-hidden="true">
            {initials(name)}
            <Badges owner={owners.includes(meId)} done={done.includes(meId)} />
          </span>
          {name} <small>(you)</small>
        </button>
      )}
    </header>
  );
}

/** Server summary when reachable; otherwise (offline / mock) build it locally. */
async function retroMarkdown(room: string, plants: Parameters<typeof toMarkdown>[1]): Promise<string> {
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(room)}/export.md`);
    if (res.ok) return await res.text();
  } catch {
    /* fall through */
  }
  return toMarkdown(room, plants);
}

function ExportBox({ room, plants }: { room: string; plants: Parameters<typeof toMarkdown>[1] }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  const copy = async () => {
    const md = await retroMarkdown(room, plants);
    setState((await copyText(md)) ? "copied" : "failed");
    window.setTimeout(() => setState("idle"), 2000);
  };

  return (
    <div className="exportBox">
      <a className="btn" href={`/api/rooms/${encodeURIComponent(room)}/export.md`} target="_blank" rel="noreferrer" download={`${room}-retro.md`}>
        Export retro summary
      </a>
      <button type="button" className="btn" onClick={() => void copy()}>
        {state === "copied" ? "Copied!" : state === "failed" ? "Copy failed" : "Copy as markdown"}
      </button>
    </div>
  );
}
