import type { ReactNode } from "react";
import { cx } from "../lib/cx";
import styles from "./Kbd.module.css";

/**
 * A key, drawn as a small chip. Its corners follow `--kbd-radius`, so a
 * capsule can round its chips to match.
 */
export function Kbd({ children, className }: { children: ReactNode; className?: string | undefined }) {
  return <kbd className={cx(styles.kbd, className)}>{children}</kbd>;
}
