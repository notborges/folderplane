import { extensionOf, fileCategory } from "../files/fileTypes";
import type { Entry } from "../files/types";

export type ViewerKind = "image" | "video" | "audio" | "pdf" | "markdown" | "text" | "info";

// Must stay within the server's inline allowlist (internal/httpapi/content.go);
// anything else arrives as an attachment the browser won't render. SVG can
// carry script, so the server never serves it inline; it opens as text.
// HEIC and RAW fall back to the info card with a download. Chrome plays
// Matroska; where a browser or codec can't, the video viewer and thumbnail
// fall back the same way they do for any unplayable video.
const IMAGES = new Set(["jpg", "jpeg", "png", "gif", "webp", "avif"]);
const VIDEOS = new Set(["mp4", "m4v", "webm", "mov", "mkv"]);
const AUDIO = new Set(["mp3", "m4a", "aac", "wav", "flac", "ogg", "oga", "opus"]);
const MARKDOWN = new Set(["md", "markdown"]);
const EXTRA_TEXT = new Set(["svg", "csv", "tsv", "srt", "vtt", "env", "gitignore", "dockerfile", "makefile", "lock", "properties", "nfo"]);
const TEXT_NAMES = new Set(["readme", "license", "copying", "dockerfile", "makefile", "caddyfile", "authors", "changelog"]);

/** Files without a known type are tried as text up to this size. */
export const TEXT_SNIFF_LIMIT = 2 * 1024 * 1024;

export function viewerKind(entry: Pick<Entry, "name" | "kind" | "size">): ViewerKind {
  if (entry.kind !== "file") return "info";
  const extension = extensionOf(entry.name);
  if (IMAGES.has(extension)) return "image";
  if (VIDEOS.has(extension)) return "video";
  if (AUDIO.has(extension)) return "audio";
  if (extension === "pdf") return "pdf";
  if (MARKDOWN.has(extension)) return "markdown";
  const category = fileCategory(entry);
  if (category === "text" || category === "code" || EXTRA_TEXT.has(extension)) return "text";
  if (TEXT_NAMES.has(entry.name.toLowerCase())) return "text";
  if (category === "file" && entry.size <= TEXT_SNIFF_LIMIT) return "text";
  return "info";
}

/** Natural frame size for a new viewer on the board. */
export function viewerSize(kind: ViewerKind): { width: number; height: number } {
  switch (kind) {
    case "image": return { width: 480, height: 360 };
    case "video": return { width: 640, height: 400 };
    case "audio": return { width: 480, height: 196 };
    case "pdf": return { width: 520, height: 680 };
    case "markdown":
    case "text": return { width: 560, height: 520 };
    case "info": return { width: 300, height: 220 };
  }
}
