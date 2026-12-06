import { useCallback, useSyncExternalStore } from "react";
import { getListing, refreshListing, subscribeListing, type Listing } from "./listingStore";

export function useListing(sourceId: string, path: string): { listing: Listing; refresh: () => void } {
  const subscribe = useCallback((listener: () => void) => subscribeListing(sourceId, path, listener), [sourceId, path]);
  const listing = useSyncExternalStore(subscribe, () => getListing(sourceId, path));
  const refresh = useCallback(() => refreshListing(sourceId, path), [sourceId, path]);
  return { listing, refresh };
}
