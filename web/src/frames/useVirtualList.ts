import { useLayoutEffect, useState, type RefObject } from "react";

interface VirtualRange {
  /** First and one-past-last item index to render. */
  start: number;
  end: number;
  /** Number of columns (1 for lists). */
  columns: number;
  /** Measured inner width, so callers can compute column widths. */
  width: number;
  totalHeight: number;
  offsetTop: number;
}

interface Options {
  count: number;
  rowHeight: number;
  /** For grids: the minimum item width; columns fill the available width. */
  minColumnWidth?: number;
  /** Extra space above the first row, e.g. a sticky header. */
  headerHeight?: number;
  overscanRows?: number;
}

/**
 * Fixed-height virtualization for lists and grids. Only rows near the visible
 * area are rendered, so a folder of 100k entries costs the same as a small one.
 */
export function useVirtualList(scrollRef: RefObject<HTMLElement | null>, options: Options): VirtualRange {
  const { count, rowHeight, minColumnWidth, headerHeight = 0, overscanRows = 6 } = options;
  const [viewport, setViewport] = useState({ scrollTop: 0, height: 0, width: 0 });

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const measure = () => setViewport({ scrollTop: element.scrollTop, height: element.clientHeight, width: element.clientWidth });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, [scrollRef]);

  const columns = minColumnWidth ? Math.max(1, Math.floor(viewport.width / minColumnWidth)) : 1;
  const rows = Math.ceil(count / columns);
  const firstRow = Math.max(0, Math.floor((viewport.scrollTop - headerHeight) / rowHeight) - overscanRows);
  const lastRow = Math.min(rows, Math.ceil((viewport.scrollTop + viewport.height) / rowHeight) + overscanRows);
  return {
    start: firstRow * columns,
    end: Math.min(count, lastRow * columns),
    columns,
    width: viewport.width,
    totalHeight: rows * rowHeight,
    offsetTop: firstRow * rowHeight,
  };
}
