import { useState } from "react";
import { formatSize, formatExact } from "../files/format";
import type { Entry } from "../files/types";
import { useRestoreFocus } from "../lib/useRestoreFocus";
import { FilePreview } from "../thumbnails/FilePreview";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import styles from "./OperationDialogs.module.css";

export type ConflictChoice = "keepBoth" | "skip" | "replace" | "cancel";

interface ConflictDialogProps {
  sourceId: string;
  /** Where the existing item is, when it's another source (a copy between sources). */
  existingSourceId?: string;
  moving: Entry;
  /** What the incoming item is doing: "Moving" or "Copying". */
  movingLabel?: string;
  /** What's already there, when it could be looked up. */
  existing: Entry | null;
  folder: string;
  /** Conflicts still to come after this one. */
  remaining: number;
  /** False when replacing isn't possible, such as replacing an item with itself. */
  canReplace?: boolean;
  /** The operation this belongs to, shown above the title. */
  context?: string | undefined;
  onChoose: (choice: ConflictChoice, all: boolean) => void;
  /** Closing without choosing; by default closing stops. */
  onDismiss?: () => void;
}

/** A name is taken where items are going. Nothing is overwritten without asking; replacing trashes the old one first. */
export function ConflictDialog({
  sourceId, existingSourceId = sourceId, moving, movingLabel = "Moving", existing, folder, remaining, canReplace = true, context, onChoose, onDismiss,
}: ConflictDialogProps) {
  useRestoreFocus();
  const [all, setAll] = useState(false);
  const choose = (choice: ConflictChoice) => onChoose(choice, all);
  return (
    <Dialog label={`${moving.name} already exists`} onClose={onDismiss ?? (() => choose("cancel"))} className={styles.small}>
      <div className={styles.content}>
        {context && <p className={styles.context}>{context}</p>}
        <h2 className={styles.title}>“{moving.name}” already exists in {folder}</h2>
        <p className={styles.text}>Replacing moves the one already there to the Trash, so it can be put back.</p>
        <div className={styles.versions}>
          <Version sourceId={sourceId} entry={moving} label={movingLabel} />
          {existing && <Version sourceId={existingSourceId} entry={existing} label={`Already in ${folder}`} />}
        </div>
        {remaining > 0 && (
          <label className={styles.check}>
            <input type="checkbox" checked={all} onChange={event => setAll(event.target.checked)} />
            Do the same for the other {remaining === 1 ? "conflict" : `${remaining} conflicts`}
          </label>
        )}
      </div>
      <footer className={styles.footer}>
        <Button variant="ghost" className={styles.leading} onClick={() => choose("cancel")}>Stop</Button>
        <Button onClick={() => choose("skip")}>Skip</Button>
        {canReplace && <Button onClick={() => choose("replace")}>Replace</Button>}
        <Button variant="primary" autoFocus onClick={() => choose("keepBoth")}>Keep both</Button>
      </footer>
    </Dialog>
  );
}

function Version({ sourceId, entry, label }: { sourceId: string; entry: Entry; label: string }) {
  return (
    <div className={styles.version}>
      <span className={styles.thumb}><FilePreview sourceId={sourceId} entry={entry} variant="tile" /></span>
      <span className={styles.versionText}>
        <b>{label}</b>
        <span>{entry.kind === "directory" ? "Folder" : formatSize(entry.size)} · Modified {formatExact(entry.modifiedAt)}</span>
      </span>
    </div>
  );
}

interface ConfirmDialogProps {
  title: string;
  message: string;
  action: string;
  onAnswer: (ok: boolean) => void;
}

/** Asks before something that can't be undone. Cancel has the keyboard. */
export function ConfirmDialog({ title, message, action, onAnswer }: ConfirmDialogProps) {
  useRestoreFocus();
  return (
    <Dialog label={title} onClose={() => onAnswer(false)} className={styles.small}>
      <div className={styles.content}>
        <h2 className={styles.title}>{title}</h2>
        <p className={styles.text}>{message}</p>
      </div>
      <footer className={styles.footer}>
        <Button autoFocus onClick={() => onAnswer(false)}>Cancel</Button>
        <Button variant="danger" onClick={() => onAnswer(true)}>{action}</Button>
      </footer>
    </Dialog>
  );
}
