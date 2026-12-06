import { useEffect, useMemo, useState } from "react";
import { downloadUrl } from "../api/content";
import type { DetailLevel, FileObject } from "../board/model";
import { setObjectLive } from "../board/liveObjects";
import { ObjectFrame } from "../board/ObjectFrame";
import { useZoomScale } from "../board/zoomScale";
import { FileIcon } from "../files/FileIcon";
import { formatSize } from "../files/format";
import { describeLocation, folderName, parentPath } from "../files/paths";
import { DEFAULT_SORT, sortEntries } from "../files/sort";
import type { Entry } from "../files/types";
import type { Listing } from "../files/listingStore";
import { listingProblem, PROBLEM_LABELS } from "../files/referenceProblem";
import { useListing } from "../files/useListing";
import { copyText } from "../lib/clipboard";
import { action } from "../menus/types";
import { IconButton } from "../ui/Button";
import { Viewer } from "../viewers/Viewer";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { FilePreview } from "../thumbnails/FilePreview";
import { ReferenceMessage } from "./ReferenceMessage";
import styles from "./FileFrame.module.css";

interface FileFrameProps {
  object: FileObject;
  detail: DetailLevel;
  selected: boolean;
  onClose: (id: string) => void;
}

/**
 * A file pinned to the board. Its metadata comes from the parent folder's
 * listing, which frames showing that folder already share.
 */
export function FileFrame({ object, detail, selected, onClose }: FileFrameProps) {
  const workspace = useWorkspace();
  const folder = parentPath(object.path);
  const { listing, refresh } = useListing(object.sourceId, folder);
  const entry = listing.entries.find(item => item.path === object.path);
  const siblings = useMemo(
    () => sortEntries(listing.entries.filter(item => item.kind === "file"), DEFAULT_SORT),
    [listing.entries],
  );
  const name = folderName(object.path, "");
  const sourceName = workspace.sourceName(object.sourceId);
  const [playing, setPlaying] = useState(false);
  const [kept, setKept] = useState(false);
  // Media that started playing keeps its player when zoomed out or scrolled
  // away. Once paused it's let go only back at full detail, so pausing a
  // small player doesn't swap it for a still under the pointer.
  if (playing && !kept) setKept(true);
  else if (kept && !playing && detail === "full") setKept(false);
  useEffect(() => {
    setObjectLive(object.id, kept);
    return () => setObjectLive(object.id, false);
  }, [object.id, kept]);

  function menu() {
    return [
      action("quick-look", "Quick Look", () => entry && workspace.quickLook(object.sourceId, siblings, siblings.indexOf(entry)), {
        icon: "eye",
        disabled: entry ? false : "The file is missing",
      }),
      action("info", "Get Info", () => workspace.getInfo(object.sourceId, [object.path]), { icon: "info" }),
      action("reveal", "Show in folder", () => workspace.openFolder(object.sourceId, folder, object.id), { icon: "folder" }),
      action("download", "Download", () => {
        const link = document.createElement("a");
        link.href = downloadUrl(object.sourceId, object.path);
        link.download = name;
        link.click();
      }, { icon: "download", disabled: entry ? false : "The file is missing" }),
      action("copy-path", "Copy path", () => {
        void copyText(describeLocation(sourceName, object.path)).then(ok => workspace.notify(ok ? "Path copied" : "Couldn't copy to the clipboard"));
      }, { icon: "copy" }),
    ];
  }

  return (
    <ObjectFrame
      object={object}
      selected={selected}
      detail={detail}
      icon={<FileIcon entry={{ name, kind: "file" }} size={15} />}
      title={name}
      subtitle={entry ? formatSize(entry.size) : undefined}
      actions={<IconButton icon="close" label="Remove from board" size="small" onClick={() => onClose(object.id)} />}
      menu={menu}
      removeLabel="Remove from board"
    >
      <FileBody object={object} entry={entry} siblings={siblings} detail={kept ? "full" : detail} onPlayingChange={setPlaying} listing={listing} name={name} onRetry={refresh} onClose={() => onClose(object.id)} />
    </ObjectFrame>
  );
}

interface FileBodyProps {
  object: FileObject;
  entry: Entry | undefined;
  siblings: readonly Entry[];
  detail: DetailLevel;
  onPlayingChange: (playing: boolean) => void;
  listing: Listing;
  name: string;
  onRetry: () => void;
  onClose: () => void;
}

function FileBody({ object, entry, siblings, detail, onPlayingChange, listing, name, onRetry, onClose }: FileBodyProps) {
  const zoomScale = useZoomScale();
  const workspace = useWorkspace();
  if (!entry) {
    if (listing.status === "loading") return null;
    // The parent folder listed fine but the file isn't in it, or the listing failed for a reason about the reference.
    const problem = listing.status === "ready" ? "missing" : listingProblem(listing);
    if (!problem) return <p className={styles.error}>{listing.error}</p>;
    const sourceName = workspace.sourceName(object.sourceId);
    if (detail === "map") return <div ref={zoomScale} className={styles.overview} data-detail={detail}><span ref={zoomScale} className={styles.mapName}>{PROBLEM_LABELS[problem]}</span></div>;
    return (
      <ReferenceMessage
        problem={problem}
        kind="file"
        name={name}
        sourceId={object.sourceId}
        sourceName={sourceName}
        path={object.path}
        actions={detail === "full" ? { onLocate: () => workspace.locate(object.id), onRetry, onRemove: onClose, removeLabel: "Remove from board" } : undefined}
      />
    );
  }
  if (detail === "full") return <Viewer key={entry.path} sourceId={object.sourceId} entry={entry} siblings={siblings} onPlayingChange={onPlayingChange} />;
  // Zoomed out: a still image is enough, and keeps players and PDFs unloaded.
  return (
    <div ref={zoomScale} className={styles.overview} data-detail={detail}>
      <FilePreview sourceId={object.sourceId} entry={entry} variant={detail === "map" ? "overview" : "frame"} />
      {detail === "map" && <span ref={zoomScale} className={styles.mapName}>{name}</span>}
    </div>
  );
}
