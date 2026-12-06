import { thumbnailUrl } from "../../api/content";
import type { Entry } from "../../files/types";
import { PreviewCache } from "../../thumbnails/cache";
import { PreviewSheet } from "../../thumbnails/previewSheet";

/** Seek preview frames come in parts this many wide, one picture each; the server decides. */
export const SEEK_PART_FRAMES = 10;

/** How many seek preview frames a video has: one per ten seconds, 10 to 100, in whole parts. Matches the server. */
export function seekFrameCount(duration: number): number {
  return Math.min(100, Math.max(10, Math.ceil(duration / 100) * SEEK_PART_FRAMES));
}

/** Which frame shows a moment: its part and its place in that part's row. */
export function seekFrameAt(time: number, duration: number): { part: number; column: number } {
  const frames = seekFrameCount(duration);
  const index = Math.min(frames - 1, Math.max(0, Math.floor((time / duration) * frames)));
  return { part: Math.floor(index / SEEK_PART_FRAMES), column: index % SEEK_PART_FRAMES };
}

/**
 * One part of a seek preview. It loads when the pointer first reaches its
 * stretch of the seek bar, so a video watched without seeking costs nothing,
 * and counts as ready once decoded.
 */
export type SeekSheet = PreviewSheet;

const sheets = new PreviewCache<SeekSheet>(60);

export function seekSheetFor(sourceId: string, entry: Entry, part: number): SeekSheet {
  const key = `${sourceId}\n${entry.path}\n${entry.modifiedAt}\n${part}`;
  let sheet = sheets.get(key);
  if (!sheet) {
    sheet = new PreviewSheet(thumbnailUrl(sourceId, entry.path, 256, entry.modifiedAt, { seekPart: part }), SEEK_PART_FRAMES);
    sheets.set(key, sheet);
  }
  return sheet;
}
