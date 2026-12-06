import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { contentUrl } from "../api/content";
import type { Entry } from "../files/types";
import { useSettled } from "../lib/useSettled";
import { viewerZoomKey, wheelZoomFactor, ZOOM_STEP } from "../lib/zoomInput";
import { IconButton } from "../ui/Button";
import { Loading } from "../ui/Loading";
import { loadPdfjs } from "./pdfjs";
import { useInQuickLook, ViewerTools, ZoomReadout } from "./ViewerTools";
import { ViewerMessage } from "./ViewerMessage";
import styles from "./PdfViewer.module.css";

/** Pages sit closer in a small frame and get more air in a large one. */
const ROOMY_WIDTH = 640;
function pageSpacing(viewerWidth: number): { padding: number; gap: number } {
  return viewerWidth >= ROOMY_WIDTH ? { padding: 32, gap: 24 } : { padding: 16, gap: 12 };
}
/**
 * Zoom is a multiple of the width that fits; 1 fits the page to the viewer,
 * though never past actual size, where a wide viewer would make a line of
 * text too long to read.
 */
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
/** Pages re-render this long after zooming stops; until then they stretch. */
const RENDER_DELAY_MS = 150;
/** Wider canvases cost more memory than the extra sharpness is worth. */
const MAX_CANVAS_WIDTH = 4096;
/** CSS pixels per PDF point at 100%. */
const POINT = 96 / 72;

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

interface PdfViewerProps {
  sourceId: string;
  entry: Entry;
}

export function PdfViewer({ sourceId, entry }: PdfViewerProps) {
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  const [viewerWidth, setViewerWidth] = useState(0);
  const [aspect, setAspect] = useState(1.294);
  const [pageWidth, setPageWidth] = useState(612);
  const [zoom, setZoom] = useState(1);
  const spacing = pageSpacing(viewerWidth);
  const fitWidth = viewerWidth > 0 ? Math.min(Math.max(120, viewerWidth - spacing.padding * 2), pageWidth * POINT) : 0;
  const width = Math.round(fitWidth * zoom);
  const renderWidth = useSettled(width, RENDER_DELAY_MS);
  const inQuickLook = useInQuickLook();
  // The document point that stays put while zooming: a fraction of the
  // content, and where it sat in the viewport.
  const anchor = useRef<{ x: number; y: number; atX: number; atY: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | null = null;
    setDocument(null);
    setError(null);
    loadPdfjs()
      .then(pdfjs => {
        if (cancelled) return null;
        // Scripting and XFA stay off: this is a viewer, not a PDF runtime.
        const task = pdfjs.getDocument({ url: contentUrl(sourceId, entry.path), enableXfa: false });
        destroy = () => void task.destroy();
        return task.promise;
      })
      .then(async loaded => {
        if (!loaded || cancelled) return;
        const first = await loaded.getPage(1);
        const viewport = first.getViewport({ scale: 1 });
        if (cancelled) return;
        setAspect(viewport.height / viewport.width);
        setPageWidth(viewport.width);
        setDocument(loaded);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        const name = reason instanceof Error ? reason.name : "";
        setError(name === "PasswordException" ? "This PDF is password protected." : "This PDF couldn't be opened.");
      });
    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [sourceId, entry.path, entry.modifiedAt]);

  useLayoutEffect(() => {
    if (!scrollElement) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = () => setViewerWidth(scrollElement.clientWidth);
    measure();
    // Re-rendering pages is expensive; wait for the resize to settle.
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(measure, 150);
    });
    observer.observe(scrollElement);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [scrollElement]);

  /** Zooms to `next(zoom)`, keeping the point at (atX, atY) in the viewer still. */
  function zoomTo(next: (zoom: number) => number, atX?: number, atY?: number) {
    const element = scrollElement;
    const target = clampZoom(next(zoom));
    if (!element || target === zoom) return;
    const x = atX ?? element.clientWidth / 2;
    const y = atY ?? element.clientHeight / 2;
    anchor.current = {
      x: (element.scrollLeft + x) / element.scrollWidth,
      y: (element.scrollTop + y) / element.scrollHeight,
      atX: x,
      atY: y,
    };
    setZoom(target);
  }

  // Keep the anchored point under the pointer (or centre) once the pages are resized.
  useLayoutEffect(() => {
    const element = scrollElement;
    const point = anchor.current;
    if (!element || !point) return;
    anchor.current = null;
    element.scrollLeft = point.x * element.scrollWidth - point.atX;
    element.scrollTop = point.y * element.scrollHeight - point.atY;
  }, [zoom, scrollElement]);

  // Pinch and ⌃-scroll zoom only in Quick Look; on the board they zoom the board.
  const zoomRef = useRef(zoomTo);
  useLayoutEffect(() => {
    zoomRef.current = zoomTo;
  });
  useEffect(() => {
    if (!inQuickLook || !scrollElement) return;
    const element = scrollElement;
    function onWheel(event: WheelEvent) {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      zoomRef.current(zoom => zoom * wheelZoomFactor(event), event.clientX - rect.left, event.clientY - rect.top);
    }
    function onKeyDown(event: KeyboardEvent) {
      const zoom = viewerZoomKey(event);
      if (zoom === "in") zoomRef.current(zoom => zoom * ZOOM_STEP);
      else if (zoom === "out") zoomRef.current(zoom => zoom / ZOOM_STEP);
      else if (zoom === "fit") zoomRef.current(() => 1);
      else return;
      event.preventDefault();
    }
    element.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      element.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [inQuickLook, scrollElement]);

  if (error) return <ViewerMessage sourceId={sourceId} entry={entry} reason={error} />;

  return (
    <div className={styles.viewer}>
      <div ref={setScrollElement} className={styles.pdf} data-scroll-area="" style={{ padding: spacing.padding, gap: spacing.gap }}>
        {!document && <Loading label="Opening PDF…" />}
        {document && width > 0 && Array.from({ length: document.numPages }, (_, index) => (
          <PdfPage key={index} document={document} pageNumber={index + 1} width={width} renderWidth={renderWidth} defaultAspect={aspect} root={scrollElement} />
        ))}
      </div>
      {document && width > 0 && (
        <ViewerTools>
          <IconButton icon="zoomOut" label="Zoom out" shortcut="−" disabled={zoom <= MIN_ZOOM} onClick={() => zoomTo(zoom => zoom / ZOOM_STEP)} />
          <ZoomReadout scale={width / (pageWidth * POINT)} title="Fit (0)" onClick={() => zoomTo(() => 1)} />
          <IconButton icon="zoomIn" label="Zoom in" shortcut="+" disabled={zoom >= MAX_ZOOM} onClick={() => zoomTo(zoom => zoom * ZOOM_STEP)} />
        </ViewerTools>
      )}
    </div>
  );
}

