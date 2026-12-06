import { useSyncExternalStore } from "react";
import { readStorage, writeStorage } from "../lib/storage";

/** How listings show modification dates: "3 hours ago", or the date and time. A preference for every frame. */
export type DateStyle = "relative" | "exact";

const STORAGE_KEY = "filecanvas.dates";
const listeners = new Set<() => void>();
let current: DateStyle = readStorage(STORAGE_KEY) === "exact" ? "exact" : "relative";

export function getDateStyle(): DateStyle {
  return current;
}

export function setDateStyle(style: DateStyle): void {
  current = style;
  writeStorage(STORAGE_KEY, style);
  listeners.forEach(listener => listener());
}

export function useDateStyle(): DateStyle {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getDateStyle,
  );
}
