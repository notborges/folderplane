import { readStorage, writeStorage } from "../lib/storage";

const SPEED_KEY = "filecanvas.videoSpeed";
/** Videos remembered; the least recently watched are forgotten first. */
const MAX_REMEMBERED = 200;
/** Too close to either end to be worth resuming. */
const EDGE_SECONDS = 10;

type Positions = Record<string, { seconds: number; at: number }>;
let positions: Positions = {};

/** Size is part of the key, so a replaced file of the same name starts over. */
export function playbackKey(sourceId: string, path: string, size: number): string {
  return `${sourceId}\u0000${path}\u0000${size}`;
}

export function resumePosition(key: string): number | null {
  return positions[key]?.seconds ?? null;
}

/** Remembers where playback stopped, or forgets it near the start or end. */
export function rememberPosition(key: string, seconds: number, duration: number): void {
  if (!Number.isFinite(duration) || seconds < EDGE_SECONDS || seconds > duration - EDGE_SECONDS) {
    if (!(key in positions)) return;
    delete positions[key];
  } else {
    positions[key] = { seconds, at: Date.now() };
  }
  const kept = Object.entries(positions)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX_REMEMBERED);
  positions = Object.fromEntries(kept);
}

/** The speed last chosen in the player's own controls, for the next video. */
export function preferredSpeed(): number {
  const speed = Number(readStorage(SPEED_KEY));
  return speed >= 0.25 && speed <= 4 ? speed : 1;
}

export function rememberSpeed(speed: number): void {
  writeStorage(SPEED_KEY, String(speed));
}

const VOLUME_KEY = "filecanvas.videoVolume";
const SUBTITLES_KEY = "filecanvas.subtitles";
const REMAINING_KEY = "filecanvas.videoRemaining";

/** Volume from 0 to 1, and whether muted, as last left in a video. */
export function preferredVolume(): { volume: number; muted: boolean } {
  const [volume, muted] = (readStorage(VOLUME_KEY) ?? "").split(" ");
  const level = Number(volume);
  return {
    volume: volume !== undefined && volume !== "" && level >= 0 && level <= 1 ? level : 1,
    muted: muted === "muted",
  };
}

export function rememberVolume(volume: number, muted: boolean): void {
  writeStorage(VOLUME_KEY, `${volume}${muted ? " muted" : ""}`);
}

/** The subtitle language last chosen, which the next video picks by itself, or null for off. */
export function preferredSubtitles(): string | null {
  return readStorage(SUBTITLES_KEY) || null;
}

export function rememberSubtitles(language: string | null): void {
  writeStorage(SUBTITLES_KEY, language ?? "");
}

/** Whether the time on the right counts down what's left rather than showing the length. */
export function showsRemaining(): boolean {
  return readStorage(REMAINING_KEY) !== "length";
}

export function rememberShowsRemaining(remaining: boolean): void {
  writeStorage(REMAINING_KEY, remaining ? "remaining" : "length");
}
