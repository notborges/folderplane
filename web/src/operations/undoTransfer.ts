import type { Job, JobItem } from "../api/jobs";
import { errorMessage } from "../api/http";
import { moveItems, restoreItems, trashItems, type Expect } from "../api/operations";
import { baseName, parentPath } from "../files/paths";
import type { Entry } from "../files/types";
import { entryIn } from "./folderContents";
import { trashChanged } from "./trashStore";

interface UndoHost {
  refresh: (sourceId: string, dirs: Iterable<string>) => void;
  onRelocated: (sourceId: string, from: string, to: string, toSourceId?: string) => void;
  warn: (message: string) => void;
}

export function expectOf(entry: Entry): Expect {
  return entry.kind === "directory" ? { kind: entry.kind } : { kind: entry.kind, size: entry.size, modifiedAt: entry.modifiedAt };
}

function landed(item: JobItem): boolean {
  return item.entry !== null && (item.status === "done" || item.status === "kept");
}

export function canUndoTransfer(job: Job): boolean {
  return job.items.some(item => landed(item) || item.replacedTrash !== null);
}

/**
 * Undo one item at a time. A failed restore leaves its destination available;
 * a failed destination removal leaves any replaced item safely in Trash.
 */
export async function undoTransfer(job: Job, host: UndoHost): Promise<void> {
  for (const item of job.items) {
    try {
      if (landed(item) && item.entry) {
        const entry = item.entry;
        if (job.action === "move" && item.from.sourceId === item.to.sourceId) {
          const [result] = await moveItems(item.to.sourceId, [{
            path: entry.path, to: parentPath(item.from.path), name: baseName(item.from.path), expect: expectOf(entry),
          }]);
          if (!result!.ok) throw new Error(result!.error.message);
          host.onRelocated(item.to.sourceId, entry.path, result!.value.path);
        } else {
          // Trash has no atomic expected-version operation. This check refuses
          // a stale undo, but cannot exclude a concurrent writer after lookup.
          const current = await entryIn(item.to.sourceId, parentPath(entry.path), entry.name);
          if (!current || current.kind !== entry.kind || (entry.kind !== "directory" &&
            (current.size !== entry.size || current.modifiedAt !== entry.modifiedAt))) {
            throw new Error("The destination changed or could not be checked; it was kept.");
          }
          if (item.sourceTrash) {
            const restored = await restore(item.from.sourceId, item.sourceTrash);
            host.onRelocated(item.to.sourceId, entry.path, restored.path, item.from.sourceId);
          }
          const [removed] = await trashItems(item.to.sourceId, [entry.path]);
          if (!removed!.ok) throw new Error(removed!.error.message);
          trashChanged(item.to.sourceId);
        }
      }
      // A publish can fail after the previous destination went to Trash.
      // It still needs an undo even when no incoming item landed.
      if (item.replacedTrash) await restore(item.to.sourceId, item.replacedTrash);
    } catch (error) {
      host.warn(`Couldn't undo ${job.action === "copy" ? "copying" : "moving"} “${baseName(item.from.path)}”: ${errorMessage(error, "it failed")}`);
    } finally {
      host.refresh(item.from.sourceId, [parentPath(item.from.path)]);
      host.refresh(item.to.sourceId, [item.to.path]);
    }
  }
}

async function restore(sourceId: string, id: string): Promise<Entry> {
  const [result] = await restoreItems(sourceId, [{ id }]);
  if (!result!.ok) throw new Error(result!.error.message);
  trashChanged(sourceId);
  return result!.value;
}
