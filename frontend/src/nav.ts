import { useSyncExternalStore } from "react";

const EVT = "flowerpot:navigate";

function subscribe(cb: () => void): () => void {
  window.addEventListener("popstate", cb);
  window.addEventListener("hashchange", cb);
  window.addEventListener(EVT, cb);
  return () => {
    window.removeEventListener("popstate", cb);
    window.removeEventListener("hashchange", cb);
    window.removeEventListener(EVT, cb);
  };
}

export function navigate(path: string): void {
  window.history.pushState({}, "", path);
  window.dispatchEvent(new Event(EVT));
}

/** Current "pathname + search + hash" as a string snapshot (primitive => stable for useSyncExternalStore). */
export function useLocationKey(): string {
  return useSyncExternalStore(
    subscribe,
    () => window.location.pathname + window.location.search + window.location.hash,
    () => "/",
  );
}

export function roomUrl(room: string): string {
  return `${window.location.origin}/r/${room}`;
}
