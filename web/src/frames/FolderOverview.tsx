import type { DetailLevel } from "../board/model";
import { useZoomScale } from "../board/zoomScale";
import { formatCount } from "../files/format";
import { listingProblem, PROBLEM_LABELS } from "../files/referenceProblem";
import { FolderGlyph } from "../files/FileIcon";
import { FilePreview } from "../thumbnails/FilePreview";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { ReferenceMessage } from "./ReferenceMessage";
import type { FolderController } from "./useFolderController";
import styles from "./FolderOverview.module.css";

const OVERVIEW_LIMIT = 60;

interface FolderOverviewProps {
  controller: FolderController;
  detail: Exclude<DetailLevel, "full">;
  title: string;
}

/**
 * A folder frame zoomed out. Names would be unreadable, so it shows the shape
 * of the folder instead: thumbnails and type icons at overview, and just the
 * folder name and size at map level.
 */
export function FolderOverview({ controller, detail, title }: FolderOverviewProps) {
  const { listing, entries, object } = controller;
  const workspace = useWorkspace();
  const zoomScale = useZoomScale();
  const problem = listingProblem(listing);
  const count = listing.status === "ready" ? formatCount(entries.length, "item", "items")
    : problem ? PROBLEM_LABELS[problem] : listing.status === "error" ? "Unavailable" : "";

  if (detail === "map") {
    return (
      <div ref={zoomScale} className={styles.map}>
        <span ref={zoomScale} className={styles.mapIcon}><FolderGlyph size={64} /></span>
        <span ref={zoomScale} className={styles.mapTitle}>{title}</span>
        <span ref={zoomScale} className={styles.mapCount}>{count}</span>
      </div>
    );
  }

  if (problem) {
    return (
      <ReferenceMessage
        problem={problem}
        kind="folder"
        name={title}
        sourceId={object.sourceId}
        sourceName={workspace.sourceName(object.sourceId)}
        path={object.path}
      />
    );
  }

  const shown = entries.slice(0, OVERVIEW_LIMIT);
  return (
    <div className={styles.overview}>
      <div className={styles.tiles}>
        {shown.map(entry => (
          <span key={entry.path} className={styles.tile}>
            <FilePreview sourceId={object.sourceId} entry={entry} variant="overview" />
          </span>
        ))}
        {entries.length > shown.length && <span className={styles.more}>+{entries.length - shown.length}</span>}
      </div>
      <span ref={zoomScale} className={styles.count}>{count}</span>
    </div>
  );
}
