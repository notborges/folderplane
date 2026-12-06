import { useState } from "react";
import type { JobAction } from "../api/jobs";
import type { Source } from "../api/sources";
import styles from "../files/SourceDialog.module.css";
import { parentPath, ROOT_PATH } from "../files/paths";
import type { Entry } from "../files/types";
import { useRestoreFocus } from "../lib/useRestoreFocus";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Kbd } from "../ui/Kbd";
import { SegmentedControl } from "../ui/SegmentedControl";
import { SourceBrowser } from "../files/SourceBrowser";
import { useSourceBrowser } from "../files/useSourceBrowser";
import local from "./OperationDialogs.module.css";

interface MoveDialogProps {
  sourceId: string;
  entries: readonly Entry[];
  initialAction: JobAction;
  sources: readonly Source[];
  sourceName: (id: string) => string;
  readOnlyReason: (sourceId: string) => string | null;
  onCreateFolder: (sourceId: string, dir: string) => Promise<Entry | null>;
  onChoose: (action: JobAction, to: { sourceId: string; dir: string }) => void;
  onClose: () => void;
}

const ACTIONS = [
  { value: "copy", label: "Copy", icon: "copy" },
  { value: "move", label: "Move", icon: "moveTo" },
] as const;

/**
 * Picks where to copy or move items, shaped like the Locate dialog: sources
 * on the left, folders on the right. It opens where the items are. Folders
 * being moved or copied, and anything inside them, can't be chosen, and
 * read-only sources say why.
 */
export function MoveDialog({ sourceId: fromSource, entries, initialAction, sources, sourceName, readOnlyReason, onCreateFolder, onChoose, onClose }: MoveDialogProps) {
  useRestoreFocus();
  const from = parentPath(entries[0]!.path);
  // Moving out of a read-only source isn't possible; copying is.
  const canMove = readOnlyReason(fromSource) === null;
  const [action, setAction] = useState<JobAction>(canMove ? initialAction : "copy");
  const browser = useSourceBrowser({ sourceId: fromSource, path: from }, true);
  const { sourceId, path, listing, selected, select, navigate } = browser;
  const movedFolders = sourceId === fromSource ? entries.filter(entry => entry.kind === "directory").map(entry => entry.path) : [];
  const insideMoved = (dir: string) => movedFolders.some(folder => dir === folder || dir.startsWith(`${folder}/`));

  const target = selected ?? (listing.status === "ready" ? path : null);
  const blocked = readOnlyReason(sourceId);
  const refusal = blocked ?? (target === null ? null
    : insideMoved(target) ? `A folder can't ${action} into itself.`
      : action === "move" && target === from && sourceId === fromSource ? "The items are already here."
        : null);
  const count = entries.length === 1 ? `“${entries[0]!.name}”` : `${entries.length} items`;
  const verb = action === "copy" ? "Copy" : "Move";
  const subtitle = action === "copy" ? "Choose where the copies go."
    : sourceId === fromSource ? `Choose a folder in ${sourceName(sourceId)}.`
      : `They're copied to ${sourceName(sourceId)}, then the originals go to the Trash in ${sourceName(fromSource)}.`;

  function choose() {
    if (target !== null && !refusal) onChoose(action, { sourceId, dir: target });
  }

  async function newFolder() {
    const created = await onCreateFolder(sourceId, path);
    if (created) select(created.path);
  }

  return (
    <Dialog label={`${verb} ${count}`} onClose={onClose} className={styles.dialog}>
      <header className={styles.header}>
        <div>
          <h2 className={styles.title}>{verb} {count}</h2>
          <p className={styles.subtitle}>{subtitle}</p>
        </div>
        <div className={local.headerTools}>
          {canMove && <SegmentedControl label="Copy or move" value={action} options={ACTIONS} onChange={setAction} text />}
          <Kbd>esc</Kbd>
        </div>
      </header>

      <SourceBrowser browser={browser} sources={sources} sourceName={sourceName} showReadOnly
        emptyMessage={<>No folders here. {verb} into this one, or make a new one.</>}
        disabledEntry={entry => insideMoved(entry.path)} onChoose={choose}
        onSourceChange={next => navigate(next, next === fromSource ? from : ROOT_PATH)} />

      <footer className={styles.footer}>
        <Button variant="ghost" icon="newFolder" className={local.leading} disabled={blocked !== null} onClick={() => void newFolder()}>New folder</Button>
        {refusal && <span className={local.refusal}>{refusal}</span>}
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={target === null || refusal !== null} onClick={choose}>{verb} here</Button>
      </footer>
    </Dialog>
  );
}
