import { memo, type CSSProperties } from "react";
import { formatSize } from "../files/format";
import { FilePreview } from "../thumbnails/FilePreview";
import { THUMB_SIZE } from "../board/model";
import { gridMetrics } from "./entryLayout";
import { RenameField } from "./RenameField";
import type { EntryViewProps } from "./entryView";
import styles from "./EntryGrid.module.css";

interface EntryGridProps extends EntryViewProps {
  columns: number;
  thumbSize: number;
}

export const EntryGrid = memo(function EntryGrid({ entries, start, end, offsetTop, totalHeight, columns, thumbSize, selected, focus, idPrefix, sourceId, rename, moving }: EntryGridProps) {
  return (
    <div className={styles.grid} style={{ height: totalHeight, "--thumb-size": `${thumbSize}px`, "--thumb-scale": thumbSize / THUMB_SIZE.default } as CSSProperties}>
      <div
        className={styles.tiles}
        style={{ transform: `translateY(${offsetTop}px)`, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridAutoRows: gridMetrics(thumbSize).rowHeight }}
      >
        {entries.slice(start, end).map((entry, offset) => {
          const index = start + offset;
          return (
            <div
              key={entry.path}
              id={`${idPrefix}-${index}`}
              role="option"
              aria-selected={selected.has(entry.path)}
              className={styles.tile}
              data-entry-index={index}
              data-entry-path={entry.path}
              data-drop-path={entry.kind === "directory" ? entry.path : undefined}
              data-focused={entry.path === focus || undefined}
              data-moving={moving.has(entry.path) || undefined}
              title={entry.name}
            >
              <span className={styles.thumb} data-thumb="">
                <FilePreview sourceId={sourceId} entry={entry} variant="tile" />
              </span>
              {rename?.path === entry.path
                ? <RenameField name={entry.name} isFolder={entry.kind === "directory"} variant="grid" onSubmit={name => rename.submit(entry, name)} onCancel={rename.cancel} />
                : <span className={styles.name} data-name="">{entry.name}</span>}
              <span className={styles.detail}>{moving.has(entry.path) ? "Moving…" : entry.kind === "directory" ? "Folder" : formatSize(entry.size)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
});
