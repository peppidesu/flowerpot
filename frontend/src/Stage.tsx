import { useEffect, useRef, useState } from "react";
import type { CSSProperties, Ref } from "react";
import { Cursors } from "./Cursors";
import { layoutPlants, STAGE_H, STAGE_W } from "./layout";
import type { LayoutItem } from "./layout";
import { usePrefersReducedMotion } from "./motion";
import { GhostSprout, PlantNode, waterGrowth } from "./Plants";
import { Reactions } from "./Reactions";
import { Backdrop, Mound, PotFront } from "./Scene";
import type { ClientPlant, CursorStore, PeerState, ReactionFx } from "./roomStore";
import { Icon } from "./Icons";
import { KIND_INFO } from "./util";

interface StageProps {
  plants: ClientPlant[];
  peers: PeerState[];
  reactions: ReactionFx[];
  cursors: CursorStore;
  onWater: (id: string) => void;
  onReactionDone: (key: number) => void;
  stageRef: Ref<HTMLDivElement>;
  /** a plant highlighted from outside (hovering / pinning a note in the side list): shows its card */
  highlightId: string | null;
  /** what clicking a plant does right now, for the hover card and screen readers */
  hintFor: (plant: ClientPlant) => string;
  /** the plant the owner is presenting to everyone */
  focusId: string | null;
  /** owner-only presenting controls (null for everyone else) */
  presenter: Presenter | null;
}

export interface Presenter {
  index: number;
  total: number;
  onPrev: () => void;
  onNext: () => void;
  onStop: () => void;
}

const NEUTRAL_GENOME = Array.from({ length: 16 }, () => 0.5);

