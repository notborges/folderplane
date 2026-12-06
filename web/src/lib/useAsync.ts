import { useEffect, useState, type DependencyList } from "react";

export type AsyncState<T> =
  | { status: "loading" }
  | { status: "ready"; value: T }
  | { status: "failed"; error: unknown };

/**
 * Runs `load` when `deps` change and tracks its result. A load that is
 * superseded or unmounted is aborted through its signal, and its result is
 * ignored, so a slow answer for an old file never replaces a newer one.
 */
export function useAsync<T>(load: (signal: AbortSignal) => Promise<T>, deps: DependencyList): AsyncState<T> {
  const [state, setState] = useState<AsyncState<T>>({ status: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    load(controller.signal).then(
      value => !controller.signal.aborted && setState({ status: "ready", value }),
      error => !controller.signal.aborted && setState({ status: "failed", error }),
    );
    return () => controller.abort();
    // `load` is a fresh closure each render; `deps` says when it means something new.
  }, deps);
  return state;
}
