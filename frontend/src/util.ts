import type { Kind, Plant } from "./protocol";

const ADJECTIVES = [
  "sleepy", "fuzzy", "sunny", "grumpy", "bouncy", "dizzy", "cosy", "wobbly", "mellow", "giddy",
  "tiny", "soggy", "plucky", "zesty", "breezy", "dreamy", "crispy", "sassy", "shy", "jolly",
];
const NOUNS = [
  "radish", "turnip", "pumpkin", "acorn", "daisy", "clover", "mushroom", "pickle", "sprout", "snail",
  "beetle", "tulip", "cactus", "pebble", "bumblebee", "carrot", "fern", "tadpole", "moss", "pansy",
];
const NAME_ADJ = ["Fuzzy", "Sleepy", "Sunny", "Cosy", "Bouncy", "Giddy", "Dizzy", "Plucky", "Breezy", "Jolly"];
const NAME_NOUN = ["Otter", "Radish", "Hedgehog", "Daisy", "Beetle", "Sprout", "Acorn", "Snail", "Tulip", "Moth"];

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

/**
 * Room names double as the only access control (anyone with the link can join), so the generated ones end in
 * 6 random base-36 characters from the CSPRNG: ~10^12 combinations instead of the ~36k that
 * adjective-noun-NN gave, which could be enumerated against /api/rooms/:room in minutes.
 */
export function randomSlug(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  const tail = Array.from(bytes, (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
  return `${pick(ADJECTIVES)}-${pick(NOUNS)}-${tail}`;
}

/**
 * Avatar initials: first letter of the first and last word ("Fuzzy Otter" -> "FO"); a single word gives its
 * first two letters ("Pim" -> "PI"). Counts code points, so emoji / accented letters aren't split.
 */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const chars = (w: string) => Array.from(w);
  if (words.length === 0) return "?";
  const out = words.length >= 2 ? chars(words[0])[0] + chars(words[words.length - 1])[0] : chars(words[0]).slice(0, 2).join("");
  return out.toLocaleUpperCase();
}

export function randomName(): string {
  return `${pick(NAME_ADJ)} ${pick(NAME_NOUN)}`;
}

export const SLUG_RE = /^[a-z0-9-]{1,32}$/;

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+/, "")
    .slice(0, 32)
    .replace(/-+$/, "");
}

export function cleanName(input: string): string {
  return input.replace(/\s+/g, " ").trim().slice(0, 24);
}

export function clamp01(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

export const KIND_INFO: Record<Kind, { emoji: string; label: string; plural: string; verb: string; placeholder: string }> = {
  flower: { emoji: "🌸", label: "Flower", plural: "flowers", verb: "a flower", placeholder: "Something that went well..." },
  weed: { emoji: "🌿", label: "Weed", plural: "weeds", verb: "a weed", placeholder: "Something that bugged you..." },
  seed: { emoji: "🌰", label: "Seed", plural: "seeds", verb: "a seed", placeholder: "A great idea worth planting..." },
};

export function toMarkdown(room: string, plants: Plant[]): string {
  const sections: [Kind, string][] = [
    ["flower", "🌸 Flowers"],
    ["weed", "🌱 Weeds"],
    ["seed", "💡 Seeds"],
  ];
  const lines = [`# Flowerpot retro: ${room}`, ""];
  for (const [kind, title] of sections) {
    const items = plants
      .filter((p) => p.kind === kind)
      .sort((a, b) => b.waters - a.waters || a.createdAt - b.createdAt);
    lines.push(`## ${title}`, "");
    if (items.length === 0) lines.push("_Nothing here yet._");
    for (const p of items) {
      lines.push(`- ${p.text.replace(/\s*\n\s*/g, " ")} (${p.author.name}, ${p.waters} 💧)`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

/** Cheap deterministic string hash -> [0,1) */
export function hash01(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return ((h >>> 0) % 100000) / 100000;
}

/**
 * Copy text to the clipboard. The async Clipboard API only exists in secure contexts (https or
 * localhost), so on a plain-http LAN deployment fall back to a hidden textarea + execCommand.
 * Resolves to whether the copy worked.
 */
export async function copyText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* permission denied etc.: try the fallback */
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok: boolean;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}
