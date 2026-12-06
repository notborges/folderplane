import { useEffect, useRef } from "react";
import type { Source } from "../api/sources";
import type { FileObject, FolderObject } from "../board/model";
import { describeParent, folderName, parentPath, ROOT_PATH } from "../files/paths";
import type { Entry } from "../files/types";
import { useRestoreFocus } from "../lib/useRestoreFocus";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Kbd } from "../ui/Kbd";
import { SourceBrowser } from "../files/SourceBrowser";
import { useSourceBrowser } from "../files/useSourceBrowser";
import { listingProblem } from "../files/referenceProblem";
import styles from "../files/SourceDialog.module.css";

interface LocateDialogProps {
  object: FolderObject | FileObject;
  sources: readonly Source[];
  sourceName: (id: string) => string;
  onChoose: (sourceId: string, path: string) => void;
  onClose: () => void;
}

/**
 * Asks where a missing folder or file is now, like a file dialog: sources on
 * the left, the folder on the right. It opens as close to the old location as
 * still exists, with an item of the same name already selected if it's there.
 */
export function LocateDialog({ object, sources, sourceName, onChoose, onClose }: LocateDialogProps) {
  useRestoreFocus();
  const wantsFolder = object.kind === "folder";
  const name = folderName(object.path, sourceName(object.sourceId));
  const online = sources.filter(source => source.status === "ok");
  const startsAtOldSource = online.some(source => source.id === object.sourceId);
  const browser = useSourceBrowser({
    sourceId: startsAtOldSource ? object.sourceId : online[0]?.id ?? object.sourceId,
    path: startsAtOldSource ? parentPath(object.path) : ROOT_PATH,
  });
  const { sourceId, path, listing, entries, selectedEntry, select, navigate } = browser;
  const choosable = (entry: Entry) => (wantsFolder ? entry.kind === "directory" : entry.kind === "file");

  // Walk up past folders that no longer exist, to the nearest one that does.
  useEffect(() => {
    if (listingProblem(listing) === "missing" && path !== ROOT_PATH) {
      navigate(sourceId, parentPath(path));
    }
  }, [listing, path, sourceId, navigate]);

  // Where it used to be, an item with the same name is the likely answer.
  const preselected = useRef(false);
  useEffect(() => {
    if (preselected.current || listing.status !== "ready") return;
    const match = entries.find(entry => entry.name === name && choosable(entry));
    if (match) select(match.path);
    if (match || listing.complete) preselected.current = true;
  });

  // A folder can be chosen by selecting it or by being inside it.
  const target = selectedEntry && choosable(selectedEntry) ? selectedEntry.path : wantsFolder && listing.status === "ready" ? path : null;
  const unchanged = target === object.path && sourceId === object.sourceId;

  function choose(path = target) {
    if (path && !(path === object.path && sourceId === object.sourceId)) onChoose(sourceId, path);
  }

  return (
    <Dialog label={`Locate ${name}`} onClose={onClose} className={styles.dialog}>
      <header className={styles.header}>
        <div>
          <h2 className={styles.title}>Locate “{name}”</h2>
          <p className={styles.subtitle}>
            It was in {describeParent(sourceName(object.sourceId), object.path)}. Choose the {wantsFolder ? "folder" : "file"} where it is now.
          </p>
        </div>
        <Kbd>esc</Kbd>
      </header>

      <SourceBrowser browser={browser} sources={sources} sourceName={sourceName} emptyMessage="This folder is empty."
        onChoose={choose} disabledEntry={entry => !choosable(entry) && entry.kind !== "directory"} />

      <footer className={styles.footer}>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!target || unchanged} onClick={() => choose()}>Choose</Button>
      </footer>
    </Dialog>
  );
}
