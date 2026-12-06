import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import type { Entry } from "../../files/types";
import { formatTime } from "../../player/player";
import { SEEK_PART_FRAMES, seekFrameAt, seekSheetFor, type SeekSheet } from "./seekPreview";
import styles from "./VideoPlayer.module.css";

interface SeekBarProps {
  video: RefObject<HTMLVideoElement | null>;
  sourceId: string;
  entry: Entry;
  duration: number;
  /** The last position the player reported; the bar animates between reports while playing. */
  currentTime: number;
  playing: boolean;
  onSeek: (time: number) => void;
  onScrubbing: (scrubbing: boolean) => void;
}

const KEY_STEP = 5;

/**
 * The seek bar. Hovering it shows the frame at the pointer, from the
 * server's seek preview; dragging scrubs, pausing until it's let go. It is a
 * slider to assistive technology and the keyboard.
 */
export function SeekBar({ video, sourceId, entry, duration, currentTime, playing, onSeek, onScrubbing }: SeekBarProps) {
  const track = useRef<HTMLDivElement>(null);
  const peekRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ x: number; time: number } | null>(null);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const resumeAfterScrub = useRef(false);

  // Position and loaded range: per frame while playing, so the bar glides
  // instead of stepping with the player's few updates a second.
  useEffect(() => {
    const element = track.current;
    const media = video.current;
    if (!element || !media) return;
    const paint = () => {
      const time = scrubTime ?? media.currentTime;
      element.style.setProperty("--played", fraction(time, duration));
      element.style.setProperty("--loaded", fraction(loadedUntil(media, time), duration));
    };
    paint();
    if (!playing || scrubTime !== null) return;
    let frame = requestAnimationFrame(function loop() {
      paint();
      frame = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(frame);
  }, [video, duration, playing, scrubTime, currentTime]);

  function timeAt(clientX: number): number {
    const rect = track.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * duration;
  }

  function showPeek(clientX: number) {
    const element = track.current;
    if (!element || duration <= 0) return;
    const rect = element.getBoundingClientRect();
    const time = timeAt(clientX);
    // Kept inside the player, however near an end the pointer is.
    const player = element.closest("[data-player]")?.getBoundingClientRect() ?? rect;
    const half = (peekRef.current?.offsetWidth ?? 0) / 2;
    const x = Math.min(player.right - 8 - half, Math.max(player.left + 8 + half, clientX)) - rect.left;
    setHover({ x, time });
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || duration <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    // The player keeps focus, as for the other controls; Tab still reaches the bar.
    track.current?.closest<HTMLElement>("[data-player]")?.focus({ preventScroll: true });
    const media = video.current;
    resumeAfterScrub.current = media !== null && !media.paused;
    media?.pause();
    onScrubbing(true);
    const time = timeAt(event.clientX);
    setScrubTime(time);
    onSeek(time);
    showPeek(event.clientX);
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    showPeek(event.clientX);
    if (scrubTime === null) return;
    const time = timeAt(event.clientX);
    setScrubTime(time);
    onSeek(time);
  }

  function endScrub() {
    if (scrubTime === null) return;
    setScrubTime(null);
    onScrubbing(false);
    if (resumeAfterScrub.current) void video.current?.play().catch(() => {});
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const media = video.current;
    if (!media || duration <= 0 || event.metaKey || event.ctrlKey || event.altKey) return;
    const now = media.currentTime;
    let time: number;
    switch (event.key) {
      case "ArrowLeft": time = now - KEY_STEP; break;
      case "ArrowRight": time = now + KEY_STEP; break;
      case "PageDown": time = now - duration / 10; break;
      case "PageUp": time = now + duration / 10; break;
      case "Home": time = 0; break;
      case "End": time = duration; break;
      default: return;
    }
    event.preventDefault();
    // Quick Look steps through files with the arrows; here they move in time.
    event.stopPropagation();
    onSeek(Math.min(duration, Math.max(0, time)));
  }

  const shown = scrubTime ?? currentTime;
  const peekTime = scrubTime ?? hover?.time ?? null;
  const peekX = hover?.x ?? null;

  return (
    <div
      ref={track}
      className={styles.seek}
      role="slider"
      tabIndex={0}
      aria-label="Playback position"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(shown)}
      aria-valuetext={`${formatTime(shown)} of ${formatTime(duration)}`}
      aria-disabled={duration <= 0 || undefined}
      data-scrubbing={scrubTime !== null || undefined}
      style={{ "--hover": hover ? fraction(hover.time, duration) : "0%" } as CSSProperties}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endScrub}
      onPointerCancel={endScrub}
      onPointerLeave={() => scrubTime === null && setHover(null)}
      onLostPointerCapture={() => {
        endScrub();
        setHover(null);
      }}
      onKeyDown={handleKeyDown}
    >
      <div className={styles.rail}>
        <div className={styles.loaded} />
        <div className={styles.hoverFill} data-shown={hover !== null || undefined} />
        <div className={styles.played} />
      </div>
      <div className={styles.knob} />
      {peekTime !== null && peekX !== null && (
        <SeekPeek ref={peekRef} sourceId={sourceId} entry={entry} time={peekTime} duration={duration} x={peekX} />
      )}
    </div>
  );
}

interface SeekPeekProps {
  ref: RefObject<HTMLDivElement | null>;
  sourceId: string;
  entry: Entry;
  time: number;
  duration: number;
  x: number;
}

/** The frame at a moment, from its part of the seek preview, above the time. Only the time until the part arrives. */
function SeekPeek({ ref, sourceId, entry, time, duration, x }: SeekPeekProps) {
  const { part, column } = seekFrameAt(time, duration);
  const sheet = useSeekSheet(sourceId, entry, part);
  const image = sheet.sheet;
  return (
    <div ref={ref} className={styles.peek} style={{ left: x }} aria-hidden="true">
      {image && (
        <div
          className={styles.peekFrame}
          style={{
            aspectRatio: String(sheet.ratio),
            backgroundImage: `url("${image.src}")`,
            backgroundSize: `${SEEK_PART_FRAMES * 100}% 100%`,
            backgroundPosition: `${(column / (SEEK_PART_FRAMES - 1)) * 100}% 0`,
          }}
        />
      )}
      <span className={styles.peekTime}>{formatTime(time)}</span>
    </div>
  );
}

function useSeekSheet(sourceId: string, entry: Entry, part: number): SeekSheet {
  const sheet = seekSheetFor(sourceId, entry, part);
  const [, setLoaded] = useState(0);
  useEffect(() => {
    const unsubscribe = sheet.subscribe(() => setLoaded(count => count + 1));
    sheet.load();
    return unsubscribe;
  }, [sheet]);
  return sheet;
}

function fraction(time: number, duration: number): string {
  return duration > 0 ? `${Math.min(100, Math.max(0, (time / duration) * 100))}%` : "0%";
}

/** The end of the loaded stretch that holds time, or time when it isn't loaded. */
function loadedUntil(media: HTMLVideoElement, time: number): number {
  const ranges = media.buffered;
  for (let index = 0; index < ranges.length; index++) {
    if (ranges.start(index) <= time + 0.5 && ranges.end(index) >= time) return ranges.end(index);
  }
  return time;
}
