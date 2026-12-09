// Dev tool: HTML strip of one plant per kind at several growth values.  npx tsx src/plants/dev/growth.tsx > /tmp/g.html
import { renderToStaticMarkup } from "react-dom/server";
import { PlantArt } from "../PlantArt";
import { sampleGenome } from "../Gallery";
import type { Kind } from "../../protocol";

const rows = (["flower", "weed", "seed"] as Kind[]).map((k) => (
  <div key={k} style={{ display: "flex", alignItems: "flex-end", gap: 10, height: 220 }}>
    {[0.1, 0.25, 0.4, 0.55, 0.65, 0.75, 0.85, 1].map((g) => (
      <PlantArt key={g} kind={k} genome={sampleGenome(k, 4)} size={200} growth={g} seed="g" />
    ))}
  </div>
));
console.log(`<!doctype html><meta charset=utf-8><body style="margin:0;background:#fbf4e4">${renderToStaticMarkup(<div>{rows}</div>)}`);
