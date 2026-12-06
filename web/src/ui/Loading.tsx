import { cx } from "../lib/cx";
import motion from "./motion.module.css";
import styles from "./Loading.module.css";

/**
 * A small ring over "Loading…", centred in whatever it fills. It waits a
 * beat before showing, so content that arrives quickly never flashes a
 * message first.
 */
export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className={cx(styles.loading, motion.revealLater)} role="status">
      <span className={cx(styles.ring, motion.spin)} aria-hidden="true" />
      {label}
    </div>
  );
}
