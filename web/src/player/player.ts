import { useSyncExternalStore } from "react";
import { contentUrl } from "../api/content";
import type { Entry } from "../files/types";

// One audio element for the whole app. Playback keeps going when the viewer
// that started it scrolls offscreen, closes, or the board changes, and media
// keys work through the Media Session API.

export interface Track {
  sourceId: string;
  entry: Entry;
}

export interface PlayerState {
  queue: readonly Track[];
  index: number;
  playing: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  error: string | null;
}

let state: PlayerState = { queue: [], index: -1, playing: false, currentTime: 0, duration: 0, volume: 1, muted: false, error: null };
const listeners = new Set<() => void>();
let audio: HTMLAudioElement | null = null;

function set(patch: Partial<PlayerState>) {
  state = { ...state, ...patch };
  listeners.forEach(listener => listener());
}

function element(): HTMLAudioElement {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = "metadata";
  audio.addEventListener("play", () => set({ playing: true, error: null }));
  audio.addEventListener("pause", () => set({ playing: false }));
  audio.addEventListener("timeupdate", () => set({ currentTime: audio!.currentTime }));
  audio.addEventListener("durationchange", () => set({ duration: Number.isFinite(audio!.duration) ? audio!.duration : 0 }));
  audio.addEventListener("volumechange", () => set({ volume: audio!.volume, muted: audio!.muted }));
  audio.addEventListener("ended", () => (state.index < state.queue.length - 1 ? next() : set({ playing: false })));
  audio.addEventListener("error", () => set({ playing: false, error: "This audio format can't be played in the browser." }));
  claimMediaSession();
  return audio;
}

/**
 * Points the system's media keys at this player, or at nothing before any
 * audio has played. A video takes them while it plays and hands them back
 * with this when it closes.
 */
export function claimMediaSession() {
  if (!("mediaSession" in navigator)) return;
  const session = navigator.mediaSession;
  if (!audio) {
    for (const action of ["play", "pause", "nexttrack", "previoustrack", "seekbackward", "seekforward", "seekto"] as const) session.setActionHandler(action, null);
    session.metadata = null;
    return;
  }
  session.setActionHandler("play", () => void element().play());
  session.setActionHandler("pause", () => element().pause());
  session.setActionHandler("nexttrack", () => next());
  session.setActionHandler("previoustrack", () => previous());
  for (const action of ["seekbackward", "seekforward", "seekto"] as const) session.setActionHandler(action, null);
  const track = state.queue[state.index];
  session.metadata = track ? new MediaMetadata({ title: track.entry.name }) : null;
}

function load(index: number) {
  const track = state.queue[index];
  if (!track) return;
  const player = element();
  player.src = contentUrl(track.sourceId, track.entry.path);
  set({ index, currentTime: 0, duration: 0, error: null });
  if ("mediaSession" in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: track.entry.name });
  player.play().catch(() => set({ playing: false }));
}

export function playTracks(queue: readonly Track[], index: number) {
  set({ queue });
  load(index);
}

export function isCurrent(sourceId: string, path: string): boolean {
  const track = state.queue[state.index];
  return track !== undefined && track.sourceId === sourceId && track.entry.path === path;
}

export function togglePlayback() {
  const player = element();
  if (state.index < 0) return;
  if (player.paused) void player.play().catch(() => set({ playing: false }));
  else player.pause();
}

export function next() {
  if (state.index < state.queue.length - 1) load(state.index + 1);
}

export function previous() {
  // Like most players: restart the track unless it has only just begun.
  if (state.currentTime > 3 || state.index === 0) seek(0);
  else load(state.index - 1);
}

export function seek(time: number) {
  element().currentTime = Math.max(0, Math.min(time, state.duration || time));
}

export function setVolume(volume: number) {
  const player = element();
  player.volume = Math.max(0, Math.min(1, volume));
  player.muted = false;
}

/** Pauses the audio, as when a video starts playing. */
export function pausePlayback() {
  audio?.pause();
}

export function toggleMute() {
  element().muted = !element().muted;
}

export function stopPlayback() {
  audio?.pause();
  audio?.removeAttribute("src");
  audio?.load();
  set({ queue: [], index: -1, playing: false, currentTime: 0, duration: 0, error: null });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePlayer(): PlayerState {
  return useSyncExternalStore(subscribe, () => state);
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = String(whole % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${secs}` : `${minutes}:${secs}`;
}
