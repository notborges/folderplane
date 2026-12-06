import { useCallback, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { Point, Rect } from "../board/model";
import { normalizeRect } from "../board/camera";
import { startPointerDrag } from "../lib/pointerDrag";

const EDGE = 28;
const MAX_SCROLL_STEP = 18;

/** Converts client coordinates to the scroll area's unscaled content space. */
export function contentPoint(element: HTMLElement, clientX: number, clientY: number): Point {
  const rect = element.getBoundingClientRect();
  // The board scales frames with a CSS transform; undo it.
  const scale = rect.height / element.offsetHeight || 1;
  return {
    x: (clientX - rect.left) / scale + element.scrollLeft,
    y: (clientY - rect.top) / scale + element.scrollTop,
  };
}

/**
 * Rubber-band selection inside a scroll area. The area auto-scrolls while the
 * pointer is held near its top or bottom edge, and the band keeps growing.
 */
export function useMarquee(scrollRef: RefObject<HTMLElement | null>, onChange: (rect: Rect) => void, onCancel: () => void) {
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const frame = useRef(0);

  const begin = useCallback((event: PointerEvent) => {
    const element = scrollRef.current;
    if (!element) return;
    const start = contentPoint(element, event.clientX, event.clientY);
    let pointer = { x: event.clientX, y: event.clientY };

    const update = () => {
      const rect = normalizeRect(start, contentPoint(element, pointer.x, pointer.y));
      setMarquee(rect);
      onChange(rect);
    };

    const autoScroll = () => {
      const bounds = element.getBoundingClientRect();
      const above = bounds.top + EDGE - pointer.y;
      const below = pointer.y - (bounds.bottom - EDGE);
      const step = above > 0 ? -Math.min(MAX_SCROLL_STEP, above / 2) : below > 0 ? Math.min(MAX_SCROLL_STEP, below / 2) : 0;
      if (step !== 0) {
        element.scrollTop += step;
        update();
      }
      frame.current = requestAnimationFrame(autoScroll);
    };

    const stop = () => {
      cancelAnimationFrame(frame.current);
      setMarquee(null);
    };

    startPointerDrag(event, {
      threshold: 3,
      onStart: () => {
        frame.current = requestAnimationFrame(autoScroll);
      },
      onMove: (_dx, _dy, move) => {
        pointer = { x: move.clientX, y: move.clientY };
        update();
      },
      onEnd: stop,
      onCancel: () => {
        stop();
        onCancel();
      },
    });
  }, [onCancel, onChange, scrollRef]);

  return { marquee, begin };
}
