import { isRecord } from "../lib/guards";
import { getJson, invalidResponse } from "./http";

// URL builders for file bytes. The server decides which types may render
// inline; everything else arrives as an attachment.

function sourceUrl(sourceId: string, resource: string, params: Record<string, string>): string {
  return `/api/v1/sources/${encodeURIComponent(sourceId)}/${resource}?${new URLSearchParams(params)}`;
}

export function contentUrl(sourceId: string, path: string): string {
  return sourceUrl(sourceId, "content", { path });
}

export function downloadUrl(sourceId: string, path: string): string {
  return sourceUrl(sourceId, "content", { path, download: "1" });
}

/** Which picture of a video: its storyboard, or a part of its seek preview, rather than its poster. */
export type VideoPicture = { storyboard: true } | { seekPart: number };

/**
 * A picture of an image or video, made and cached by the server. `version`
 * (the entry's modifiedAt) busts the browser cache when a file changes.
 */
export function thumbnailUrl(sourceId: string, path: string, size: 256 | 512, version: string, picture?: VideoPicture): string {
  const params: Record<string, string> = { path, size: String(size), v: version };
  if (picture && "storyboard" in picture) params.storyboard = "1";
  if (picture && "seekPart" in picture) params.seek = String(picture.seekPart);
  return sourceUrl(sourceId, "thumbnail", params);
}

/** Embedded cover art of an audio file, re-encoded by the server like a thumbnail. */
export function artworkUrl(sourceId: string, path: string, size: 256 | 512, version: string): string {
  return sourceUrl(sourceId, "artwork", { path, size: String(size), v: version });
}

/** One part of a text file. `nextOffset` is where the following part starts, or null at the end. */
export interface TextPart {
  text: string;
  size: number;
  nextOffset: number | null;
}

export const TEXT_PART_LIMIT = 262_144;
export const MAX_TEXT_PART_LIMIT = 1_048_576;

export async function readText(sourceId: string, path: string, signal: AbortSignal, offset = 0, limit = TEXT_PART_LIMIT): Promise<TextPart> {
  const body = await getJson(sourceUrl(sourceId, "text", { path, offset: String(offset), limit: String(limit) }), signal);
  if (!isRecord(body) || typeof body.text !== "string") throw invalidResponse("text preview");
  return {
    text: body.text,
    size: typeof body.size === "number" ? body.size : body.text.length,
    nextOffset: typeof body.nextOffset === "number" && body.nextOffset > offset ? body.nextOffset : null,
  };
}
