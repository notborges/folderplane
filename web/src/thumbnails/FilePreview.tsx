import { useEffect, useReducer, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { contentUrl, thumbnailUrl } from "../api/content";
import { extensionOf, fileCategory } from "../files/fileTypes";
import { FileIcon, FolderGlyph } from "../files/FileIcon";
import type { Entry } from "../files/types";
import { cx } from "../lib/cx";
import { useAsync } from "../lib/useAsync";
import { formatTime } from "../player/player";
import { viewerKind } from "../viewers/viewerKind";
import { CoverArt } from "./CoverArt";
import { folderSample, pdfCover, textSnippet } from "./generators";
import { STORYBOARD_COLUMNS, STORYBOARD_FRAMES, STORYBOARD_ROWS, storyboardFor, type Storyboard } from "./storyboard";
import { videoInfo } from "./videoInfo";
import { useInView } from "./useInView";
import styles from "./FilePreview.module.css";

/**
 * - tile: a folder grid thumbnail. Photos and video fill it; pages sit inside it.
 * - overview: the same, smaller, without badges (a folder seen from afar).
 * - frame: a pinned file seen from afar; images keep their whole picture.
 */
export type PreviewVariant = "tile" | "overview" | "frame";

interface FilePreviewProps {
  sourceId: string;
  entry: Entry;
  variant: PreviewVariant;
}

// The server thumbnails what the Go standard library decodes. Other
// browser-native images are small enough to show directly.
const SERVER_THUMBNAILS = new Set(["jpg", "jpeg", "png", "gif"]);
const DIRECT_IMAGES = new Set(["webp", "avif"]);
const DIRECT_LIMIT = 4 * 1024 * 1024;

export function thumbnailSource(sourceId: string, entry: Entry, size: 256 | 512): string | null {
  if (entry.kind !== "file" || fileCategory(entry) !== "image") return null;
  const extension = extensionOf(entry.name);
  if (SERVER_THUMBNAILS.has(extension)) return thumbnailUrl(sourceId, entry.path, size, entry.modifiedAt);
  if (DIRECT_IMAGES.has(extension) && entry.size <= DIRECT_LIMIT) return contentUrl(sourceId, entry.path);
  return null;
}

/** The best picture of a file the browser can produce, loaded when it comes into view. */
export function FilePreview({ sourceId, entry, variant }: FilePreviewProps) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref);
  return (
    <div ref={ref} className={styles.preview} data-variant={variant}>
      {inView ? <PreviewContent sourceId={sourceId} entry={entry} variant={variant} /> : <Glyph entry={entry} variant={variant} />}
    </div>
  );
}

function PreviewContent({ sourceId, entry, variant }: FilePreviewProps) {
  if (entry.kind === "directory") return <FolderCover sourceId={sourceId} entry={entry} variant={variant} />;
  const image = thumbnailSource(sourceId, entry, variant === "frame" ? 512 : 256);
  if (image) return <ImageCover src={image} entry={entry} variant={variant} />;
  // Any video the server's FFmpeg reads gets a picture, played here or not.
  if (fileCategory(entry) === "video") return <VideoCover sourceId={sourceId} entry={entry} variant={variant} />;
  switch (viewerKind(entry)) {
    case "audio": return <AudioCover sourceId={sourceId} entry={entry} variant={variant} />;
    case "pdf": return <PdfCover sourceId={sourceId} entry={entry} variant={variant} />;
    case "markdown":
    case "text": return entry.size > 0 ? <TextCover sourceId={sourceId} entry={entry} variant={variant} /> : <Glyph entry={entry} variant={variant} />;
    default: return <Glyph entry={entry} variant={variant} />;
  }
}

/** For files the browser can't draw (HEIC, archives…): the type glyph, which names the extension. */
function Glyph({ entry, variant }: { entry: Entry; variant: PreviewVariant }) {
  return (
    <div className={styles.glyph} data-variant={variant}>
      {entry.kind === "directory" ? <FolderGlyph size={variant === "overview" ? 34 : 52} /> : <FileIcon entry={entry} size={variant === "overview" ? 30 : 44} />}
    </div>
  );
}

/** Fades the picture in once decoded, so tiles don't pop in half-drawn. */
function useLoaded(): [boolean, () => void] {
  const [loaded, setLoaded] = useState(false);
  return [loaded, () => setLoaded(true)];
}

