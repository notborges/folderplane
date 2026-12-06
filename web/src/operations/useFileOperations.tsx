import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isFinished, submitJob, type Job, type JobAction } from "../api/jobs";
import { errorMessage, RequestError } from "../api/http";
import {
  createFolder as requestCreateFolder, deleteForever as requestDeleteForever, moveItems, restoreItems, trashItems,
  type ItemError, type TrashItem,
} from "../api/operations";
import type { Source } from "../api/sources";
import { refreshListing } from "../files/listingStore";
import { baseName, describeLocation, folderName, parentPath } from "../files/paths";
import type { Entry } from "../files/types";
import { describeItems, formatSize } from "../files/format";
import type { NoticeOptions } from "../workspace/WorkspaceContext";
import { isDuplicate, onJobChange, upsertJob } from "./jobsStore";
import { copyName, uniqueName } from "./names";
import { trashChanged } from "./trashStore";
import { namesIn } from "./folderContents";
import { OperationDialogs, type OperationPrompt } from "./OperationDialogs";
import type { FileOperations } from "./types";
import { useUndoHistory, type UndoStep } from "./useUndoHistory";
import { canUndoTransfer, expectOf, undoTransfer } from "./undoTransfer";

interface HostOptions {
  source: (id: string) => Source | undefined;
  sources: readonly Source[];
  sourceName: (id: string) => string;
  notify: (message: string, options?: NoticeOptions) => () => void;
  /** An item moved, perhaps to another source: board objects pointing at it, or inside it, follow. */
  onRelocated: (sourceId: string, from: string, to: string, toSourceId?: string) => void;
  /** Shows a folder on the board, for a finished copy's Show. */
  onShow: (sourceId: string, dir: string) => void;
}

/**
 * The app's file operations, with the dialogs they need and an undo history.
 * Each operation refreshes the folders it changed, moves board objects along
 * with what they show, and reports in a notice with Undo.
 */
