import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_TEXT_PART_LIMIT, readText } from "../api/content";
import { RequestError } from "../api/http";
import type { Entry } from "../files/types";

/** Bytes read before the viewer stops and suggests downloading instead. */
export const TEXT_VIEW_LIMIT = 16 * 1_048_576;

export type TextParts =
  | { status: "loading" }
  | { status: "failed"; error: unknown }
  | {
      status: "ready";
      text: string;
      size: number;
      /** Where the next part starts, or null once the whole file is shown. */
      nextOffset: number | null;
      /**
       * Why the rest of the file won't load here: it's past the viewer's
       * limit, or it isn't text. Null while more can still be read.
       */
      stopped: "limit" | "notText" | null;
      loadingMore: boolean;
      moreFailed: boolean;
    };

/**
 * A text file read part by part: the first quickly, the rest on request (as
 * the reader nears the end), up to `TEXT_VIEW_LIMIT`.
 */
export function useTextParts(sourceId: string, entry: Entry): { parts: TextParts; loadMore: () => void } {
  const [parts, setParts] = useState<TextParts>({ status: "loading" });
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    const current = new AbortController();
    controller.current = current;
    setParts({ status: "loading" });
    readText(sourceId, entry.path, current.signal).then(
      part => !current.signal.aborted && setParts(ready(part.text, part.size, part.nextOffset)),
      error => !current.signal.aborted && setParts({ status: "failed", error }),
    );
    return () => current.abort();
  }, [sourceId, entry.path, entry.modifiedAt]);

  const latest = useRef(parts);
  useEffect(() => {
    latest.current = parts;
  });

  const loadMore = useCallback(() => {
    const state = latest.current;
    const signal = controller.current?.signal;
    if (!signal || state.status !== "ready" || state.nextOffset === null || state.stopped || state.loadingMore) return;
    latest.current = { ...state, loadingMore: true, moreFailed: false };
    setParts(latest.current);
    readText(sourceId, entry.path, signal, state.nextOffset, MAX_TEXT_PART_LIMIT).then(
      part => !signal.aborted && setParts(previous => (previous.status === "ready" ? ready(previous.text + part.text, part.size, part.nextOffset) : previous)),
      error => {
        if (signal.aborted) return;
        // Binary data further in fails the same way every time; only other failures are worth retrying.
        const notText = error instanceof RequestError && error.code === "not_text";
        setParts(previous => (previous.status === "ready" ? { ...previous, loadingMore: false, moreFailed: !notText, stopped: notText ? "notText" : null } : previous));
      },
    );
  }, [sourceId, entry.path]);

  return { parts, loadMore };
}

function ready(text: string, size: number, nextOffset: number | null): TextParts {
  const stopped = nextOffset !== null && nextOffset >= TEXT_VIEW_LIMIT ? "limit" : null;
  return { status: "ready", text, size, nextOffset, stopped, loadingMore: false, moreFailed: false };
}