function ImageCover({ src, entry, variant }: { src: string; entry: Entry; variant: PreviewVariant }) {
  const [failed, setFailed] = useState(false);
  const [loaded, onLoad] = useLoaded();
  if (failed) return <Glyph entry={entry} variant={variant} />;
  return (
    <img
      className={cx(styles.media, variant === "frame" && styles.contain)}
      data-loaded={loaded || undefined}
      src={src}
      alt=""
      decoding="async"
      draggable={false}
      onLoad={onLoad}
      onError={() => setFailed(true)}
    />
  );
}

/**
 * A video's own frame, which the server takes from a tenth of the way in,
 * past black openings and logos. While the pointer rests on the file, the
 * tile steps through a few frames from across the video, and short marks
 * along the top show which.
 */
function VideoCover({ sourceId, entry, variant }: FilePreviewProps) {
  const size = variant === "frame" ? 512 : 256;
  const info = useAsync(() => videoInfo(sourceId, entry), [sourceId, entry.path, entry.modifiedAt]);
  const [failed, setFailed] = useState(false);
  const [loaded, onLoad] = useLoaded();
  const area = useRef<HTMLDivElement>(null);
  const frames = useHoverFrames(area, sourceId, entry, size, variant !== "overview");
  if (failed) return <Glyph entry={entry} variant={variant} />;
  const fit = variant === "frame" && styles.contain;
  const length = info.status === "ready" && info.value.duration > 0 ? info.value.duration : Number.NaN;
  return (
    <div ref={area} className={styles.videoArea}>
      <img
        className={cx(styles.media, fit)}
        data-loaded={loaded || undefined}
        src={thumbnailUrl(sourceId, entry.path, size, entry.modifiedAt)}
        alt=""
        decoding="async"
        draggable={false}
        onLoad={onLoad}
        onError={() => setFailed(true)}
      />
      {frames.storyboard && frames.index !== null && (
        <>
          <span className={cx(styles.storyFrame, fit)} style={frameStyle(frames.storyboard, frames.index)} aria-hidden="true" />
          <span className={styles.frameSteps} aria-hidden="true">
            {Array.from({ length: STORYBOARD_FRAMES }, (_, step) => (
              <span key={step} className={styles.frameStep} data-current={step === frames.index || undefined} />
            ))}
          </span>
        </>
      )}
      {variant !== "overview" && (
        <span className={styles.badge}>
          <svg width="7" height="8" viewBox="0 0 7 8" aria-hidden="true"><path d="M0 0.6v6.8c0 .4.5.7.8.4l5.9-3.4a.5.5 0 0 0 0-.8L.8.2C.5 0 0 .2 0 .6Z" fill="currentColor" /></svg>
          {Number.isFinite(length) ? formatTime(length) : "Video"}
        </span>
      )}
    </div>
  );
}

/** Places a storyboard so the frame at `index` shows; see .storyFrame. */
function frameStyle(storyboard: Storyboard, index: number): CSSProperties {
  return {
    "--sheet": `url("${storyboard.sheet!.src}")`,
    "--ratio": storyboard.ratio,
    "--columns": STORYBOARD_COLUMNS,
    "--rows": STORYBOARD_ROWS,
    "--column": index % STORYBOARD_COLUMNS,
    "--row": Math.floor(index / STORYBOARD_COLUMNS),
  } as CSSProperties;
}

/** A pointer passing over a tile on its way elsewhere doesn't start it. */
const HOVER_DELAY_MS = 250;
const FRAME_MS = 700;

/**
 * While the pointer rests on the video's file (its whole tile in a folder,
 * name included), which storyboard frame to show, stepping on its own and
 * starting over at the end. Only a mouse or pen hovers; touch keeps the poster.
 */
