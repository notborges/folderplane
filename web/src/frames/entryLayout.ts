import type { ListColumn, ListColumns, Rect, ViewMode } from "../board/model";

// List rows and grid tiles have fixed sizes, so where an entry sits can be
// computed from its index. Marquee selection and scroll-into-view use this
// instead of measuring DOM nodes, which virtualization may not have rendered.

export const LIST_ROW_HEIGHT = 30;

/**
 * A tile is its thumbnail plus padding, the name and the detail line
 * (EntryGrid.module.css), so the frame's thumbnail size sets both.
 */
export function gridMetrics(thumbSize: number): { rowHeight: number; minColumnWidth: number } {
  return { rowHeight: thumbSize + 58, minColumnWidth: thumbSize + 34 };
}

export function rowHeightFor(view: ViewMode, thumbSize: number): number {
  return view === "grid" ? gridMetrics(thumbSize).rowHeight : LIST_ROW_HEIGHT;
}

export interface EntryLayout {
  view: ViewMode;
  columns: number;
  /** Inner width of the scroll area in CSS pixels (unscaled). */
  width: number;
  rowHeight: number;
}

export function entryRect(layout: EntryLayout, index: number): Rect {
  const height = layout.rowHeight;
  if (layout.view === "list") return { x: 0, y: index * height, width: layout.width, height };
  const columnWidth = layout.width / layout.columns;
  return {
    x: (index % layout.columns) * columnWidth,
    y: Math.floor(index / layout.columns) * height,
    width: columnWidth,
    height,
  };
}

/** Indices of entries whose cell intersects `rect` (content coordinates). */
export function entriesInRect(layout: EntryLayout, count: number, rect: Rect): number[] {
  const height = layout.rowHeight;
  const firstRow = Math.max(0, Math.floor(rect.y / height));
  const lastRow = Math.floor((rect.y + rect.height) / height);
  const hits: number[] = [];
  for (let row = firstRow; row <= lastRow; row += 1) {
    for (let column = 0; column < layout.columns; column += 1) {
      const index = row * layout.columns + column;
      if (index >= count) return hits;
      const cell = entryRect(layout, index);
      if (cell.x < rect.x + rect.width && cell.x + cell.width > rect.x) hits.push(index);
    }
  }
  return hits;
}

/** Room the name column always keeps; other columns drop out (kind first) before it gets narrower. */
const NAME_MIN_WIDTH = 160;
const COLUMN_GAP = 12;
/** Row padding plus the list's inset (EntryList.module.css). */
const ROW_PADDING = 30;
const DROP_ORDER: readonly ListColumn[] = ["kind", "modified", "size"];

/** The chosen list columns that fit beside the name in `width`. */
export function fittingColumns(columns: ListColumns, width: number): ListColumn[] {
  let shown = [...columns.shown];
  const needed = () => NAME_MIN_WIDTH + ROW_PADDING + shown.reduce((sum, column) => sum + columns.widths[column] + COLUMN_GAP, 0);
  for (const column of DROP_ORDER) {
    if (width === 0 || needed() <= width) break;
    shown = shown.filter(item => item !== column);
  }
  return shown;
}

export const COLUMN_LABELS: Record<ListColumn, string> = { modified: "Modified", size: "Size", kind: "Kind" };
