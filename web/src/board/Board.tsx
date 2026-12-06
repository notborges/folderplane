import { memo, useCallback, useImperativeHandle, useLayoutEffect, useMemo, useState, type Dispatch, type ReactNode, type Ref } from "react";
import { cx } from "../lib/cx";
import { createId } from "../lib/id";
import { action, separator, type MenuItem } from "../menus/types";
import { BoardInteractionContext, FocusedObjectContext } from "./BoardContext";
import { intersects, screenToWorld, visibleWorldRect } from "./camera";
import { markFresh } from "./fresh";
import type { Guide } from "./geometry";
import { Minimap } from "./Minimap";
import { useLiveObjects } from "./liveObjects";
import { detailLevel, type BoardDocument, type BoardObject, type Camera, type DetailLevel, type GroupObject, type Point, type Rect } from "./model";
import { arrangeMenu } from "./objectMenu";
import type { BoardAction } from "./reducer";
import { useBoardGestures } from "./useBoardGestures";
import { useBoardRefs, type SafeArea } from "./useBoardRefs";
import { ZOOM_STEP } from "../lib/zoomInput";
import { useCameraControls } from "./useCameraControls";
import { useEnteringObjects } from "./useEnteringObjects";
import { useFocusMode } from "./useFocusMode";
import { useObjectInteraction } from "./useObjectInteraction";
import { useProgressiveObjects, type Presence } from "./useProgressiveObjects";
import { ZoomControls } from "./ZoomControls";
import { ZoomScale, ZoomScaleContext, useZoomScale } from "./zoomScale";
import styles from "./Board.module.css";

export type { SafeArea };

export interface ObjectRenderState {
  detail: DetailLevel;
  selected: boolean;
}

/** Imperative controls for the shell (palette, dock, drag and drop). */
export interface BoardHandle {
  clientToWorld: (clientX: number, clientY: number) => Point;
  /** The world point at the centre of the visible board. */
  center: () => Point;
  visibleRect: () => Rect;
  fitAll: () => void;
  fitSelection: () => void;
  zoomTo: (zoom: number) => void;
  reveal: (id: string) => void;
  focus: () => void;
  /** Adds an empty group at `at` (or the middle of the view) and starts naming it. */
  newGroup: (at?: Point) => void;
}

interface BoardProps {
  document: BoardDocument;
  dispatch: Dispatch<BoardAction>;
  selection: ReadonlySet<string>;
  onSelectionChange: (ids: ReadonlySet<string>) => void;
  renderObject: (object: BoardObject, state: ObjectRenderState) => ReactNode;
  canvasMenu: (world: Point) => MenuItem[];
  emptyState?: ReactNode;
  safeArea?: SafeArea;
  ref?: Ref<BoardHandle>;
}

const NO_INSETS: SafeArea = { top: 0, right: 0, bottom: 0, left: 0 };
// Offscreen objects render as lightweight placeholders. The margin keeps
// objects near the edge mounted so panning doesn't flash empty frames.
const CULL_MARGIN = 600;
/** Ranks objects within the cull margin after every object on screen. */
const OFF_SCREEN = 1e9;
/** World units between grid dots. */
const GRID_SIZE = 24;
/** Below this zoom the grid is too dense to help, so it fades out. */
const GRID_MIN_ZOOM = 0.35;
const NEW_GROUP_SIZE = { width: 720, height: 480 };

/**
 * Stacking order: groups sit behind every other object, larger groups behind
 * the smaller ones they contain; other objects follow document order.
 */
function stackingOf(objects: readonly BoardObject[]): Map<string, number> {
  const groups = objects.filter((object): object is GroupObject => object.kind === "group")
    .sort((a, b) => b.width * b.height - a.width * a.height);
  const stacking = new Map(groups.map((group, index) => [group.id, index + 1]));
  objects.forEach((object, index) => {
    if (object.kind !== "group") stacking.set(object.id, groups.length + index + 1);
  });
  return stacking;
}

/**
 * An endless, pannable and zoomable surface. It owns the camera and object
 * geometry; what each object shows is left to `renderObject`.
 */
