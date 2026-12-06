import { useRef, type PointerEvent } from "react";
import { startPointerDrag } from "../lib/pointerDrag";
import { boundsOf, visibleWorldRect } from "./camera";
import type { BoardObject, Camera } from "./model";
import styles from "./Board.module.css";

interface MinimapProps {
  objects: readonly BoardObject[];
  camera: Camera;
  viewport: { width: number; height: number };
  selection: ReadonlySet<string>;
  onNavigate: (camera: Camera) => void;
}

/** Matches the zoom row below it in the navigator card. */
const WIDTH = 200;
const HEIGHT = 120;
const PADDING = 8;

/** An overview of the whole board; click or drag to move the view. */
export function Minimap({ objects, camera, viewport, selection, onNavigate }: MinimapProps) {
  const ref = useRef<SVGSVGElement>(null);
  const visible = visibleWorldRect(camera, viewport);
  const bounds = boundsOf([...objects, visible]) ?? visible;
  const scale = Math.min((WIDTH - PADDING * 2) / bounds.width, (HEIGHT - PADDING * 2) / bounds.height);
  const offsetX = PADDING + ((WIDTH - PADDING * 2) - bounds.width * scale) / 2;
  const offsetY = PADDING + ((HEIGHT - PADDING * 2) - bounds.height * scale) / 2;
  const toMap = (x: number, y: number) => ({ x: offsetX + (x - bounds.x) * scale, y: offsetY + (y - bounds.y) * scale });

  function centreOn(clientX: number, clientY: number) {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const worldX = bounds.x + (clientX - rect.left - offsetX) / scale;
    const worldY = bounds.y + (clientY - rect.top - offsetY) / scale;
    onNavigate({ ...camera, x: worldX - visible.width / 2, y: worldY - visible.height / 2 });
  }

  function handlePointerDown(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    centreOn(event.clientX, event.clientY);
    startPointerDrag(event, { cursor: "grabbing", onMove: (_dx, _dy, move) => centreOn(move.clientX, move.clientY) });
  }

  const view = toMap(visible.x, visible.y);
  return (
    <svg
      ref={ref}
      className={styles.minimap}
      width={WIDTH}
      height={HEIGHT}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label="Board overview"
      onPointerDown={handlePointerDown}
    >
      {objects.map(object => {
        const position = toMap(object.x, object.y);
        return (
          <rect
            key={object.id}
            className={styles.minimapObject}
            data-kind={object.kind}
            data-selected={selection.has(object.id) || undefined}
            x={position.x}
            y={position.y}
            width={Math.max(2, object.width * scale)}
            height={Math.max(2, object.height * scale)}
            rx={1.5}
          />
        );
      })}
      <rect
        className={styles.minimapView}
        x={view.x}
        y={view.y}
        width={visible.width * scale}
        height={visible.height * scale}
        rx={2}
      />
    </svg>
  );
}
