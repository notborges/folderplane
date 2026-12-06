import { kindLabel } from "./fileTypes";
import type { Entry } from "./types";

export type SortKey = "name" | "modified" | "size" | "kind";
export type SortDirection = "asc" | "desc";

export interface SortState {
  key: SortKey;
  direction: SortDirection;
}

export const SORT_KEYS: readonly SortKey[] = ["name", "modified", "size", "kind"];
export const DEFAULT_SORT: SortState = { key: "name", direction: "asc" };

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function compareNames(a: Entry, b: Entry): number {
  // The code-unit tie break keeps "Notes" and "notes" in a stable order.
  return collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

function compareBy(key: SortKey, a: Entry, b: Entry): number {
  switch (key) {
    case "name": return compareNames(a, b);
    case "modified": return Date.parse(a.modifiedAt) - Date.parse(b.modifiedAt);
    // Folder sizes are metadata, not content totals, so they never rank by size.
    case "size": return a.kind === "directory" || b.kind === "directory" ? 0 : a.size - b.size;
    case "kind": return collator.compare(kindLabel(a), kindLabel(b));
  }
}

/** Folders stay above files; ties fall back to name order. */
export function sortEntries(entries: readonly Entry[], sort: SortState): Entry[] {
  const direction = sort.direction === "asc" ? 1 : -1;
  return [...entries].sort((a, b) => {
    const folderFirst = Number(b.kind === "directory") - Number(a.kind === "directory");
    if (folderFirst !== 0) return folderFirst;
    return direction * (compareBy(sort.key, a, b) || compareNames(a, b));
  });
}

/** Clicking the active column flips it; a new column starts in its natural order. */
export function nextSort(current: SortState, key: SortKey): SortState {
  if (current.key === key) return { key, direction: current.direction === "asc" ? "desc" : "asc" };
  return { key, direction: key === "modified" || key === "size" ? "desc" : "asc" };
}

export function filterEntries(entries: readonly Entry[], query: string): readonly Entry[] {
  const needle = query.trim().toLocaleLowerCase();
  return needle ? entries.filter(entry => entry.name.toLocaleLowerCase().includes(needle)) : entries;
}
