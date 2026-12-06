import { isRecord } from "../lib/guards";
import { getJson, invalidResponse } from "./http";

/** Tags and technical details the server reads from an audio file. Unknown fields are absent. */
export interface AudioInfo {
  title?: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  track?: number;
  year?: number;
  genre?: string;
  durationSeconds?: number;
  sampleRate?: number;
  bitDepth?: number;
  channels?: number;
  bitrate?: number;
  codec?: string;
  hasArtwork: boolean;
}

const TEXT_FIELDS = ["title", "artist", "album", "albumArtist", "genre", "codec"] as const;
const NUMBER_FIELDS = ["track", "year", "durationSeconds", "sampleRate", "bitDepth", "channels", "bitrate"] as const;

export async function readAudioInfo(sourceId: string, path: string, signal: AbortSignal): Promise<AudioInfo> {
  const body = await getJson(`/api/v1/sources/${encodeURIComponent(sourceId)}/audio?${new URLSearchParams({ path })}`, signal);
  if (!isRecord(body)) throw invalidResponse("audio details");
  const info: AudioInfo = { hasArtwork: body.hasArtwork === true };
  for (const field of TEXT_FIELDS) {
    const value = body[field];
    if (typeof value === "string" && value.trim()) info[field] = value.trim();
  }
  for (const field of NUMBER_FIELDS) {
    const value = body[field];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) info[field] = value;
  }
  return info;
}
