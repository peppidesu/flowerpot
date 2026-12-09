import { useSyncExternalStore } from "react";
import { cleanName } from "./util";

const KEY = "flowerpot:name";
const EVT = "flowerpot:name-changed";

function read(): string {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveName(name: string): void {
  try {
    localStorage.setItem(KEY, cleanName(name));
  } catch {
    /* private mode: ignore */
  }
  window.dispatchEvent(new Event(EVT));
}

function subscribe(cb: () => void): () => void {
  window.addEventListener("storage", cb);
  window.addEventListener(EVT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(EVT, cb);
  };
}

const UID_KEY = "flowerpot:uid";

/**
 * Persistent random id for this browser: ties room ownership, "done", your own notes and your water budget
 * to you across reloads. Only ever sent in the WebSocket handshake (the server never broadcasts it).
 */
export function browserUid(): string {
  try {
    const existing = localStorage.getItem(UID_KEY);
    if (existing && /^[A-Za-z0-9-]{16,64}$/.test(existing)) return existing;
    const fresh = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(UID_KEY, fresh);
    return fresh;
  } catch {
    // storage unavailable (private mode): an identity for this page load only
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  }
}

export function useStoredName(): string {
  return useSyncExternalStore(subscribe, read, () => "");
}
