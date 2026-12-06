import type { PointerEvent as ReactPointerEvent } from "react";

interface DragOptions {
  /** Pixels the pointer must travel before the drag starts (click vs drag). */
  threshold?: number;
  /** CSS cursor applied everywhere while dragging. */
  cursor?: string;
  onStart?: (event: PointerEvent) => void;
  /** Total screen-space offset since pointer down. */
  onMove: (dx: number, dy: number, event: PointerEvent) => void;
  /** `dragged` is false when the pointer never passed the threshold. */
  onEnd?: (event: PointerEvent, dragged: boolean) => void;
  onCancel?: () => void;
}

// Drags in progress, so a gesture that takes over (a second finger starting a
// pinch) can cancel whatever the first finger began.
const active = new Set<() => void>();

/** Cancels every drag in progress, as Escape would. */
export function cancelPointerDrags(): void {
  [...active].forEach(cancel => cancel());
}

/**
 * Tracks one pointer from a pointerdown until release, on window so that
 * moving fast or leaving the element never drops the gesture. Escape cancels.
 */
export function startPointerDrag(down: ReactPointerEvent | PointerEvent, options: DragOptions): void {
  const { threshold = 0, cursor } = options;
  const pointerId = down.pointerId;
  const startX = down.clientX;
  const startY = down.clientY;
  let dragging = false;
  const root = document.documentElement;

  function begin(event: PointerEvent) {
    dragging = true;
    root.dataset.dragging = "";
    if (cursor) root.style.cursor = cursor;
    options.onStart?.(event);
  }

  function move(event: PointerEvent) {
    if (event.pointerId !== pointerId) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (!dragging) {
      if (Math.hypot(dx, dy) < threshold) return;
      begin(event);
    }
    options.onMove(dx, dy, event);
  }

  function cleanup() {
    active.delete(cancel);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    delete root.dataset.dragging;
    root.style.removeProperty("cursor");
  }

  function up(event: PointerEvent) {
    if (event.pointerId !== pointerId) return;
    cleanup();
    options.onEnd?.(event, dragging);
  }

  function cancel() {
    cleanup();
    options.onCancel?.();
  }

  function key(event: KeyboardEvent) {
    if (event.key !== "Escape" || !dragging) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }

  active.add(cancel);
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
  if (threshold === 0) begin(down instanceof PointerEvent ? down : down.nativeEvent);
}
