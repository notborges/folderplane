import { useCallback, useState, type PointerEvent, type ReactNode } from "react";
import type { JobAction } from "../api/jobs";
import type { Source } from "../api/sources";
import { FileIcon } from "../files/FileIcon";
import { describeItems, formatCount } from "../files/format";
import { folderName } from "../files/paths";
import type { Entry } from "../files/types";
import { startPointerDrag } from "../lib/pointerDrag";
import type { FileDragPayload } from "../workspace/WorkspaceContext";
import styles from "./FileDrag.module.css";

type DropTarget =
  | { kind: "board"; allowed: true; label: string }
  | { kind: "folder"; allowed: boolean; label: string; sourceId: string; path: string; element: HTMLElement; action: JobAction; hint?: string }
  | { kind: "none"; allowed: false; label: null };

interface DragState {
  payload: FileDragPayload;
  x: number;
  y: number;
  target: DropTarget;
}

interface FileDragOptions {
  source: (id: string) => Source | undefined;
  onDropOnBoard: (payload: FileDragPayload, clientX: number, clientY: number) => void;
  onTransfer: (action: JobAction, sourceId: string, entries: readonly Entry[], to: { sourceId: string; dir: string }) => void;
}

interface Modifiers {
  altKey: boolean;
  shiftKey: boolean;
}

/** Marks the folder row, path segment or frame a drop would land in. */
function highlight(element: HTMLElement | null) {
  document.querySelectorAll("[data-drop-target]").forEach(item => {
    if (item !== element) item.removeAttribute("data-drop-target");
  });
  element?.setAttribute("data-drop-target", "");
}

/**
 * Pointer-driven file dragging between frames and onto the board. Native
 * HTML5 drag and drop can't show live drop feedback inside a transformed
 * canvas, so drop targets are found by hit-testing: inside a folder frame
 * (`data-drop-zone`), a folder row or path segment (`data-drop-path`), else
 * the frame's own folder; outside frames, the board (`data-board-surface`).
 */
