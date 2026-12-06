import { createContext, useContext, type RefCallback } from "react";

/**
 * Hands the camera's zoom to the elements held at a constant size on screen:
 * labels, selection rings, resize handles, zoomed-out names and counts. Each
 * reads it as `--zoom`.
 *
 * Setting it once on the world would be simpler, but every element inside
 * every object would then be restyled on every frame of a zoom, thumbnails
 * and viewers included. Instead `--zoom` is registered as not inherited (see
 * Board.module.css) and written straight onto the elements that use it, so a
 * zoom frame restyles those and nothing else.
 */
export class ZoomScale {
  private readonly elements = new Set<HTMLElement | SVGElement>();

  constructor(private zoom: number) {}

  update(zoom: number) {
    if (zoom === this.zoom) return;
    this.zoom = zoom;
    for (const element of this.elements) write(element, zoom);
  }

  readonly attach: RefCallback<HTMLElement | SVGElement> = element => {
    if (!element) return;
    this.elements.add(element);
    write(element, this.zoom);
    return () => {
      this.elements.delete(element);
    };
  };
}

function write(element: HTMLElement | SVGElement, zoom: number) {
  element.style.setProperty("--zoom", String(zoom));
}

export const ZoomScaleContext = createContext<ZoomScale | null>(null);

/**
 * A ref for an element that reads `--zoom`. Outside a board it does nothing
 * and the element sees the property's initial value, 1.
 */
export function useZoomScale(): RefCallback<HTMLElement | SVGElement> | undefined {
  return useContext(ZoomScaleContext)?.attach;
}
