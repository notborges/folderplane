import { thumbnailUrl } from "../api/content";
import type { Entry } from "../files/types";
import { PreviewCache } from "./cache";
import { PreviewSheet } from "./previewSheet";

/** A storyboard is this many frames spread through a video, in a grid this many wide; the server decides both. */
export const STORYBOARD_FRAMES = 6;
export const STORYBOARD_COLUMNS = 3;
export const STORYBOARD_ROWS = STORYBOARD_FRAMES / STORYBOARD_COLUMNS;

/**
 * A video's storyboard: a few frames from across it in one picture, which
 * the server makes and keeps. It loads on the first hover, so an unwatched
 * folder costs nothing, and counts as ready once decoded, so showing a frame
 * never flashes.
 */
export type Storyboard = PreviewSheet;

const storyboards = new PreviewCache<Storyboard>(48, storyboard => storyboard.release());

export function storyboardFor(sourceId: string, entry: Entry, size: 256 | 512): Storyboard {
  const key = `${sourceId}\n${entry.path}\n${entry.modifiedAt}\n${size}`;
  let storyboard = storyboards.get(key);
  if (!storyboard) {
    storyboard = new PreviewSheet(thumbnailUrl(sourceId, entry.path, size, entry.modifiedAt, { storyboard: true }), STORYBOARD_COLUMNS, STORYBOARD_ROWS);
    storyboards.set(key, storyboard);
  }
  return storyboard;
}
