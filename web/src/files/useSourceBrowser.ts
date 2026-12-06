import { useCallback, useMemo, useState } from "react";
import { DEFAULT_SORT, sortEntries } from "./sort";
import { useListing } from "./useListing";

interface Location {
  sourceId: string;
  path: string;
}

/** Browsing state shared by dialogs; each dialog still decides what may be chosen. */
export function useSourceBrowser(initial: Location, foldersOnly = false) {
  const [place, setPlace] = useState(initial);
  const [selected, select] = useState<string | null>(null);
  const { listing } = useListing(place.sourceId, place.path);
  const entries = useMemo(() => sortEntries(listing.entries.filter(entry =>
    !entry.name.startsWith(".") && (!foldersOnly || entry.kind === "directory")), DEFAULT_SORT), [listing.entries, foldersOnly]);
  const navigate = useCallback((sourceId: string, path: string) => {
    setPlace({ sourceId, path });
    select(null);
  }, []);
  return { ...place, listing, entries, selected, selectedEntry: entries.find(entry => entry.path === selected), select, navigate };
}

export type SourceBrowserState = ReturnType<typeof useSourceBrowser>;
