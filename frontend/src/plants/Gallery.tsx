// Dev gallery for the procedural plants. Mounted by the app shell at `#/gallery` (default export).
// - growth slider (drives every plant below)
// - ~60 seeded sample genomes per kind
// - "similar sentences -> similar plants": interpolate between two genomes
// - single-plant genome editor with 16 sliders (to see what each index does)

import { useState } from "react";
import type { Kind } from "../protocol";
import { PlantArt } from "./PlantArt";
import { ARCHETYPES, archetypeOf } from "./genome";
import { Rng, hash32 } from "./rng";

const KINDS: Kind[] = ["flower", "weed", "seed"];
const TRAITS = [
  "hue",
  "sat/light",
  "count",
  "length",
  "width",
  "roundness",
  "stem height",
  "curvature",
  "leaf count",
  "leaf size",
  "centre/bulb",
  "droop/lean",
  "spikiness",
  "layers/ruffle",
  "wobble",
  "accent",
];

/** Roughly what real embedding-derived genomes look like: spread over ~[0.05, 0.95], a bit bell-shaped. */
export function sampleGenome(kind: Kind, i: number): number[] {
  const r = new Rng(hash32(kind + ":gallery") + i * 7919);
  return Array.from({ length: 16 }, () => {
    const x = (r.next() + r.next() + r.next() - 1.5) * 2.2;
    return Math.round((1 / (1 + Math.exp(-x * 1.4))) * 0.9 * 10000 + 500) / 10000;
  });
}

const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round((v + (b[i] - v) * t) * 10000) / 10000);

const css = `
.fp-gallery { font-family: var(--font, "Libron", Georgia, serif); color: #2b2118; background: #fbf4e4; padding: 16px 20px 60px; min-height: 100vh; box-sizing: border-box; }
.fp-gallery h1 { margin: 0 0 4px; }
.fp-gallery h2 { margin: 28px 0 8px; text-transform: capitalize; }
.fp-gallery .bar { position: sticky; top: 0; z-index: 5; background: #fbf4e4ee; padding: 8px 0; display: flex; gap: 16px; align-items: center; flex-wrap: wrap; border-bottom: 2px dashed #2b211833; }
.fp-gallery .grid { display: grid; gap: 4px 8px; align-items: end; }
.fp-gallery .cell { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; font-size: 10px; opacity: .95; }
.fp-gallery .cell small { opacity: .5; }
.fp-gallery .row { display: flex; align-items: flex-end; gap: 6px; overflow-x: auto; padding-bottom: 6px; }
.fp-gallery button, .fp-gallery select { font: inherit; border: 2px solid #2b2118; background: #fff8; border-radius: 10px; padding: 3px 10px; cursor: pointer; }
.fp-gallery .editor { display: grid; grid-template-columns: 1fr minmax(220px, 320px); gap: 24px; align-items: end; }
.fp-gallery .sl { display: grid; grid-template-columns: 90px 1fr 38px; gap: 6px; font-size: 12px; align-items: center; }
`;

export default function Gallery() {
  const [growth, setGrowth] = useState(1);
  const [size, setSize] = useState(120);
  const [pairSeed, setPairSeed] = useState(1);
  const [edKind, setEdKind] = useState<Kind>("flower");
  const [edGenome, setEdGenome] = useState<number[]>(() => sampleGenome("flower", 3));
  const [count, setCount] = useState(60);
  const [rolls, setRolls] = useState(0);

  return (
    <div className="fp-gallery">
      <style>{css}</style>
      <h1>Flowerpot plant gallery</h1>
      <div className="bar">
        <label>
          growth&nbsp;
          <input type="range" min={0} max={1} step={0.005} value={growth} onChange={(e) => setGrowth(Number(e.target.value))} />
          &nbsp;{growth.toFixed(2)}
        </label>
        <label>
          size&nbsp;
          <select value={size} onChange={(e) => setSize(Number(e.target.value))}>
            {[60, 90, 120, 160, 220].map((s) => (
              <option key={s} value={s}>
                {s}px
              </option>
            ))}
          </select>
        </label>
        <label>
          per kind&nbsp;
          <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {[12, 24, 60, 100].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <button onClick={() => setGrowth(0)}>0</button>
        <button onClick={() => setGrowth(1)}>1</button>
      </div>

      <h2>Genome editor</h2>
      <div className="editor">
        <div className="row" style={{ minHeight: 260, justifyContent: "center" }}>
          <PlantArt kind={edKind} genome={edGenome} size={Math.max(size, 220)} growth={growth} seed="editor" />
          <div style={{ fontSize: 12 }}>
            {edKind} / {ARCHETYPES[edKind][archetypeOf(edKind, edGenome)]}
          </div>
        </div>
        <div>
          <div style={{ marginBottom: 8, display: "flex", gap: 6 }}>
            {KINDS.map((k) => (
              <button key={k} style={{ background: k === edKind ? "#ffd84d" : undefined }} onClick={() => setEdKind(k)}>
                {k}
              </button>
            ))}
            <button onClick={() => {
                setRolls(rolls + 1);
                setEdGenome(sampleGenome(edKind, 1000 + rolls));
              }}
            >
              next sample</button>
          </div>
          {TRAITS.map((name, i) => (
            <label className="sl" key={i}>
              <span>
                {i} {name}
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={edGenome[i]}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setEdGenome((g) => g.map((x, j) => (j === i ? v : x)));
                }}
              />
              <span>{edGenome[i].toFixed(2)}</span>
            </label>
          ))}
        </div>
      </div>

      <h2>Similar sentences, similar plants</h2>
      <div style={{ marginBottom: 6 }}>
        <button onClick={() => setPairSeed((s) => s + 1)}>new pair</button> interpolating genome A to genome B in 9 steps (same wobble seed, so only the genome changes)
      </div>
      {KINDS.map((kind) => {
        const a = sampleGenome(kind, pairSeed * 2);
        const b = sampleGenome(kind, pairSeed * 2 + 1);
        return (
          <div key={kind} className="row">
            {Array.from({ length: 9 }, (_, i) => {
              const t = i / 8;
              return (
                <div className="cell" key={i}>
                  <PlantArt kind={kind} genome={mix(a, b, t)} size={size} growth={growth} seed="mix" />
                  <small>{t.toFixed(2)}</small>
                </div>
              );
            })}
          </div>
        );
      })}

      {KINDS.map((kind) => (
        <section key={kind}>
          <h2>
            {kind}s ({count})
          </h2>
          <div className="grid" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${Math.round(size * 0.9)}px, 1fr))` }}>
            {Array.from({ length: count }, (_, i) => {
              const g = sampleGenome(kind, i);
              return (
                <div className="cell" key={i}>
                  <PlantArt kind={kind} genome={g} size={size} growth={growth} seed={`${kind}${i}`} />
                  <small>{ARCHETYPES[kind][archetypeOf(kind, g)]}</small>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
