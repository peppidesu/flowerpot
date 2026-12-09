import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { PlantArt } from "./plants";
import type { Placement } from "./layout";
import type { ClientPlant } from "./roomStore";
import { hash01, KIND_INFO } from "./util";
import type { Kind } from "./protocol";

/** Plants are rendered at this height and then scaled by CSS (cheap + smooth re-layout). */
export const REF = 200;
const GROW_MS = 1900;

/**
 * How big a plant is drawn relative to its layout slot, by number of waters: new notes start as small
 * sprouts and grow as people water (agree with) them, levelling off so a hugely popular note can't take
 * over the pot. 0 -> 0.5, 1 -> 0.63, 3 -> 0.82, 5 -> 0.94, 10 -> 1.1, 20+ -> ~1.2.
 */
export function waterGrowth(waters: number): number {
  return 0.5 + 0.72 * (1 - Math.exp(-Math.max(0, waters) / 5));
}

function useGrowth(fresh: boolean, reduced: boolean): number {
  const [g, setG] = useState(fresh && !reduced ? 0 : 1);
  useEffect(() => {
    if (!fresh || reduced) return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / GROW_MS);
      setG(t);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [fresh, reduced]);
  return g;
}

/** Spawn extras (dirt puff, author tag, pop class) only for a few seconds after a plant arrives. */
const FRESH_MS = 6000;
function useJustArrived(fresh: boolean): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!fresh) return;
    const t = window.setTimeout(() => setDone(true), FRESH_MS);
    return () => window.clearTimeout(t);
  }, [fresh]);
  return fresh && !done;
}

interface PlantNodeProps {
  plant: ClientPlant;
  place: Placement;
  reduced: boolean;
  onActivate: (id: string) => void;
  onDeactivate: (id: string) => void;
  onWater: (id: string) => void;
  /** what clicking does right now ("click to water", "your note", ...) */
  hint: string;
  /** spotlight: this plant is the one being presented / another one is */
  focused: boolean;
  dimmed: boolean;
}

export function ariaLabelFor(p: ClientPlant, hint: string): string {
  const k = KIND_INFO[p.kind];
  return `${k.label} by ${p.author.name}: ${p.text}. ${p.waters} ${p.waters === 1 ? "water" : "waters"}. ${hint}.`;
}

const INK = "#2b2230";

/**
 * A little hand-drawn soil mound with grass blades at the plant's root. It is drawn over the bottom of the stem,
 * so the plant visibly grows out of the soil instead of floating on top of it.
 */
function SoilBase({ width, kind, seed, fresh }: { width: number; kind: Kind; seed: string; fresh: boolean }) {
  const flip = hash01(`flip${seed}`) > 0.5 ? -1 : 1;
  const height = (width * 40) / 120;
  const tuft = kind === "weed" ? "#8da04a" : "#4fbf6a";
  return (
    <svg
      className={`soilBase ${fresh ? "fresh" : ""}`}
      viewBox="-60 -26 120 40"
      width={width}
      height={height}
      style={{ left: -width / 2, top: -height * 0.62 }}
      aria-hidden="true"
      focusable="false"
    >
      <g transform={`scale(${flip} 1)`} strokeLinejoin="round" strokeLinecap="round">
        <path d="M -52 6 Q -50 -8 -28 -11 Q -6 -17 16 -12 Q 44 -9 52 6 Q 0 16 -52 6 Z" fill="#8a5d3f" stroke={INK} strokeWidth="4" />
        <ellipse cx="-24" cy="-1" rx="7" ry="3" fill="#a77a54" />
        <ellipse cx="16" cy="1.5" rx="9" ry="3.2" fill="#6b4430" />
        <circle cx="34" cy="-3" r="3" fill="#a77a54" />
        <circle cx="-8" cy="4" r="2.2" fill="#6b4430" />
        <g fill={tuft} stroke={INK} strokeWidth="3">
          <path d="M -34 -8 Q -43 -22 -30 -31 Q -27 -18 -34 -8 Z" />
          <path d="M 31 -9 Q 41 -21 52 -17 Q 44 -8 31 -9 Z" />
          <path d="M -14 -14 Q -17 -27 -7 -31 Q -5 -21 -14 -14 Z" />
        </g>
      </g>
    </svg>
  );
}

