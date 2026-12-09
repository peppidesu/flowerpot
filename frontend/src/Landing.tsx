import { useState } from "react";
import { saveName, useStoredName } from "./identity";
import { navigate } from "./nav";
import { PlantArt } from "./plants";
import { cleanName, randomName, randomSlug, slugify, SLUG_RE } from "./util";

const SAMPLE_FLOWER = [0.82, 0.3, 0.7, 0.6, 0.55, 0.7, 0.5, 0.4, 0.5, 0.6, 0.6, 0.3, 0.2, 0.7, 0.4, 0.6];
const SAMPLE_SEED = [0.3, 0.6, 0.4, 0.5, 0.5, 0.5, 0.5, 0.5, 0.4, 0.5, 0.7, 0.5, 0.3, 0.5, 0.5, 0.8];
const SAMPLE_WEED = [0.6, 0.4, 0.8, 0.5, 0.3, 0.3, 0.6, 0.7, 0.7, 0.6, 0.4, 0.8, 0.9, 0.3, 0.6, 0.7];

export function Landing() {
  const stored = useStoredName();
  const [name, setName] = useState(() => stored || randomName());
  const [slug, setSlug] = useState(() => randomSlug());
  const valid = SLUG_RE.test(slug) && cleanName(name).length > 0;

  const go = () => {
    if (!valid) return;
    saveName(name);
    navigate(`/r/${slug}`);
  };

  return (
    <main className="landing">
      <div className="hero" aria-hidden="true">
        <div className="heroPlants">
          <PlantArt kind="weed" genome={SAMPLE_WEED} size={120} seed="hero-w" className="hw" />
          <PlantArt kind="flower" genome={SAMPLE_FLOWER} size={230} seed="hero-f" className="hf" />
          <PlantArt kind="seed" genome={SAMPLE_SEED} size={130} seed="hero-s" className="hs" />
        </div>
        <svg className="heroPot" viewBox="0 0 320 150" width="320" height="150">
          <path d="M 20 10 L 300 10 L 276 138 Q 274 146 262 146 L 58 146 Q 46 146 44 138 Z" fill="#e5774f" stroke="#2b2230" strokeWidth="6" strokeLinejoin="round" />
          <rect x="10" y="6" width="300" height="36" rx="14" fill="#f08c5f" stroke="#2b2230" strokeWidth="6" />
        </svg>
      </div>

      <form
        className="landingCard"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <h1>Flowerpot</h1>
        <p className="tagline">
          A tiny shared garden for your team retro. <b>Flowers</b> for what went well, <b>weeds</b> for what bugged you,{" "}
          <b>seeds</b> for great ideas.
        </p>

        <label className="field">
          <span>What should we call you?</span>
          <input value={name} maxLength={24} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoComplete="nickname" />
        </label>

        <label className="field">
          <span>Garden (room) name</span>
          <div className="row">
            <input
              value={slug}
              maxLength={32}
              onChange={(e) => setSlug(slugify(e.target.value))}
              placeholder="sleepy-radish-42"
              spellCheck={false}
              autoCapitalize="off"
            />
            <button type="button" className="btn dice" onClick={() => setSlug(randomSlug())} aria-label="Pick a random room name" title="Random room name">
              🎲
            </button>
          </div>
        </label>

        <button type="submit" className="btn go" disabled={!valid}>
          Start growing
        </button>
        <p className="fine">Creating and joining are the same thing: share the link and your team hops right in.</p>
      </form>
    </main>
  );
}

export function NamePrompt({ room }: { room: string }) {
  const [name, setName] = useState(() => randomName());
  const ok = cleanName(name).length > 0;
  return (
    <main className="landing small">
      <form
        className="landingCard"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) saveName(name);
        }}
      >
        <h1>Hi there!</h1>
        <p className="tagline">
          You are joining <b className="roomPill">{room}</b>. What should everyone call you?
        </p>
        <label className="field">
          <span>Your name</span>
          <input value={name} maxLength={24} autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" className="btn go" disabled={!ok}>
          Hop in
        </button>
        <button type="button" className="linkBtn" onClick={() => navigate("/")}>
          Pick a different garden
        </button>
      </form>
    </main>
  );
}
