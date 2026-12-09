// Shared wire types — see /SPEC.md. Owned by the app shell.
export type Kind = "flower" | "weed" | "seed";
export interface Peer { id: string; name: string; color: string }
export interface Plant {
  id: string; kind: Kind; text: string;
  author: { name: string; color: string };
  genome: number[]; slot: number; waters: number; createdAt: number;
  /** pseudonymous author id: equals `you.tag` for your own notes */
  authorTag: string;
}
/** The receiving peer, with its own author tag. */
export interface You extends Peer { tag: string }
/** Shared retro state. `owners` / `done`: connected peer ids. */
export interface RoomMeta { locked: boolean; focus: string | null; owners: string[]; done: string[] }
export interface RoomState { room: string; plants: Plant[] }

export const REACTIONS = ["laugh", "heart", "thumbs-up"] as const;
export type ReactionIcon = (typeof REACTIONS)[number];
export const MAX_TEXT = 280;

export type PeerWithPos = Peer & { x: number; y: number };

/** Server -> client */
export type ServerMsg =
  | { t: "welcome"; you: You; peers: PeerWithPos[]; plants: Plant[]; room: RoomMeta; waterUsed: number }
  | { t: "room"; room: RoomMeta }
  | { t: "budget"; used: number }
  | { t: "peer_join"; peer: Peer }
  | { t: "peer_leave"; id: string }
  | { t: "cursor"; id: string; x: number; y: number }
  | { t: "typing"; id: string; kind: Kind | null }
  | { t: "plant_added"; plant: Plant }
  | { t: "plant_updated"; plant: Plant }
  | { t: "plant_removed"; id: string }
  | { t: "plant_watered"; id: string; waters: number; by: string }
  | { t: "reaction"; id: string; icon: ReactionIcon; x: number; y: number }
  | { t: "error"; message: string };

/** Client -> server */
export type ClientMsg =
  | { t: "cursor"; x: number; y: number }
  | { t: "typing"; kind: Kind | null }
  | { t: "add_plant"; kind: Kind; text: string }
  | { t: "water"; id: string }
  | { t: "edit_plant"; id: string; kind: Kind; text: string }
  | { t: "remove_plant"; id: string }
  | { t: "reaction"; icon: ReactionIcon; x: number; y: number }
  | { t: "done"; done: boolean }
  | { t: "lock"; locked: boolean }
  | { t: "focus"; id: string | null }
  | { t: "transfer_owner"; to: string };