export function Stage({ plants, peers, reactions, cursors, onWater, onReactionDone, stageRef, hintFor, focusId, presenter, highlightId }: StageProps) {
  const reduced = usePrefersReducedMotion();
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.6);
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setScale(Math.min((width - 18) / STAGE_W, (height - 20) / STAGE_H));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const typers = peers.filter((p) => p.typing !== null);
  const ghosts: LayoutItem[] = typers.map((p, i) => ({
    id: `ghost-${p.id}`,
    kind: p.typing ?? "flower",
    genome: NEUTRAL_GENOME,
    slot: 1_000_000 + i,
  }));
  const { places: layout, mound } = layoutPlants(plants, ghosts);

  const active = plants.find((p) => p.id === (activeId ?? highlightId)) ?? null;
  const activePlace = active ? layout.get(active.id) : undefined;
  const focused = focusId ? (plants.find((p) => p.id === focusId) ?? null) : null;

  const stageStyle = {
    width: STAGE_W,
    height: STAGE_H,
    transform: `scale(${scale})`,
    "--s": scale,
    "--inv": 1 / scale,
  } as CSSProperties;

  return (
    <div className="stageBox" ref={boxRef}>
      <div className="stageFrame" style={{ width: STAGE_W * scale, height: STAGE_H * scale }}>
        <div className="stage" ref={stageRef} style={stageStyle} onKeyDown={(e) => e.key === "Escape" && setActiveId(null)}>
          <Backdrop />
          <div className="garden">
            <Mound rx={mound.rx} ry={mound.ry} />
            {plants.map((p) => {
              const place = layout.get(p.id);
              return place ? (
                <PlantNode
                  key={p.id}
                  plant={p}
                  place={place}
                  reduced={reduced}
                  onActivate={setActiveId}
                  onDeactivate={(id) => setActiveId((cur) => (cur === id ? null : cur))}
                  onWater={onWater}
                  hint={hintFor(p)}
                  focused={focused?.id === p.id}
                  dimmed={focused !== null && focused.id !== p.id}
                />
              ) : null;
            })}
            {typers.map((p) => {
              const place = layout.get(`ghost-${p.id}`);
              return place && p.typing ? (
                <GhostSprout key={p.id} place={place} color={p.color} name={p.name} kind={p.typing} />
              ) : null;
            })}
            <PotFront />
          </div>

          {focused && <Spotlight plant={focused} presenter={presenter} />}
          {active && activePlace && !focused && (
            <PlantCard
              plant={active}
              headX={activePlace.x + (activePlace.headX - activePlace.x) * waterGrowth(active.waters)}
              headY={activePlace.y + (activePlace.headY - activePlace.y) * waterGrowth(active.waters)}
              size={activePlace.size * waterGrowth(active.waters)}
              scale={scale}
              hint={hintFor(active)}
            />
          )}
          <Reactions items={reactions} onDone={onReactionDone} />
          <Cursors peers={peers} store={cursors} />
        </div>
      </div>

      {typers.length > 0 && (
        <ul className="typingList" aria-live="polite">
          {typers.map((p) => (
            <li key={p.id} style={{ borderColor: p.color }}>
              <span className="dot" style={{ background: p.color }} />
              {p.name} is planting {p.typing ? KIND_INFO[p.typing].verb : "something"}
              <span className="ellipsis" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Card everyone sees while the owner presents a note. It is sized in *screen* pixels (the anchor cancels the
 * stage scale, like the name tags), so the text stays readable on small stages; the focused plant itself is
 * marked with a pointer and the rest of the garden is dimmed.
 */
function Spotlight({ plant, presenter }: { plant: ClientPlant; presenter: Presenter | null }) {
  const k = KIND_INFO[plant.kind];
  return (
    <div className="spotlightAnchor">
      <div className={`spotlight ${plant.kind}`} role="region" aria-live="polite" aria-label="Note being presented">
        <div className="cardTop">
          <span className="badge">{k.emoji} {k.label}</span>
          {presenter && <span className="count">{presenter.index + 1} / {presenter.total}</span>}
          <span className="waters">
            <b key={plant.waters} className="bump">{plant.waters}</b>
            <Icon name="drop" size={22} fill="#7cc4ff" />
          </span>
        </div>
        <p className="spotText">{plant.text}</p>
        <div className="cardBottom">
          <span className="dot" style={{ background: plant.author.color }} />
          {plant.author.name}
          {presenter && (
            <span className="presenter">
              <button type="button" className="btn" onClick={presenter.onPrev} disabled={presenter.index <= 0} aria-label="Previous note">
                <Icon name="prev" size={22} />
              </button>
              <button type="button" className="btn" onClick={presenter.onNext} disabled={presenter.index >= presenter.total - 1} aria-label="Next note">
                <Icon name="next" size={22} />
              </button>
              <button type="button" className="btn stop" onClick={presenter.onStop}>
                <Icon name="close" size={18} /> Stop
              </button>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function PlantCard({ plant, headX, headY, size, scale, hint }: { plant: ClientPlant; headX: number; headY: number; size: number; scale: number; hint: string }) {
  const k = KIND_INFO[plant.kind];
  // keep the bubble inside the stage (it is ~280 screen px wide)
  const halfW = 150 / scale;
  const ax = Math.min(STAGE_W - halfW, Math.max(halfW, headX));
  const below = (headY - size * 0.2) * scale < 190;
  const ay = below ? headY + size * 0.12 : headY - size * 0.2;
  const tail = Math.max(-110, Math.min(110, (headX - ax) * scale));
  return (
    <div className="cardAnchor" style={{ translate: `${ax}px ${ay}px` }} aria-hidden="true">
      <div className={`card ${below ? "below" : ""} ${plant.kind}`} style={{ "--tail": `${tail}px` } as CSSProperties}>
        <div className="cardTop">
          <span className="badge">{k.emoji} {k.label}</span>
          <span className="waters">
            <b key={plant.waters} className="bump">{plant.waters}</b> <Icon name="drop" size={16} fill="#7cc4ff" />
          </span>
        </div>
        <p className="cardText">{plant.text}</p>
        <div className="cardBottom">
          <span className="dot" style={{ background: plant.author.color }} />
          {plant.author.name}
          <em>{hint}</em>
        </div>
      </div>
    </div>
  );
}
