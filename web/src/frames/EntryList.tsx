import { memo, type CSSProperties, type PointerEvent } from "react";
import { COLUMN_WIDTH, type ListColumn, type ListColumns } from "../board/model";
import type { DateStyle } from "../files/dateStyle";
import { kindLabel } from "../files/fileTypes";
import { FileIcon } from "../files/FileIcon";
import { formatExact, formatModified, formatSize, formatTimestamp } from "../files/format";
import type { SortState } from "../files/sort";
import type { Entry } from "../files/types";
import { cx } from "../lib/cx";
import { startPointerDrag } from "../lib/pointerDrag";
import { Icon } from "../ui/Icon";
import { COLUMN_LABELS, LIST_ROW_HEIGHT } from "./entryLayout";
import type { EntryViewProps } from "./entryView";
import { RenameField } from "./RenameField";
import styles from "./EntryList.module.css";

const COLUMN_CLASS: Record<ListColumn, string | undefined> = {
  modified: styles.modifiedCell,
  size: styles.sizeCell,
  kind: styles.kindCell,
};

/** Header and rows share one grid: the name takes what the shown columns leave. */
function columnTemplate(shown: readonly ListColumn[], widths: ListColumns["widths"]): CSSProperties {
  return { gridTemplateColumns: ["minmax(0, 1fr)", ...shown.map(column => `${widths[column]}px`)].join(" ") };
}

interface ListHeaderProps {
  sort: SortState;
  /** The columns that fit, in order. */
  shown: readonly ListColumn[];
  widths: ListColumns["widths"];
  onSort: (key: SortState["key"]) => void;
  onResize: (column: ListColumn, width: number) => void;
  /** Right-click: choose which columns show. */
  onMenu: (at: { x: number; y: number }) => void;
}

export function ListHeader({ sort, shown, widths, onSort, onResize, onMenu }: ListHeaderProps) {
  const cells = [{ key: "name" as const, label: "Name", className: styles.nameCell }, ...shown.map(column => ({ key: column, label: COLUMN_LABELS[column], className: COLUMN_CLASS[column] }))];

  // Columns sit right of the flexible name, so each resizes from its left edge: dragging left widens it.
  function beginResize(event: PointerEvent<HTMLSpanElement>, column: ListColumn) {
    event.preventDefault();
    event.stopPropagation();
    const header = event.currentTarget.parentElement!;
    // Frames are scaled with the board; pointer travel is in screen pixels.
    const scale = header.getBoundingClientRect().width / header.offsetWidth || 1;
    const start = widths[column];
    startPointerDrag(event, {
      cursor: "col-resize",
      onMove: dx => onResize(column, Math.round(Math.min(COLUMN_WIDTH.max, Math.max(COLUMN_WIDTH.min, start - dx / scale)))),
    });
  }

  return (
    <div
      className={styles.header}
      role="row"
      style={columnTemplate(shown, widths)}
      onContextMenu={event => {
        event.preventDefault();
        event.stopPropagation();
        onMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      {cells.map(column => {
        const active = sort.key === column.key;
        return (
          <span key={column.key} className={cx(styles.headerCell, column.className)}>
            {column.key !== "name" && (
              <span
                className={styles.resize}
                role="separator"
                aria-orientation="vertical"
                aria-label={`Resize ${column.label}`}
                onPointerDown={event => beginResize(event, column.key as ListColumn)}
                onDoubleClick={() => onResize(column.key as ListColumn, COLUMN_WIDTH.min)}
              />
            )}
            <button
              type="button"
              role="columnheader"
              className={styles.headerButton}
              data-active={active || undefined}
              aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}
              onClick={() => onSort(column.key)}
            >
              {column.label}
              {active && <Icon name={sort.direction === "asc" ? "chevronUp" : "chevronDown"} size="xs" />}
            </button>
          </span>
        );
      })}
    </div>
  );
}

interface EntryListProps extends EntryViewProps {
  shown: readonly ListColumn[];
  widths: ListColumns["widths"];
  dates: DateStyle;
}

export const EntryList = memo(function EntryList({ entries, start, end, offsetTop, totalHeight, selected, focus, idPrefix, now, shown, widths, dates, rename, moving }: EntryListProps) {
  const template = columnTemplate(shown, widths);
  function cell(column: ListColumn, entry: Entry) {
    switch (column) {
      case "modified":
        return (
          <span key={column} className={cx(styles.cell, styles.modifiedCell)} title={formatTimestamp(entry.modifiedAt)}>
            {dates === "exact" ? formatExact(entry.modifiedAt) : formatModified(entry.modifiedAt, now)}
          </span>
        );
      case "size":
        return <span key={column} className={cx(styles.cell, styles.sizeCell)}>{moving.has(entry.path) ? "Moving…" : entry.kind === "directory" ? "—" : formatSize(entry.size)}</span>;
      case "kind":
        return <span key={column} className={cx(styles.cell, styles.kindCell)}>{kindLabel(entry)}</span>;
    }
  }
  return (
    <div className={styles.rows} style={{ height: totalHeight }}>
      <div style={{ transform: `translateY(${offsetTop}px)` }}>
        {entries.slice(start, end).map((entry, offset) => {
          const index = start + offset;
          return (
            <div
              key={entry.path}
              id={`${idPrefix}-${index}`}
              role="option"
              aria-selected={selected.has(entry.path)}
              className={styles.row}
              data-entry-index={index}
              data-entry-path={entry.path}
              data-drop-path={entry.kind === "directory" ? entry.path : undefined}
              data-focused={entry.path === focus || undefined}
              data-stripe={index % 2 === 1 || undefined}
              data-kind={entry.kind}
              data-moving={moving.has(entry.path) || undefined}
              style={{ ...template, height: LIST_ROW_HEIGHT }}
            >
              <span className={styles.nameCell}>
                <span className={styles.icon} data-thumb="">
                  <FileIcon entry={entry} size={18} />
                </span>
                {rename?.path === entry.path
                  ? <RenameField name={entry.name} isFolder={entry.kind === "directory"} variant="list" onSubmit={name => rename.submit(entry, name)} onCancel={rename.cancel} />
                  : <span className={styles.name} data-name="">{entry.name}</span>}
              </span>
              {shown.map(column => cell(column, entry))}
            </div>
          );
        })}
      </div>
    </div>
  );
});