export function useFileOperationsHost({ source, sources, sourceName, notify, onRelocated, onShow }: HostOptions): { operations: FileOperations; dialogs: ReactNode } {
  const [prompt, setPrompt] = useState<OperationPrompt | null>(null);
  // Operations started in this tab: their conflicts open a dialog straight away.
  const mine = useRef(new Set<string>());
  const asked = useRef(new Set<string>());
  const reported = useRef(new Set<string>());
  const jobSteps = useRef(new Map<string, UndoStep>());

  const readOnlyReason = useCallback((sourceId: string) => {
    const found = source(sourceId);
    if (!found) return "This source isn't configured.";
    if (found.status !== "ok") return `${found.name} is offline.`;
    return found.readOnly ? `${found.name} is read-only in the server settings.` : null;
  }, [source]);

  const ask = useCallback(<T,>(make: (resolve: (value: T) => void) => OperationPrompt) => new Promise<T>(resolve => {
    setPrompt(make(value => {
      setPrompt(null);
      resolve(value);
    }));
  }), []);

  const refresh = useCallback((sourceId: string, dirs: Iterable<string>) => {
    for (const dir of new Set(dirs)) refreshListing(sourceId, dir);
  }, []);

  const warn = useCallback((message: string) => notify(message, { tone: "warning" }), [notify]);

  const { record, undo, undoStep, hasStep } = useUndoHistory(notify, warn);

  /** Moves items back to where they were, refusing any that changed since. */
  const moveBack = useCallback(async (sourceId: string, moves: ReadonlyArray<{ from: Entry; to: Entry }>, label: string) => {
    const results = await moveItems(sourceId, moves.map(({ from, to }) => ({ path: to.path, to: parentPath(from.path), name: from.name, expect: expectOf(to) })));
    const failed: Array<{ entry: Entry; error: ItemError }> = [];
    results.forEach((result, index) => {
      const { from, to } = moves[index]!;
      if (result.ok) onRelocated(sourceId, to.path, from.path);
      else failed.push({ entry: to, error: result.error });
    });
    refresh(sourceId, moves.flatMap(({ from, to }) => [parentPath(from.path), parentPath(to.path)]));
    if (failed.length === 0) return;
    const [first] = failed;
    warn(first!.error.code === "changed"
      ? `Can't undo ${label}: “${first!.entry.name}” has changed since`
      : `Can't undo ${label} for ${describeItems(failed.map(item => item.entry))}: ${first!.error.message}`);
  }, [onRelocated, refresh, warn]);

  const rename = useCallback<FileOperations["rename"]>(async (sourceId, entry, name) => {
    if (name === entry.name) return { entry };
    const dir = parentPath(entry.path);
    try {
      const [result] = await moveItems(sourceId, [{ path: entry.path, to: dir, name }]);
      if (!result!.ok) {
        return { error: result!.error.code === "conflict" ? `An item named “${name}” is already here.` : result!.error.message };
      }
      const renamed = result!.value;
      onRelocated(sourceId, entry.path, renamed.path);
      refresh(sourceId, [dir]);
      record({ label: "the rename", run: () => moveBack(sourceId, [{ from: entry, to: renamed }], "the rename") }, `Renamed to “${renamed.name}”`);
      return { entry: renamed };
    } catch (error) {
      return { error: errorMessage(error, "Couldn't rename it.") };
    }
  }, [moveBack, notify, onRelocated, record, refresh]);

  const createFolder = useCallback<FileOperations["createFolder"]>(async (sourceId, dir) => {
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const name = uniqueName("New folder", await namesIn(sourceId, dir), true);
        try {
          const entry = await requestCreateFolder(sourceId, dir, name);
          refresh(sourceId, [dir]);
          record({
            label: "the new folder",
            run: async () => {
              const [result] = await trashItems(sourceId, [entry.path]);
              refresh(sourceId, [dir]);
              trashChanged(sourceId);
              if (!result!.ok) warn(`Can't undo the new folder: ${result!.error.message}`);
            },
          });
          return entry;
        } catch (error) {
          // Someone made a folder of that name meanwhile: pick the next number.
          if (!(error instanceof RequestError && error.code === "conflict")) throw error;
        }
      }
      throw new Error("Couldn't find a free name for the new folder.");
    } catch (error) {
      warn(errorMessage(error, "Couldn't make a new folder."));
      return null;
    }
  }, [record, refresh, warn]);

  /** Trashes items, reporting failures; returns what was trashed. */
  const trashPaths = useCallback(async (sourceId: string, entries: readonly Entry[]) => {
    const results = await trashItems(sourceId, entries.map(entry => entry.path));
    const trashed: Array<{ entry: Entry; item: TrashItem }> = [];
    const failed: Array<{ entry: Entry; error: ItemError }> = [];
    results.forEach((result, index) => {
      if (result.ok) trashed.push({ entry: entries[index]!, item: result.value });
      else failed.push({ entry: entries[index]!, error: result.error });
    });
    refresh(sourceId, entries.map(entry => parentPath(entry.path)));
    trashChanged(sourceId);
    return { trashed, failed };
  }, [refresh]);

  const putBack = useCallback(async (sourceId: string, items: readonly TrashItem[], label: string) => {
    const results = await restoreItems(sourceId, items.map(item => ({ id: item.id })));
    const failed = results.flatMap((result, index) => (result.ok ? [] : [{ item: items[index]!, error: result.error }]));
    refresh(sourceId, items.map(item => parentPath(item.path)));
    trashChanged(sourceId);
    if (failed.length > 0) {
      const [first] = failed;
      warn(first!.error.code === "conflict"
        ? `Can't undo ${label}: something named “${first!.item.name}” is back in its place`
        : `Can't undo ${label} for ${describeItems(failed.map(item => item.item))}: ${first!.error.message}`);
    }
  }, [refresh, warn]);

  const trash = useCallback<FileOperations["trash"]>(async (sourceId, entries) => {
    if (entries.length === 0) return;
    try {
      const { trashed, failed } = await trashPaths(sourceId, entries);
      if (trashed.length > 0) {
        const items = trashed.map(item => item.item);
        record({ label: "moving to the Trash", run: () => putBack(sourceId, items, "moving to the Trash") }, `Moved ${describeItems(trashed.map(item => item.entry))} to the Trash`);
      }
      if (failed.length > 0) warn(`Couldn't move ${describeItems(failed.map(item => item.entry))} to the Trash: ${failed[0]!.error.message}`);
    } catch (error) {
      warn(errorMessage(error, "Couldn't move to the Trash."));
    }
  }, [notify, putBack, record, trashPaths, warn]);

  const restore = useCallback<FileOperations["restore"]>(async (sourceId, items) => {
    if (items.length === 0) return;
    try {
      const results = await restoreItems(sourceId, items.map(item => ({ id: item.id })));
      const restored: Entry[] = [];
      const renamed: Array<{ item: TrashItem; entry: Entry }> = [];
      for (const [index, result] of results.entries()) {
        const item = items[index]!;
        if (result.ok) {
          restored.push(result.value);
          continue;
        }
        if (result.error.code !== "conflict") {
          warn(`Couldn't put back “${item.name}”: ${result.error.message}`);
          continue;
        }
        // Something new has its old name: put it back beside that, numbered.
        const name = uniqueName(item.name, await namesIn(sourceId, parentPath(item.path)), item.kind === "directory");
        const [retry] = await restoreItems(sourceId, [{ id: item.id, name }]);
        if (retry!.ok) {
          restored.push(retry!.value);
          renamed.push({ item, entry: retry!.value });
        } else warn(`Couldn't put back “${item.name}”: ${retry!.error.message}`);
      }
      refresh(sourceId, items.map(item => parentPath(item.path)));
      trashChanged(sourceId);
      if (restored.length === 0) return;
      const where = describeLocation(sourceName(sourceId), parentPath(restored[0]!.path));
      record({
        label: "putting back",
        run: async () => {
          const { failed } = await trashPaths(sourceId, restored);
          if (failed.length > 0) warn(`Can't undo putting back ${describeItems(failed.map(item => item.entry))}: ${failed[0]!.error.message}`);
        },
      }, renamed.length === 1 && restored.length === 1
        ? `Put back as “${renamed[0]!.entry.name}” in ${where}`
        : `Put back ${describeItems(restored)}${restored.length === 1 ? ` in ${where}` : ""}`);
    } catch (error) {
      warn(errorMessage(error, "Couldn't put the items back."));
    }
  }, [notify, record, refresh, sourceName, trashPaths, warn]);

  const deleteForever = useCallback<FileOperations["deleteForever"]>(async (sourceId, items, everything = false) => {
    if (items.length === 0) return;
    const ok = await ask<boolean>(resolve => ({
      kind: "confirm",
      title: everything ? `Empty the Trash in ${sourceName(sourceId)}?` : `Delete ${describeItems(items)} for good?`,
      message: everything
        ? `${describeItems(items)} will be deleted for good, and the space they use comes back. This can't be undone.`
        : "This can't be undone.",
      action: everything ? "Empty Trash" : "Delete",
      resolve,
    }));
    if (!ok) return;
    try {
      const results = await requestDeleteForever(sourceId, items.map(item => item.id));
      trashChanged(sourceId);
      const failed = results.flatMap((result, index) => (result.ok ? [] : [{ item: items[index]!, error: result.error }]));
      const deleted = items.length - failed.length;
      if (deleted > 0) notify(everything && failed.length === 0 ? "Emptied the Trash" : `Deleted ${deleted === 1 && items.length === 1 ? `“${items[0]!.name}”` : `${deleted} items`} for good`);
      if (failed.length > 0) warn(`Couldn't delete ${describeItems(failed.map(item => item.item))}: ${failed[0]!.error.message}`);
    } catch (error) {
      warn(errorMessage(error, "Couldn't delete the items."));
    }
  }, [ask, notify, sourceName, warn]);

  const start = useCallback(async (action: JobAction, items: Parameters<typeof submitJob>[1], keepBoth = false) => {
    try {
      const job = await submitJob(action, items, keepBoth);
      mine.current.add(job.id);
      upsertJob(job);
    } catch (error) {
      warn(errorMessage(error, action === "copy" ? "Couldn't start copying." : "Couldn't start moving."));
    }
  }, [warn]);

  const duplicate = useCallback<FileOperations["duplicate"]>(async (sourceId, entries) => {
    if (entries.length === 0) return;
    await start("copy", entries.map(entry => ({
      from: { sourceId, path: entry.path }, to: { sourceId, path: parentPath(entry.path) }, name: copyName(entry),
    })), true);
  }, [start]);

  const move = useCallback<FileOperations["move"]>(async (sourceId, entries, toDir) => {
    const moving = entries.filter(entry => parentPath(entry.path) !== toDir);
    if (moving.length > 0) await start("move", moving.map(entry => ({
      from: { sourceId, path: entry.path }, to: { sourceId, path: toDir },
    })));
  }, [start]);

  const transfer = useCallback<FileOperations["transfer"]>(async (action, sourceId, entries, to) => {
    if (action === "move" && sourceId === to.sourceId) return move(sourceId, entries, to.dir);
    if (entries.length === 0) return;
    // Copying items into the folder they're already in duplicates them.
    if (sourceId === to.sourceId && entries.every(entry => parentPath(entry.path) === to.dir)) return duplicate(sourceId, entries);
    await start(action, entries.map(entry => ({ from: { sourceId, path: entry.path }, to: { sourceId: to.sourceId, path: to.dir } })));
  }, [move, start, duplicate]);

  const resolveJob = useCallback<FileOperations["resolveJob"]>(job => {
    if (job.conflict) setPrompt({ kind: "job", job });
  }, []);

  const canUndoJob = useCallback((jobId: string) => {
    const step = jobSteps.current.get(jobId);
    return step !== undefined && hasStep(step);
  }, [hasStep]);

  const undoJob = useCallback((jobId: string) => {
    const step = jobSteps.current.get(jobId);
    if (step && hasStep(step)) undoStep(step);
  }, [hasStep, undoStep]);

  const retryJob = useCallback<FileOperations["retryJob"]>(async job => {
    const failed = job.items.filter(item => item.status === "failed" || item.status === "cancelled" || job.state === "failed");
    if (failed.length > 0) await start(job.action, failed.map(item => ({ from: item.from, to: item.to, name: item.name })));
  }, [start]);

  /** A finished operation: refresh what it touched, report it, and offer Undo. */
  const finished = useCallback((job: Job) => {
    const verb = job.action === "copy" ? "Copied" : "Moved";
    const landed = job.items.filter(item => item.entry && (item.status === "done" || item.status === "kept"));
    for (const item of job.items) {
      refresh(item.to.sourceId, [item.to.path]);
      if (job.action === "move") {
        refresh(item.from.sourceId, [parentPath(item.from.path)]);
        if (item.sourceTrash) trashChanged(item.from.sourceId);
      }
      if (item.replacedTrash) trashChanged(item.to.sourceId);
      if (job.action === "move" && item.status === "done" && item.entry) onRelocated(item.from.sourceId, item.from.path, item.entry.path, item.to.sourceId);
    }
    if (job.state === "failed") {
      warn(job.space
        ? `Not enough space on ${sourceName(job.space.sourceId)}: needs ${formatSize(job.space.need)}, ${formatSize(job.space.free)} free`
        : job.error?.message ?? `Couldn't ${job.action} the items.`);
      return;
    }
    const failed = job.items.filter(item => item.status === "failed");
    const kept = job.items.filter(item => item.status === "kept");
    if (canUndoTransfer(job)) {
      const first = landed[0] ?? job.items.find(item => item.replacedTrash)!;
      const into = folderName(first.to.path, sourceName(first.to.sourceId));
      const whole = landed.length === job.items.length;
      const duplicated = isDuplicate(job);
      const summary = landed.length === 0 ? "A replaced item is in the Trash; Undo puts it back" : whole && duplicated ? `Duplicated ${describeItems(landed.map(item => ({ name: baseName(item.from.path) })))}` : whole
        ? `${verb} ${describeItems(landed.map(item => ({ name: item.name })))} to ${into}`
        : `${verb} ${landed.length} of ${job.items.length} items to ${into}`;
      const label = job.action === "copy" ? "the copy" : "the move";
      const step: UndoStep = {
        label,
        run: () => undoTransfer(job, { refresh, onRelocated, warn }),
      };
      jobSteps.current.set(job.id, step);
      record(step, summary, duplicated ? [] : [{ label: "Show", run: () => onShow(first.to.sourceId, first.to.path) }]);
    }
    if (failed.length > 0) warn(`Couldn't ${job.action} ${describeItems(failed.map(item => ({ name: baseName(item.from.path) })))}: ${failed[0]!.error?.message ?? "it failed"}`);
    if (kept.length > 0) warn(`Kept the original of ${describeItems(kept.map(item => ({ name: baseName(item.from.path) })))}: ${kept[0]!.error?.message ?? "it couldn't be moved to the Trash."}`);
  }, [onRelocated, onShow, record, refresh, sourceName, warn]);

  useEffect(() => onJobChange((job, previous) => {
    if (job.state === "waiting" && job.conflict && mine.current.has(job.id) && !asked.current.has(job.conflict.id)) {
      asked.current.add(job.conflict.id);
      setPrompt(current => current ?? { kind: "job", job });
    }
    // Only changes seen happening here: not old operations listed when the page loads.
    if (isFinished(job) && previous && !isFinished(previous) && !reported.current.has(job.id)) {
      reported.current.add(job.id);
      setPrompt(current => (current?.kind === "job" && current.job.id === job.id ? null : current));
      finished(job);
    }
  }), [finished]);

  const chooseDestination = useCallback<FileOperations["chooseDestination"]>((sourceId, entries, action = "move") => {
    if (entries.length > 0) setPrompt({ kind: "move", sourceId, entries, action });
  }, []);

  const operations = useMemo<FileOperations>(() => ({
    readOnlyReason, rename, createFolder, move, transfer, duplicate, chooseDestination, resolveJob, undoJob, canUndoJob, retryJob, trash, restore, deleteForever, undo,
  }), [canUndoJob, chooseDestination, createFolder, deleteForever, duplicate, move, readOnlyReason, rename, resolveJob, restore, retryJob, transfer, trash, undo, undoJob]);

  const dialogs = <OperationDialogs prompt={prompt} operations={operations} sources={sources} sourceName={sourceName} warn={warn} onClose={() => setPrompt(null)} />;
  return { operations, dialogs };
}