export function Board({ document: board, dispatch, selection, onSelectionChange, renderObject, canvasMenu, emptyState, safeArea = NO_INSETS, ref }: BoardProps) {
  const refs = useBoardRefs(board.camera, selection, safeArea);
  const setCamera = useCallback((camera: Camera) => dispatch({ type: "camera", camera }), [dispatch]);
  const controls = useCameraControls(refs, setCamera);
  // Everything below works with objects as shown, which focus mode may have resized.
  const { focusedId, toggleFocus, objects } = useFocusMode(refs, controls, board.objects, dispatch);
  useLayoutEffect(() => {
    refs.objects.current = objects;
  });
  const [guides, setGuides] = useState<Guide[]>([]);
  const interaction = useObjectInteraction(refs, controls, { dispatch, onSelectionChange, toggleFocus, showGuides: setGuides });

  // The board adds selection commands to whatever the shell offers on empty board.
  const boardMenu = useCallback((world: Point): MenuItem[] => {
    const selected = [...refs.selection.current];
    if (selected.length < 2) return canvasMenu(world);
    return [
      ...canvasMenu(world),
      separator("selection"),
      arrangeMenu(interaction, selected),
      action("group", `Group ${selected.length} objects`, () => interaction.group(selected), { icon: "group" }),
    ];
  }, [canvasMenu, interaction, refs.selection]);

  const { moving, marquee, surfaceHandlers } = useBoardGestures(refs, controls, { setCamera, dispatch, onSelectionChange, canvasMenu: boardMenu });
  const viewport = useViewportSize(refs.viewport);
  const [zoomScale] = useState(() => new ZoomScale(board.camera.zoom));
  useLayoutEffect(() => zoomScale.update(board.camera.zoom), [zoomScale, board.camera.zoom]);
  const [showMinimap, setShowMinimap] = useState(true);

  const { clientToWorld, fitAll, fitSelection, reveal, viewportSize, zoomBy, zoomTo } = controls;
  useImperativeHandle(ref, () => ({
    clientToWorld,
    center: () => {
      const size = viewportSize();
      return screenToWorld(refs.camera.current, { x: size.width / 2, y: size.height / 2 });
    },
    visibleRect: () => visibleWorldRect(refs.camera.current, viewportSize()),
    fitAll,
    fitSelection,
    zoomTo,
    reveal,
    focus: () => refs.viewport.current?.focus({ preventScroll: true }),
    newGroup: at => {
      const size = viewportSize();
      const centre = at ?? screenToWorld(refs.camera.current, { x: size.width / 2, y: size.height / 2 });
      const group: GroupObject = {
        id: createId("group"),
        kind: "group",
        name: "",
        x: Math.round(centre.x - NEW_GROUP_SIZE.width / 2),
        y: Math.round(centre.y - NEW_GROUP_SIZE.height / 2),
        ...NEW_GROUP_SIZE,
      };
      markFresh(group.id);
      dispatch({ type: "add", objects: [group] });
      onSelectionChange(new Set([group.id]));
    },
  }), [clientToWorld, dispatch, fitAll, fitSelection, onSelectionChange, refs.camera, refs.viewport, reveal, viewportSize, zoomTo]);

  // Stacking comes from document order, but DOM order stays fixed: moving a
  // node in the DOM would pause its video and reset its scroll position.
  const stacking = useMemo(() => stackingOf(objects), [objects]);
  const renderOrder = useMemo(() => [...objects].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), [objects]);
  const entering = useEnteringObjects(objects);
  const objectsById = useMemo(() => new Map(objects.map(object => [object.id, object])), [objects]);

  const camera = board.camera;
  const detail = detailLevel(camera.zoom);
  const visible = visibleWorldRect(camera, viewport);
  const margin = CULL_MARGIN / camera.zoom;
  const live = useLiveObjects();
  const targets = new Map<string, Presence>(objects.map(object => [object.id, intersects(object, visible, margin) || live.has(object.id) ? detail : "placeholder"]));
  const presence = useProgressiveObjects(targets, id => {
    const object = objectsById.get(id);
    if (!object) return Infinity;
    const distance = Math.hypot(object.x + object.width / 2 - (visible.x + visible.width / 2), object.y + object.height / 2 - (visible.y + visible.height / 2));
    // Objects on screen come before those only within the margin.
    return intersects(object, visible) ? distance : distance + OFF_SCREEN;
  });
  // Snap the translation to device pixels so text at 100% stays sharp.
  const ratio = window.devicePixelRatio || 1;
  const tx = Math.round(-camera.x * camera.zoom * ratio) / ratio;
  const ty = Math.round(-camera.y * camera.zoom * ratio) / ratio;
  const grid = GRID_SIZE * camera.zoom;

  return (
    <BoardInteractionContext.Provider value={interaction}>
      <FocusedObjectContext.Provider value={focusedId}>
        <ZoomScaleContext.Provider value={zoomScale}>
          <div
            ref={refs.viewport}
            className={styles.viewport}
            data-board-surface=""
            data-detail={detail}
            tabIndex={0}
            role="application"
            aria-roledescription="board"
            aria-label="Board. Drag to pan, ⌘ or Ctrl and scroll to zoom, Shift and drag to select."
            {...surfaceHandlers}
          >
            <div
              className={styles.grid}
              data-board-surface=""
              style={{
                backgroundSize: `${grid}px ${grid}px`,
                backgroundPosition: `${tx}px ${ty}px`,
                opacity: camera.zoom < GRID_MIN_ZOOM ? 0 : 1,
              }}
            />
            <div
              className={styles.world}
              data-board-surface=""
              data-moving={moving || undefined}
              style={{ transform: `translate(${tx}px, ${ty}px) scale(${camera.zoom})` }}
            >
              {renderOrder.map(object => (
                <ObjectSlot
                  key={object.id}
                  object={object}
                  zIndex={stacking.get(object.id)!}
                  presence={presence.get(object.id) ?? "placeholder"}
                  selected={selection.has(object.id)}
                  enterIndex={entering.get(object.id)}
                  renderObject={renderObject}
                />
              ))}
              {marquee && (
                <div ref={zoomScale.attach} className={styles.marquee} style={{ left: marquee.x, top: marquee.y, width: marquee.width, height: marquee.height }} />
              )}
              {guides.map(guide => (
                <div
                  key={`${guide.axis}${guide.position}`}
                  ref={zoomScale.attach}
                  className={styles.guide}
                  data-axis={guide.axis}
                  style={guide.axis === "x"
                    ? { left: guide.position, top: guide.from, height: guide.to - guide.from }
                    : { top: guide.position, left: guide.from, width: guide.to - guide.from }}
                />
              ))}
            </div>
            {objects.length === 0 && emptyState}
          </div>
          <div className={styles.navigator}>
            {/* Focus fills the view; the overview would only cover the focused object's corner. */}
          {showMinimap && !focusedId && objects.length > 0 && (
              <Minimap objects={objects} camera={camera} viewport={viewport} selection={selection} onNavigate={setCamera} />
            )}
            <ZoomControls
              zoom={camera.zoom}
              minimapVisible={showMinimap}
              onZoomIn={() => zoomBy(ZOOM_STEP)}
              onZoomOut={() => zoomBy(1 / ZOOM_STEP)}
              onReset={() => zoomTo(1)}
              onFit={fitAll}
              onToggleMinimap={() => setShowMinimap(value => !value)}
            />
          </div>
        </ZoomScaleContext.Provider>
      </FocusedObjectContext.Provider>
    </BoardInteractionContext.Provider>
  );
}

/** The element's size, kept current for culling and the minimap. */
function useViewportSize(element: { current: HTMLElement | null }) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [element]);
  return size;
}

interface ObjectSlotProps {
  object: BoardObject;
  zIndex: number;
  presence: Presence;
  selected: boolean;
  /** Set while the object is new to the board; staggers its entrance. */
  enterIndex: number | undefined;
  renderObject: (object: BoardObject, state: ObjectRenderState) => ReactNode;
}

const ObjectSlot = memo(function ObjectSlot({ object, zIndex, presence, selected, enterIndex, renderObject }: ObjectSlotProps) {
  const zoomScale = useZoomScale();
  return (
    <div
      // Only the entrance reads the zoom; a slot otherwise holds whole viewers and isn't restyled.
      ref={enterIndex !== undefined ? zoomScale : undefined}
      className={cx(styles.slot, enterIndex !== undefined && styles.entering)}
      style={{ left: object.x, top: object.y, width: object.width, height: object.height, zIndex, ["--enter-index" as string]: enterIndex }}
    >
      {presence === "placeholder" ? <div ref={zoomScale} className={styles.placeholder} /> : renderObject(object, { detail: presence, selected })}
    </div>
  );
});
