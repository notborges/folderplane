import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch } from "react";
import type { BoardObject, Camera } from "./model";
import type { BoardAction } from "./reducer";
import type { BoardRefs } from "./useBoardRefs";
import { LABEL_SPACE, type CameraControls } from "./useCameraControls";

/** Room around a focused object, so its edges and label stay clear of the window and floating chrome. */
const FOCUS_PADDING = 24;

interface Focus {
  id: string;
  /** Where the camera was before focusing, to return to. */
  camera: Camera;
  /** The size the object shows while focused; groups keep theirs. */
  size: Size | null;
  /** Its saved size, so a resize while focused can be told apart. */
  saved: Size;
}

interface Size {
  width: number;
  height: number;
}

/**
 * Focus mode, like maximising a window: the object grows to fill the view at
 * 100%, so a folder shows more rows rather than bigger text, until Esc puts
 * the camera back. The bigger size is only shown, never saved: the returned
 * `objects` carry it, the board document keeps the real one. Resizing the
 * focused object keeps the new size and leaves focus. A group has nothing
 * more to show, so focusing one only zooms to it.
 */
export function useFocusMode(refs: BoardRefs, controls: CameraControls, objects: readonly BoardObject[], dispatch: Dispatch<BoardAction>) {
  const { animateTo, cameraFitting, viewportSize } = controls;
  const [focus, setFocus] = useState<Focus | null>(null);
  const focusRef = useRef(focus);
  focusRef.current = focus;

  const exitFocus = useCallback(() => {
    const current = focusRef.current;
    if (!current) return;
    setFocus(null);
    animateTo(current.camera);
  }, [animateTo]);

  const toggleFocus = useCallback((id: string) => {
    const current = focusRef.current;
    if (current?.id === id) {
      exitFocus();
      return;
    }
    const object = refs.objects.current.find(candidate => candidate.id === id);
    if (!object) return;
    const camera = current?.camera ?? refs.camera.current;
    const saved = { width: object.width, height: object.height };

    if (object.kind === "group") {
      setFocus({ id, camera, size: null, saved });
      animateTo(cameraFitting(object, FOCUS_PADDING));
      return;
    }
    const size = viewportSize();
    const inset = refs.safeArea.current;
    setFocus({
      id,
      camera,
      saved,
      size: {
        width: Math.round(size.width - inset.left - inset.right - FOCUS_PADDING * 2),
        height: Math.round(size.height - inset.top - inset.bottom - FOCUS_PADDING * 2 - LABEL_SPACE),
      },
    });
    dispatch({ type: "raise", ids: [id] });
    animateTo({ zoom: 1, x: object.x - inset.left - FOCUS_PADDING, y: object.y - LABEL_SPACE - inset.top - FOCUS_PADDING });
  }, [animateTo, cameraFitting, dispatch, exitFocus, refs.camera, refs.objects, refs.safeArea, viewportSize]);

  // Esc from the board, an object's label or nowhere in particular returns.
  // Inside an object (a folder list, a player, a text field) Esc keeps its
  // own meaning, and menus and dialogs handle theirs first.
  useEffect(() => {
    if (!focus) return;
    function onKeyDown(event: KeyboardEvent) {
      // An inert board sits under a modal, which owns Escape even when focus fell to the page.
      if (event.key !== "Escape" || event.defaultPrevented || refs.viewport.current?.closest("[inert]")) return;
      const target = event.target;
      const fromBoard = target === document.body || target === refs.viewport.current
        || (target instanceof Element && target.closest("[data-label-handle]") !== null);
      if (!fromBoard) return;
      event.preventDefault();
      event.stopPropagation();
      exitFocus();
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [exitFocus, focus, refs.viewport]);

  // Focus ends where it stands when the object goes away (removed, or another
  // board opened) or is resized, which saves the size it was given.
  const target = focus ? objects.find(object => object.id === focus.id) : undefined;
  const intact = focus !== null && target !== undefined && target.width === focus.saved.width && target.height === focus.saved.height;
  useEffect(() => {
    if (focus && !intact) setFocus(null);
  }, [focus, intact]);

  const shown = useMemo(() => {
    if (!intact || !focus.size) return objects;
    const size = focus.size;
    return objects.map(object => (object.id === focus.id ? { ...object, ...size } : object));
  }, [focus, intact, objects]);

  return { focusedId: intact ? focus.id : null, toggleFocus, objects: shown };
}
