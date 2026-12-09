import { lazy, Suspense } from "react";
import { useStoredName } from "./identity";
import { Landing, NamePrompt } from "./Landing";
import { useLocationKey } from "./nav";
import { Room } from "./Room";
import { SLUG_RE } from "./util";

const Gallery = lazy(() => import("./plants/Gallery"));

export function App() {
  const loc = useLocationKey();
  const name = useStoredName();

  if (loc.includes("#/gallery")) {
    return (
      <Suspense fallback={<p className="loading">Loading gallery...</p>}>
        <Gallery />
      </Suspense>
    );
  }

  const m = /^\/r\/([^/?#]+)/.exec(loc);
  const room = m ? decodeURIComponent(m[1]).toLowerCase() : null;
  if (room && SLUG_RE.test(room)) {
    return name ? <Room key={room} room={room} name={name} /> : <NamePrompt room={room} />;
  }
  return <Landing />;
}
