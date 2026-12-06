import { IconButton } from "../ui/Button";
import chrome from "../ui/chrome.module.css";
import styles from "./Board.module.css";

interface ZoomControlsProps {
  zoom: number;
  minimapVisible: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
  onFit: () => void;
  onToggleMinimap: () => void;
}

export function ZoomControls({ zoom, minimapVisible, onZoomIn, onZoomOut, onReset, onFit, onToggleMinimap }: ZoomControlsProps) {
  return (
    <div className={styles.zoomControls} role="group" aria-label="Zoom">
      <IconButton icon="minus" label="Zoom out" shortcut="−" onClick={onZoomOut} />
      <button type="button" className={styles.zoomValue} onClick={onReset} title="Reset to 100% (⇧0)">
        {Math.round(zoom * 100)}%
      </button>
      <IconButton icon="plus" label="Zoom in" shortcut="+" onClick={onZoomIn} />
      <span className={chrome.divider} />
      <IconButton icon="fit" label="Zoom to fit everything" shortcut="⇧1" onClick={onFit} />
      <IconButton
        icon="map"
        label={minimapVisible ? "Hide overview" : "Show overview"}
        aria-pressed={minimapVisible}
        onClick={onToggleMinimap}
      />
    </div>
  );
}
