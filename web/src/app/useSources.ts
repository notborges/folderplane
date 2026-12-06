import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "../api/http";
import { listSources, type Source } from "../api/sources";

export type SourcesState =
  { status: "loading" } | { status: "ready"; sources: Source[] } | { status: "error"; message: string };

const REFRESH_MS = 60_000;

/** The server's sources. Free space and availability refresh every minute. */
export function useSources(): { state: SourcesState; reload: () => void } {
  const [state, setState] = useState<SourcesState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const load = () =>
      listSources(controller.signal).then(
        (sources) => {
          setState({ status: "ready", sources });
        },
        (error) => {
          if (controller.signal.aborted) return;
          // Keep showing the last good list if a background refresh fails.
          setState((current) =>
            current.status === "ready"
              ? current
              : { status: "error", message: errorMessage(error, "Couldn't load sources.") },
          );
        },
      );
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [attempt]);

  const reload = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((value) => value + 1);
  }, []);

  return { state, reload };
}
