import { useEffect, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { isEditable } from "../../lib/dom";
import { useStableCallback } from "../../lib/useStableCallback";

export const SKIP_SECONDS = 10;
const ARROW_SECONDS = 5;
const VOLUME_STEP = 0.1;
// Browsers don't expose the video's frame rate; use a common rate for stepping.
const FRAME_SECONDS = 1 / 30;

interface VideoShortcuts {
  root: RefObject<HTMLDivElement | null>;
  video: RefObject<HTMLVideoElement | null>;
  inQuickLook: boolean;
  togglePlay: () => void;
  skip: (seconds: number) => void;
  nudgeVolume: (step: number) => void;
  toggleMute: () => void;
  toggleFullscreen: () => void;
  toggleCaptions: () => void;
  seekTo: (at: number) => void;
  stepSpeed: (direction: 1 | -1) => void;
}

export function useVideoShortcuts({
  root, video, inQuickLook, togglePlay, skip, nudgeVolume,
  toggleMute, toggleFullscreen, toggleCaptions, seekTo, stepSpeed,
}: VideoShortcuts) {
  /**
   * The player's keys. In Quick Look the arrows step through files and
   * Space closes, so there only the letter keys reach the player unless it
   * has focus.
   */
  const handleKey = useStableCallback((event: KeyboardEvent | ReactKeyboardEvent, everything: boolean): boolean => {
    const element = video.current;
    if (!element || event.metaKey || event.ctrlKey || event.altKey || isEditable(event.target)) return false;
    const onControl = event.target instanceof HTMLButtonElement || event.target instanceof HTMLInputElement;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    switch (key) {
      case " ":
        if (!everything || onControl) return false;
        togglePlay();
        break;
      case "k": togglePlay(); break;
      case "j": skip(-SKIP_SECONDS); break;
      case "l": skip(SKIP_SECONDS); break;
      case "ArrowLeft":
      case "ArrowRight":
        if (!everything || inQuickLook) return false;
        skip(key === "ArrowLeft" ? -ARROW_SECONDS : ARROW_SECONDS);
        break;
      case "ArrowUp":
      case "ArrowDown":
        if (!everything || inQuickLook) return false;
        nudgeVolume(key === "ArrowUp" ? VOLUME_STEP : -VOLUME_STEP);
        break;
      case "m": toggleMute(); break;
      case "f": toggleFullscreen(); break;
      case "c": toggleCaptions(); break;
      case ",":
      case ".":
        if (!element.paused) return false;
        seekTo(element.currentTime + (key === "," ? -FRAME_SECONDS : FRAME_SECONDS));
        break;
      case "<": stepSpeed(-1); break;
      case ">": stepSpeed(1); break;
      default:
        if (!/^[0-9]$/.test(key) || !Number.isFinite(element.duration)) return false;
        seekTo((Number(key) / 10) * element.duration);
    }
    return true;
  });

  // In Quick Look the dialog keeps focus, so the player listens past it for
  // the keys Quick Look leaves alone.
  useEffect(() => {
    if (!inQuickLook) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || (event.target instanceof Node && root.current?.contains(event.target))) return;
      if (handleKey(event, false)) event.preventDefault();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleKey, inQuickLook, root]);

  return handleKey;
}