export function PlantNode({ plant, place, reduced, onActivate, onDeactivate, onWater, hint, focused, dimmed }: PlantNodeProps) {
  const growth = useGrowth(plant.fresh, reduced);
  const justArrived = useJustArrived(plant.fresh);
  const aspect = place.width / place.size;
  const waterScale = waterGrowth(plant.waters);
  // head offset from the base, at the current (watered) size
  const hx = (place.headX - place.x) * waterScale;
  const hy = (place.headY - place.y) * waterScale;
  const swayDelay = -hash01(plant.id) * 6;
  return (
    <div
      className={`plantAnchor ${focused ? "focused" : ""} ${dimmed ? "dimmed" : ""}`}
      style={{ translate: `${place.x}px ${place.y}px`, zIndex: focused ? 900 : place.z }}
    >
      <div
        className="plantTilt"
        style={{ rotate: `${place.rot}deg`, scale: (place.size / REF) * waterScale }}
      >
        <button
          type="button"
          className={`plantBtn ${justArrived ? "fresh" : ""}`}
          style={{ width: REF * aspect, height: REF, left: (-REF * aspect) / 2, top: -REF }}
          aria-label={ariaLabelFor(plant, hint)}
          onClick={() => onWater(plant.id)}
          onPointerEnter={() => onActivate(plant.id)}
          onPointerLeave={(e) => {
            // keep the card for a keyboard-focused plant when the mouse merely passes over it
            if (document.activeElement !== e.currentTarget) onDeactivate(plant.id);
          }}
          onFocus={() => onActivate(plant.id)}
          onBlur={() => onDeactivate(plant.id)}
        >
          <span className="pop">
            <span className="sway" style={{ animationDelay: `${swayDelay}s` }}>
              <PlantArt kind={plant.kind} genome={plant.genome} size={REF} growth={growth} seed={plant.id} />
            </span>
          </span>
        </button>
        {justArrived && (
          <span className="puff" aria-hidden="true">
            {Array.from({ length: 9 }, (_, i) => {
              const a = (i / 9) * Math.PI - Math.PI; // spray in a fan above the ground
              const d = 50 + hash01(`${plant.id}p${i}`) * 55;
              return (
                <i
                  key={i}
                  style={{
                    "--dx": `${Math.cos(a) * d}px`,
                    "--dy": `${Math.sin(a) * d * 0.9 - 20}px`,
                    "--sz": `${10 + hash01(`${plant.id}s${i}`) * 14}px`,
                    animationDelay: `${hash01(`${plant.id}d${i}`) * 0.12}s`,
                  } as CSSProperties}
                />
              );
            })}
          </span>
        )}
      </div>
      <SoilBase
        width={Math.max(60, Math.min(180, place.size * waterScale * 0.58))}
        kind={plant.kind}
        seed={plant.id}
        fresh={justArrived}
      />
      {justArrived && (
        <div className="nameTagAnchor" style={{ translate: `${hx}px ${hy - place.size * waterScale * 0.25}px` }}>
          <span className="nameTag" style={{ background: plant.author.color }}>
            {KIND_INFO[plant.kind].emoji} {plant.author.name}
          </span>
        </div>
      )}
      {focused && (
        <div className="nameTagAnchor" style={{ translate: `${hx}px ${hy - place.size * waterScale * 0.3}px` }} aria-hidden="true">
          <svg className="focusMark" viewBox="0 0 40 40" width="40" height="40">
            <path d="M 6 8 L 34 8 L 20 34 Z" fill="#ffd23f" stroke="#2b2230" strokeWidth="4" strokeLinejoin="round" />
          </svg>
        </div>
      )}
      {plant.rain > 0 && (
        <div className="rainAnchor" key={plant.rain} style={{ translate: `${hx}px ${hy}px` }} aria-hidden="true">
          <svg className="can" viewBox="0 0 90 70" width="72" height="56">
            <path d="M 10 22 L 54 22 L 58 62 L 14 62 Z" fill="#7cc4ff" stroke="#2b2230" strokeWidth="4" strokeLinejoin="round" />
            <path d="M 54 30 L 82 12 L 86 20 L 56 42" fill="#7cc4ff" stroke="#2b2230" strokeWidth="4" strokeLinejoin="round" />
            <path d="M 12 30 Q -6 26 10 50" fill="none" stroke="#2b2230" strokeWidth="4" strokeLinecap="round" />
          </svg>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <i key={i} className="drop" style={{ left: `${-34 + i * 7}px`, animationDelay: `${i * 0.12}s` }} />
          ))}
          <b className="plusOne">+1 💧</b>
        </div>
      )}
    </div>
  );
}

/** A faint seedling that marks where a typing peer's note is about to grow. */
export function GhostSprout({ place, color, name, kind }: { place: Placement; color: string; name: string; kind: Kind }) {
  return (
    <div className="plantAnchor ghost" style={{ translate: `${place.x}px ${place.y}px`, zIndex: place.z }} aria-hidden="true">
      <div className="plantTilt" style={{ rotate: `${place.rot * 0.3}deg`, scale: Math.max(0.5, place.size / REF) * 1.1 }}>
        <svg className="sprout" viewBox="0 0 100 140" width="100" height="140" style={{ left: -50, top: -140 }}>
          <path d="M 50 138 Q 46 100 50 72" fill="none" stroke={color} strokeWidth="6" strokeLinecap="round" strokeDasharray="2 10" />
          <path d="M 50 86 Q 22 84 16 58 Q 44 54 50 86 Z" fill="#fff" fillOpacity="0.55" stroke={color} strokeWidth="5" strokeDasharray="8 7" strokeLinejoin="round" />
          <path d="M 50 74 Q 78 72 84 46 Q 56 42 50 74 Z" fill="#fff" fillOpacity="0.55" stroke={color} strokeWidth="5" strokeDasharray="8 7" strokeLinejoin="round" />
          <text x="50" y="30" textAnchor="middle" fontSize="26">{KIND_INFO[kind].emoji}</text>
        </svg>
      </div>
      <div className="nameTagAnchor" style={{ translate: `${place.headX - place.x}px ${place.headY - place.y + 10}px` }}>
        <span className="nameTag ghostTag" style={{ borderColor: color }}>{name}...</span>
      </div>
    </div>
  );
}
