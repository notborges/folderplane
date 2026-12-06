import { useCallback } from "react";
import { boundsOf, fitRect, screenToWorld, zoomAt } from "./camera";
import type { BoardObject, Camera, Point, Rect } from "./model";
import { useAnimatedCamera } from "./useAnimatedCamera";
import type { BoardRefs } from "./useBoardRefs";

/** Room above an object for its label. */
export const LABEL_SPACE = 32;
/** Below this zoom, objects are previews rather than working frames. */
const WORKING_ZOOM = 0.6;
const REVEAL_MARGIN = 24;

/** Moving the camera: converting coordinates, fitting, zooming and revealing objects. */
export function useCameraControls(refs: BoardRefs, setCamera: (camera: Camera) => void) {
  const viewportSize = useCallback(() => ({
    width: refs.viewport.current?.clientWidth ?? 0,
    height: refs.viewport.current?.clientHeight ?? 0,
  }), [refs.viewport]);

  const clientToViewport = useCallback((clientX: number, clientY: number): Point => {
    const rect = refs.viewport.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  }, [refs.viewport]);

  const clientToWorld = useCallback((clientX: number, clientY: number) =>
    screenToWorld(refs.camera.current, clientToViewport(clientX, clientY)), [clientToViewport, refs.camera]);

  const animateTo = useAnimatedCamera(refs.camera, setCamera, viewportSize);

  /** The camera that fits `rect` (plus its label) into the uncovered part of the viewport. */
  const cameraFitting = useCallback((rect: Rect, padding?: number): Camera => {
    const size = viewportSize();
    const inset = refs.safeArea.current;
    const area = { width: Math.max(200, size.width - inset.left - inset.right), height: Math.max(160, size.height - inset.top - inset.bottom) };
    const camera = fitRect({ ...rect, y: rect.y - LABEL_SPACE, height: rect.height + LABEL_SPACE }, area, padding);
    return { ...camera, x: camera.x - inset.left / camera.zoom, y: camera.y - inset.top / camera.zoom };
  }, [refs.safeArea, viewportSize]);

  const fitObjects = useCallback((objects: readonly BoardObject[]) => {
    const bounds = boundsOf(objects);
    if (bounds) animateTo(cameraFitting(bounds));
  }, [animateTo, cameraFitting]);

  const fitAll = useCallback(() => fitObjects(refs.objects.current), [fitObjects, refs.objects]);

  const fitSelection = useCallback(() => {
    const selected = refs.objects.current.filter(object => refs.selection.current.has(object.id));
    fitObjects(selected.length > 0 ? selected : refs.objects.current);
  }, [fitObjects, refs.objects, refs.selection]);

  const zoomTo = useCallback((zoom: number) => {
    const size = viewportSize();
    animateTo(zoomAt(refs.camera.current, zoom, { x: size.width / 2, y: size.height / 2 }));
  }, [animateTo, refs.camera, viewportSize]);

  const zoomBy = useCallback((factor: number) => zoomTo(refs.camera.current.zoom * factor), [refs.camera, zoomTo]);

  // Brings an object fully into the uncovered area, panning at the current
  // zoom when it fits and zooming out only when it must.
  const reveal = useCallback((id: string) => {
    const object = refs.objects.current.find(candidate => candidate.id === id);
    if (!object) return;
    const camera = refs.camera.current;
    const size = viewportSize();
    const inset = refs.safeArea.current;
    const left = camera.x + (inset.left + REVEAL_MARGIN) / camera.zoom;
    const top = camera.y + (inset.top + REVEAL_MARGIN) / camera.zoom;
    const right = camera.x + (size.width - inset.right - REVEAL_MARGIN) / camera.zoom;
    const bottom = camera.y + (size.height - inset.bottom - REVEAL_MARGIN) / camera.zoom;
    const fullyVisible = object.x >= left && object.y - LABEL_SPACE >= top && object.x + object.width <= right && object.y + object.height <= bottom;
    if (fullyVisible && camera.zoom >= WORKING_ZOOM) return;
    const zoom = camera.zoom >= WORKING_ZOOM ? camera.zoom : 1;
    const fitted = cameraFitting(object);
    if (fitted.zoom < zoom) {
      animateTo(fitted);
      return;
    }
    const centerX = (inset.left + size.width - inset.right) / 2;
    const centerY = (inset.top + size.height - inset.bottom) / 2;
    animateTo({
      zoom,
      x: object.x + object.width / 2 - centerX / zoom,
      y: object.y + (object.height - LABEL_SPACE) / 2 - centerY / zoom,
    });
  }, [animateTo, cameraFitting, refs.camera, refs.objects, refs.safeArea, viewportSize]);

  return { viewportSize, clientToViewport, clientToWorld, animateTo, cameraFitting, fitAll, fitSelection, zoomTo, zoomBy, reveal };
}

export type CameraControls = ReturnType<typeof useCameraControls>;