interface PdfPageProps {
  document: PDFDocumentProxy;
  pageNumber: number;
  /** Layout width; the canvas stretches to it until it re-renders at `renderWidth`. */
  width: number;
  renderWidth: number;
  defaultAspect: number;
  root: HTMLElement | null;
}

/** Renders its page only once it scrolls near the visible area. */
function PdfPage({ document, pageNumber, width, renderWidth, defaultAspect, root }: PdfPageProps) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [aspect, setAspect] = useState(defaultAspect);

  useEffect(() => {
    const element = holder.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setNear(entry?.isIntersecting ?? false), { root, rootMargin: "600px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [root]);

  useEffect(() => {
    if (!near || !canvas.current || renderWidth <= 0) return;
    const target = canvas.current;
    let cancelled = false;
    let cancelRender: (() => void) | null = null;
    void document.getPage(pageNumber).then(page => {
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      setAspect(base.height / base.width);
      const pixels = Math.min(renderWidth * (window.devicePixelRatio || 1), MAX_CANVAS_WIDTH);
      const viewport = page.getViewport({ scale: pixels / base.width });
      // Resizing a canvas clears it, so draw offscreen and swap once done:
      // the stretched page stays on screen until the sharp one is ready.
      const offscreen = window.document.createElement("canvas");
      offscreen.width = Math.floor(viewport.width);
      offscreen.height = Math.floor(viewport.height);
      const task = page.render({ canvas: offscreen, viewport });
      cancelRender = () => task.cancel();
      task.promise.then(() => {
        if (cancelled) return;
        target.width = offscreen.width;
        target.height = offscreen.height;
        target.getContext("2d")?.drawImage(offscreen, 0, 0);
      }, () => undefined);
    });
    return () => {
      cancelled = true;
      cancelRender?.();
    };
  }, [document, near, pageNumber, renderWidth]);

  return (
    <div ref={holder} className={styles.page} style={{ width, height: Math.round(width * aspect) }} aria-label={`Page ${pageNumber}`} role="img">
      <canvas ref={canvas} className={styles.canvas} />
    </div>
  );
}
