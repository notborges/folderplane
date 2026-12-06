import type { CSSProperties } from "react";
import styles from "./Ring.module.css";

/** Progress as a small ring, from 0 to 1. */
export function Ring({ progress, tone }: { progress: number; tone?: "waiting" | undefined }) {
  return <i className={styles.ring} data-tone={tone} style={{ "--progress": Math.min(1, Math.max(0, progress)) } as CSSProperties} aria-hidden="true" />;
}
