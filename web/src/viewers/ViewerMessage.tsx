import { useContext } from "react";
import { downloadUrl } from "../api/content";
import { kindLabel } from "../files/fileTypes";
import { FileIcon } from "../files/FileIcon";
import { formatSize, formatTimestamp } from "../files/format";
import { describeParent, parentPath } from "../files/paths";
import type { Entry } from "../files/types";
import { Button, LinkButton } from "../ui/Button";
import { WorkspaceContext } from "../workspace/WorkspaceContext";
import { useInQuickLook } from "./ViewerTools";
import styles from "./ViewerMessage.module.css";

interface ViewerMessageProps {
  sourceId: string;
  entry: Entry;
  /** Why there's no preview, when that isn't obvious. */
  reason?: string;
}

/**
 * Shown for files the browser can't display: what the file is, and a
 * download. Small, it's a centred column; given room, a card with the
 * file's facts beside a large icon.
 */
export function ViewerMessage({ sourceId, entry, reason }: ViewerMessageProps) {
  const workspace = useContext(WorkspaceContext);
  // Quick Look has its own way back to the folder.
  const inQuickLook = useInQuickLook();
  const kind = kindLabel(entry);
  const where = workspace ? describeParent(workspace.sourceName(sourceId), entry.path) : null;
  const size = entry.kind !== "directory" ? formatSize(entry.size) : null;
  return (
    <div className={styles.message}>
      <div className={styles.card}>
        <span className={styles.icon}><FileIcon entry={entry} size={112} /></span>
        <div className={styles.body}>
          <div className={styles.name}>{entry.name}</div>
          <div className={styles.summary}>{[kind, size].filter(Boolean).join(" · ")}</div>
          <div className={styles.summary}>Modified {formatTimestamp(entry.modifiedAt)}</div>
          <dl className={styles.facts}>
            <dt>Kind</dt><dd>{kind}</dd>
            {size && <><dt>Size</dt><dd>{size}</dd></>}
            <dt>Modified</dt><dd>{formatTimestamp(entry.modifiedAt)}</dd>
            {where && <><dt>Where</dt><dd>{where}</dd></>}
          </dl>
          {reason && <p className={styles.reason}>{reason}</p>}
          {entry.kind === "file" && (
            <div className={styles.actions}>
              <LinkButton variant="primary" icon="download" href={downloadUrl(sourceId, entry.path)} download={entry.name}>
                Download
              </LinkButton>
              {workspace && !inQuickLook && (
                <Button className={styles.reveal} icon="folder" onClick={() => workspace.openFolder(sourceId, parentPath(entry.path))}>
                  Show in folder
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
