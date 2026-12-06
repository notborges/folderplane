import type { Entry } from "../files/types";

// Pure selection rules for a folder listing. Paths identify entries so the
// selection survives re-sorting and refreshes.

export interface Selection {
  selected: ReadonlySet<string>;
  anchor: string | null;
  focus: string | null;
}

export type ClickMode = "replace" | "toggle" | "range";

export function clickModeFor(event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }): ClickMode {
  if (event.shiftKey) return "range";
  if (event.metaKey || event.ctrlKey) return "toggle";
  return "replace";
}

export function selectByClick(selection: Selection, entries: readonly Entry[], path: string, mode: ClickMode): Selection {
  if (mode === "toggle") {
    const selected = new Set(selection.selected);
    if (selected.has(path)) selected.delete(path);
    else selected.add(path);
    return { selected, anchor: path, focus: path };
  }
  if (mode === "range" && selection.anchor) {
    return { selected: new Set(rangeBetween(entries, selection.anchor, path)), anchor: selection.anchor, focus: path };
  }
  return { selected: new Set([path]), anchor: path, focus: path };
}

/** Moves keyboard focus; with `extend` the range grows from the anchor. */
export function selectByStep(selection: Selection, entries: readonly Entry[], delta: number, extend: boolean): Selection {
  if (entries.length === 0) return selection;
  const current = selection.focus ? entries.findIndex(entry => entry.path === selection.focus) : -1;
  const index = current < 0
    ? (delta >= 0 ? 0 : entries.length - 1)
    : Math.min(entries.length - 1, Math.max(0, current + delta));
  const path = entries[index]!.path;
  if (extend && selection.anchor) {
    return { selected: new Set(rangeBetween(entries, selection.anchor, path)), anchor: selection.anchor, focus: path };
  }
  return { selected: new Set([path]), anchor: path, focus: path };
}

export function rangeBetween(entries: readonly Entry[], from: string, to: string): string[] {
  const a = entries.findIndex(entry => entry.path === from);
  const b = entries.findIndex(entry => entry.path === to);
  if (a < 0 || b < 0) return [to];
  const [start, end] = a <= b ? [a, b] : [b, a];
  return entries.slice(start, end + 1).map(entry => entry.path);
}

/**
 * Type-to-select. A single key starts after the focused item so repeating a
 * letter cycles through matches; longer prefixes include the focused item.
 */
export function findTypeahead(entries: readonly Entry[], query: string, focus: string | null): number {
  const prefix = query.toLocaleLowerCase();
  if (!prefix || entries.length === 0) return -1;
  const current = focus ? entries.findIndex(entry => entry.path === focus) : -1;
  const start = prefix.length === 1 ? current + 1 : Math.max(current, 0);
  for (let offset = 0; offset < entries.length; offset += 1) {
    const index = (start + offset) % entries.length;
    if (entries[index]!.name.toLocaleLowerCase().startsWith(prefix)) return index;
  }
  return -1;
}
