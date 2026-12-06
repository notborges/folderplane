import { useEffect, useState, useSyncExternalStore } from "react";
import { listTrash, type TrashItem } from "../api/operations";
import { errorMessage } from "../api/http";

// Trash frames refetch whenever an operation changes a source's trash.
const versions = new Map<string, number>();
const listeners = new Set<() => void>();

export function trashChanged(sourceId: string): void {
  versions.set(sourceId, (versions.get(sourceId) ?? 0) + 1);
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export type TrashListing =
  | { status: "loading"; items: readonly TrashItem[] }
  | { status: "ready"; items: readonly TrashItem[] }
  | { status: "error"; items: readonly TrashItem[]; error: string };

export function useTrash(sourceId: string): TrashListing {
  const version = useSyncExternalStore(subscribe, () => versions.get(sourceId) ?? 0);
  const [listing, setListing] = useState<TrashListing>({ status: "loading", items: [] });
  useEffect(() => {
    const controller = new AbortController();
    listTrash(sourceId, controller.signal).then(
      items => setListing({ status: "ready", items }),
      error => !controller.signal.aborted && setListing(current => ({ status: "error", items: current.items, error: errorMessage(error, "Couldn't open the Trash.") })),
    );
    return () => controller.abort();
  }, [sourceId, version]);
  return listing;
}