export function useFileDrag({ source, onDropOnBoard, onTransfer }: FileDragOptions) {
  const [drag, setDrag] = useState<DragState | null>(null);

  // As in Finder: dropping in another source copies (⇧ moves instead), and
  // within a source it moves (⌥ copies instead).
  const resolveTarget = useCallback((x: number, y: number, payload: FileDragPayload, keys: Modifiers): DropTarget => {
    const element = document.elementFromPoint(x, y);
    const zone = element?.closest<HTMLElement>('[data-drop-zone="folder"]');
    if (zone) {
      const sourceId = zone.dataset.sourceId ?? "";
      const row = element?.closest<HTMLElement>("[data-drop-path]");
      const into = row && zone.contains(row) ? row : zone;
      const path = (into === zone ? zone.dataset.path : row!.dataset.dropPath) ?? ".";
      const sameSource = sourceId === payload.sourceId;
      const action: JobAction = sameSource ? (keys.altKey ? "copy" : "move") : keys.shiftKey ? "move" : "copy";
      const verb = action === "copy" ? "copy" : "move";
      const hint = sameSource ? (action === "move" ? "⌥ copy instead" : undefined) : action === "copy" ? "⇧ move instead" : undefined;
      const folder = (allowed: boolean, label: string): DropTarget => ({ kind: "folder", allowed, label, sourceId, path, element: into, action, ...(allowed && hint ? { hint } : {}) });
      const name = folderName(path, source(sourceId)?.name ?? sourceId);
      const dragged = payload.entries;
      if (sameSource && dragged.some(entry => entry.path === path)) return folder(false, `Can't ${verb} a folder onto itself`);
      if (sameSource && dragged.some(entry => entry.kind === "directory" && path.startsWith(`${entry.path}/`))) {
        return folder(false, `Can't ${verb} a folder into itself`);
      }
      if (sameSource && action === "move" && path === payload.fromPath) return folder(false, "Already in this folder");
      const to = source(sourceId);
      if (to?.readOnly ?? true) return folder(false, `${to?.name ?? "This source"} is read-only`);
      const from = source(payload.sourceId);
      if (action === "move" && (from?.readOnly ?? true)) return folder(false, `${from?.name ?? "This source"} is read-only, so it can only be copied from`);
      return folder(true, `${action === "copy" ? "Copy" : "Move"} ${describeItems(dragged)} to ${name}`);
    }
    if (element?.closest("[data-board-surface]")) {
      const count = payload.entries.length;
      return { kind: "board", allowed: true, label: count === 1 ? "Pin to board" : `Pin ${count} items to board` };
    }
    return { kind: "none", allowed: false, label: null };
  }, [source]);

  const begin = useCallback((event: PointerEvent, getPayload: () => FileDragPayload | null, onTap?: () => void) => {
    let payload: FileDragPayload | null = null;
    let last: { x: number; y: number } | null = null;
    const root = document.documentElement;
    const show = (x: number, y: number, keys: Modifiers) => {
      if (!payload) return;
      last = { x, y };
      const target = resolveTarget(x, y, payload, keys);
      highlight(target.kind === "folder" && target.allowed ? target.element : null);
      // Pinning adds a reference and copying adds files, so both get the "copy" arrow; refused targets say no.
      root.style.cursor = !target.allowed && target.kind !== "none" ? "no-drop"
        : target.kind === "board" || (target.kind === "folder" && target.action === "copy") ? "copy" : "grabbing";
      setDrag({ payload, x, y, target });
    };
    // Pressing or letting go of ⇧ or ⌥ changes what a drop does without moving the pointer.
    const onKey = (key: KeyboardEvent) => {
      if (last && (key.key === "Shift" || key.key === "Alt")) show(last.x, last.y, key);
    };
    const stopKeys = () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
    };
    startPointerDrag(event, {
      threshold: 5,
      cursor: "grabbing",
      onStart: () => {
        payload = getPayload();
        window.addEventListener("keydown", onKey);
        window.addEventListener("keyup", onKey);
      },
      onMove: (_dx, _dy, move) => show(move.clientX, move.clientY, move),
      onEnd: (up, dragged) => {
        stopKeys();
        setDrag(null);
        highlight(null);
        if (!dragged) {
          onTap?.();
          return;
        }
        if (!payload) return;
        const target = resolveTarget(up.clientX, up.clientY, payload, up);
        if (target.kind === "board") onDropOnBoard(payload, up.clientX, up.clientY);
        else if (target.kind === "folder" && target.allowed) onTransfer(target.action, payload.sourceId, payload.entries, { sourceId: target.sourceId, dir: target.path });
      },
      onCancel: () => {
        stopKeys();
        setDrag(null);
        highlight(null);
      },
    });
  }, [onDropOnBoard, onTransfer, resolveTarget]);

  const ghost: ReactNode = drag && <DragGhost drag={drag} />;
  return { begin, ghost };
}

function DragGhost({ drag }: { drag: DragState }) {
  const [first] = drag.payload.entries;
  if (!first) return null;
  const count = drag.payload.entries.length;
  return (
    <div className={styles.ghost} style={{ transform: `translate(${drag.x + 14}px, ${drag.y + 10}px)` }} aria-hidden="true">
      <div className={styles.card} data-stacked={count > 1 || undefined}>
        <FileIcon entry={first} size={16} />
        <span className={styles.name}>{count === 1 ? first.name : formatCount(count, "item", "items")}</span>
      </div>
      {drag.target.label && (
        <div className={styles.hint} data-allowed={drag.target.allowed || undefined}>{drag.target.label}</div>
      )}
      {drag.target.kind === "folder" && drag.target.hint && <div className={styles.hint}>{drag.target.hint}</div>}
    </div>
  );
}
