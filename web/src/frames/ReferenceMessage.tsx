import { describeParent } from "../files/paths";
import type { ReferenceProblem } from "../files/referenceProblem";
import { useZoomScale } from "../board/zoomScale";
import { Button } from "../ui/Button";
import { Icon, type IconName } from "../ui/Icon";
import styles from "./ReferenceMessage.module.css";

interface ReferenceMessageProps {
  problem: ReferenceProblem;
  kind: "folder" | "file";
  name: string;
  sourceId: string;
  sourceName: string;
  path: string;
  /** Without actions the message is a zoomed-out headline, sized for the screen. */
  actions?: ReferenceActions | undefined;
}

export interface ReferenceActions {
  onLocate: () => void;
  onRetry: () => void;
  onRemove: () => void;
  removeLabel: string;
}

/**
 * Why a folder or file on the board can't be shown, and what to do about it.
 * The object stays on the board until it's removed, never silently dropped.
 */
export function ReferenceMessage(props: ReferenceMessageProps) {
  const { problem, actions } = props;
  const { icon, title, detail } = describe(props);
  const zoomScale = useZoomScale();
  return (
    <div className={styles.frame}>
      <div ref={zoomScale} className={styles.message} data-compact={!actions || undefined} data-problem={problem}>
        <Icon ref={zoomScale} name={icon} size="xl" className={styles.icon} />
        <p ref={zoomScale} className={styles.title}>{title}</p>
        {actions && (
          <>
            <p className={styles.detail}>{detail}</p>
            <div className={styles.actions}>
              {problem === "offline"
                ? <Button icon="refresh" onClick={actions.onRetry}>Try again</Button>
                : <Button variant="primary" onClick={actions.onLocate}>Locate…</Button>}
              <Button variant="ghost" onClick={actions.onRemove}>{actions.removeLabel}</Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function describe({ problem, kind, name, sourceId, sourceName, path }: ReferenceMessageProps): { icon: IconName; title: string; detail: string } {
  switch (problem) {
    case "missing":
      return {
        icon: "alert",
        title: kind === "folder" ? "Folder not found" : "File not found",
        detail: `“${name}” is no longer in ${describeParent(sourceName, path)}. It may have been moved, renamed or deleted.`,
      };
    case "offline":
      return {
        icon: "drive",
        title: `${sourceName} is offline`,
        detail: "It isn't mounted or can't be reached right now. This comes back once it is.",
      };
    case "disabled":
      return {
        icon: "drive",
        title: `${sourceName} is turned off`,
        detail: "The source is disabled in the server configuration. Turn it back on there, or locate the item somewhere else.",
      };
    case "unknownSource":
      return {
        icon: "alert",
        title: "Source not found",
        detail: `No source called “${sourceId}” is configured any more. It may have been renamed or removed from the server configuration.`,
      };
  }
}
