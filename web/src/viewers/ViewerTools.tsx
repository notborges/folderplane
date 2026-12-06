import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "../ui/Button";
import chrome from "../ui/chrome.module.css";
import styles from "./ViewerTools.module.css";

/** Quick Look's header, where a viewer's tools go instead of floating over the file. */
export const ViewerToolsSlot = createContext<HTMLElement | null>(null);

/**
 * A viewer's controls (zoom, wrap, rotate). In Quick Look they join the
 * header; on the board they float over the file's top-right corner and show
 * on hover, so a frame stays all content.
 */
export function ViewerTools({ children }: { children: ReactNode }) {
  const slot = useContext(ViewerToolsSlot);
  if (slot) {
    return createPortal(
      <>
        {children}
        <span className={chrome.divider} />
      </>,
      slot,
    );
  }
  return <div className={styles.plate}>{children}</div>;
}

export function useInQuickLook(): boolean {
  return useContext(ViewerToolsSlot) !== null;
}

interface ZoomReadoutProps {
  /** Screen pixels per file pixel (or point), or null before it's known. */
  scale: number | null;
  title: string;
  onClick: () => void;
}

/** The zoom as a percentage; clicking it fits again (or, for a picture, toggles actual size). */
export function ZoomReadout({ scale, title, onClick }: ZoomReadoutProps) {
  return (
    <Button variant="ghost" size="small" className={styles.readout} data-readout="" title={title} disabled={scale === null} onClick={onClick}>
      {scale === null ? "—" : `${Math.round(scale * 100)}%`}
    </Button>
  );
}