function useHoverFrames(area: RefObject<HTMLElement | null>, sourceId: string, entry: Entry, size: 256 | 512, enabled: boolean) {
  const [hovering, setHovering] = useState(false);
  const [index, setIndex] = useState(0);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const storyboard = hovering ? storyboardFor(sourceId, entry, size) : null;
  const ready = Boolean(storyboard?.sheet);

  useEffect(() => {
    const element = area.current;
    const target = element?.closest<HTMLElement>('[role="option"]') ?? element;
    if (!enabled || !target) return;
    let timer = 0;
    const enter = (event: globalThis.PointerEvent) => {
      if (event.pointerType === "touch") return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setHovering(true), HOVER_DELAY_MS);
    };
    const leave = () => {
      window.clearTimeout(timer);
      setHovering(false);
    };
    target.addEventListener("pointerenter", enter);
    target.addEventListener("pointerleave", leave);
    return () => {
      window.clearTimeout(timer);
      target.removeEventListener("pointerenter", enter);
      target.removeEventListener("pointerleave", leave);
    };
  }, [area, enabled]);

  useEffect(() => {
    if (!storyboard) return;
    const unsubscribe = storyboard.subscribe(redraw);
    storyboard.load();
    return unsubscribe;
  }, [storyboard]);

  useEffect(() => {
    if (!ready) return;
    setIndex(0);
    const timer = window.setInterval(() => setIndex(current => (current + 1) % STORYBOARD_FRAMES), FRAME_MS);
    return () => window.clearInterval(timer);
  }, [ready]);

  return { storyboard: ready ? storyboard : null, index: ready ? index : null };
}

function AudioCover({ sourceId, entry, variant }: FilePreviewProps) {
  return <CoverArt className={styles.cover} sourceId={sourceId} entry={entry} size={variant === "frame" ? 512 : 256} />;
}

function PdfCover({ sourceId, entry, variant }: FilePreviewProps) {
  const cover = useAsync(() => pdfCover(sourceId, entry), [sourceId, entry.path, entry.modifiedAt]);
  if (cover.status === "failed") return <Glyph entry={entry} variant={variant} />;
  return (
    <Page>
      {cover.status === "ready" ? <img className={styles.pageImage} src={cover.value} alt="" draggable={false} /> : <span className={styles.pageBlank} />}
    </Page>
  );
}

function TextCover({ sourceId, entry, variant }: FilePreviewProps) {
  const snippet = useAsync(() => textSnippet(sourceId, entry), [sourceId, entry.path, entry.modifiedAt]);
  if (snippet.status === "failed") return <Glyph entry={entry} variant={variant} />;
  const code = fileCategory(entry) === "code";
  return (
    <Page dark={code}>
      <span className={cx(styles.snippet, code && styles.code)}>{snippet.status === "ready" ? snippet.value : ""}</span>
    </Page>
  );
}

/** A sheet standing in the tile, the way a document looks on a desk. */
function Page({ dark = false, children }: { dark?: boolean; children: ReactNode }) {
  return (
    <div className={styles.desk}>
      <div className={styles.page} data-dark={dark || undefined}>{children}</div>
    </div>
  );
}

const STACK_SIZE = 3;

/**
 * What a folder's cover shows: its videos if it has any, since the pictures
 * beside a film are usually posters and promos; otherwise its photos.
 */
function coverEntries(sample: readonly Entry[]): Entry[] {
  const files = sample.filter(entry => entry.kind === "file");
  const videos = files.filter(entry => fileCategory(entry) === "video");
  const chosen = videos.length > 0 ? videos : files.filter(entry => fileCategory(entry) === "image");
  return chosen.slice(0, STACK_SIZE);
}

/** A folder shows a few of the pictures and videos inside it, fanned like prints. */
function FolderCover({ sourceId, entry, variant }: FilePreviewProps) {
  const sample = useAsync(() => folderSample(sourceId, entry), [sourceId, entry.path, entry.modifiedAt]);
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const sources = sample.status === "ready"
    // Later prints lie on top, so the first choice goes last.
    ? coverEntries(sample.value).reverse().flatMap(child => {
      const src = fileCategory(child) === "video"
        ? thumbnailUrl(sourceId, child.path, 256, child.modifiedAt)
        : thumbnailSource(sourceId, child, 256);
      return src && !failed.has(src) ? [src] : [];
    })
    : [];
  if (sources.length === 0) return <Glyph entry={entry} variant={variant} />;
  return (
    <div className={styles.stack} data-count={sources.length}>
      {sources.map(src => <Print key={src} src={src} onError={() => setFailed(current => new Set(current).add(src))} />)}
      <span className={styles.folderMark} data-variant={variant}><FolderGlyph /></span>
    </div>
  );
}

/** A picture in the fan. It holds its place until decoded, then fades in; one that fails leaves the fan. */
function Print({ src, onError }: { src: string; onError: () => void }) {
  const [ready, setReady] = useState(false);
  // Keyed on readiness so the print fades in when its picture arrives.
  return <img key={ready ? "ready" : "pending"} className={styles.print} src={src} data-pending={!ready || undefined} alt="" decoding="async" draggable={false} onLoad={() => setReady(true)} onError={onError} />;
}
