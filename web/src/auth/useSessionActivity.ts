import { useEffect } from "react";
import { requestJson } from "../api/http";

export function useSessionActivity(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) return;
    let lastRenewal = -Infinity;
    let pending = false;
    const controller = new AbortController();
    function renew() {
      const now = performance.now();
      if (pending || now - lastRenewal < 60_000) return;
      pending = true;
      lastRenewal = now;
      void requestJson("POST", "/api/v1/account/activity", {
        body: {},
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      })
        .catch(() => {})
        .finally(() => {
          pending = false;
        });
    }
    function onInput(event: Event) {
      if (event.isTrusted && document.visibilityState === "visible") renew();
    }
    function onVisible() {
      if (document.visibilityState === "visible") renew();
    }
    function onPlayback(event: Event) {
      const media = event.target;
      if (event.isTrusted && media instanceof HTMLMediaElement && !media.paused && !media.ended) renew();
    }
    const inputs = ["pointerdown", "pointermove", "keydown", "wheel"];
    for (const name of inputs) window.addEventListener(name, onInput, { capture: true, passive: true });
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    document.addEventListener("timeupdate", onPlayback, true);
    onVisible();
    return () => {
      controller.abort();
      for (const name of inputs) window.removeEventListener(name, onInput, true);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
      document.removeEventListener("timeupdate", onPlayback, true);
    };
  }, [signedIn]);
}
