// Dev tool: prints an HTML contact sheet to stdout (static markup).
//   npx tsx src/plants/dev/sheet.tsx flower 24 160 [seedoffset] > /tmp/sheet.html
import { renderToStaticMarkup } from "react-dom/server";
import { PlantArt } from "../PlantArt";
import { Rng } from "../rng";
import { archetypeOf } from "../genome";
import type { Kind } from "../../protocol";

declare const process: { argv: string[] };
const [kind, nStr, sizeStr, offStr, archStr] = process.argv.slice(2);
const n = Number(nStr ?? 24);
const size = Number(sizeStr ?? 160);
const off = Number(offStr ?? 0);

function genome(i: number): number[] {
  const r = new Rng(1000 + i + off * 977);
  for (;;) {
    const g = Array.from({ length: 16 }, () => Math.round((0.05 + 0.9 * r.next()) * 10000) / 10000);
    if (archStr === undefined || archetypeOf(kind as Kind, g) === Number(archStr)) return g;
  }
}

const cells = [];
for (let i = 0; i < n; i++) {
  cells.push(
    <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", padding: 8 }}>
      <PlantArt kind={kind as Kind} genome={genome(i)} size={size} seed={"s" + i} />
    </div>,
  );
}
const html = renderToStaticMarkup(
  <div style={{ background: "#fbf4e4", display: "grid", gridTemplateColumns: `repeat(${Math.floor(1500 / (size * 0.9 + 20))}, 1fr)`, width: 1500, alignItems: "end" }}>{cells}</div>,
);
console.log(`<!doctype html><meta charset=utf-8><body style="margin:0">${html}`);
