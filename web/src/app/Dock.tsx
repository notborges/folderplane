import { useState } from "react";
import { Transfers } from "../operations/Transfers";
import { Button } from "../ui/Button";
import chrome from "../ui/chrome.module.css";
import styles from "./Dock.module.css";

interface DockProps {
  onNewNote: () => void;
  onOpenFolder: () => void;
  onFitAll: () => void;
  canFit: boolean;
}

/** The few board-level actions worth one click. Everything else is in ⌘K and menus. */
export function Dock({ onNewNote, onOpenFolder, onFitAll, canFit }: DockProps) {
  // The tray sits beside the bar, not in it: glass inside glass can't blur what's behind both.
  const [root, setRoot] = useState<HTMLElement | null>(null);
  return (
    <div ref={setRoot} className={styles.root}>
      <div className={styles.dock} role="toolbar" aria-label="Board tools">
        <Button variant="primary" icon="folder" className={styles.button} onClick={onOpenFolder}>Open folder</Button>
        <Button variant="ghost" icon="note" className={styles.button} onClick={onNewNote}>Note</Button>
        <span className={chrome.divider} />
        <Button variant="ghost" icon="fit" className={styles.button} shortcut="⇧1" disabled={!canFit} onClick={onFitAll}>Fit all</Button>
        <Transfers trayHost={root} />
      </div>
    </div>
  );
}
