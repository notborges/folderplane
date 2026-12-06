import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { Camera } from "./model";

const DURATION_MS = 240;

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

/**
 * Smoothly moves the camera to a target. Zoom interpolates logarithmically so
 * zooming in and out feel equally fast, and the viewport centre moves in a
 * straight line so the view doesn't swing sideways. Respects reduced motion.
 */
export function useAnimatedCamera(
  cameraRef: RefObject<Camera>,
  setCamera: (camera: Camera) => void,
  viewportSize: () => { width: number; height: number },
) {
  const frame = useRef(0);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  return useCallback((target: Camera) => {
    cancelAnimationFrame(frame.current);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setCamera(target);
      return;
    }
    const from = cameraRef.current;
    const { width, height } = viewportSize();
    const centre = (camera: Camera) => ({ x: camera.x + width / 2 / camera.zoom, y: camera.y + height / 2 / camera.zoom });
    const fromCentre = centre(from);
    const toCentre = centre(target);
    const start = performance.now();

    const step = (now: number) => {
      const t = easeOutCubic(Math.min(1, (now - start) / DURATION_MS));
      const zoom = Math.exp(Math.log(from.zoom) + (Math.log(target.zoom) - Math.log(from.zoom)) * t);
      const cx = fromCentre.x + (toCentre.x - fromCentre.x) * t;
      const cy = fromCentre.y + (toCentre.y - fromCentre.y) * t;
      setCamera({ zoom, x: cx - width / 2 / zoom, y: cy - height / 2 / zoom });
      if (t < 1) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  }, [cameraRef, setCamera, viewportSize]);
}
