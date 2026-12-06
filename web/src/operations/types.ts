import type { Job, JobAction } from "../api/jobs";
import type { TrashItem } from "../api/operations";
import type { Entry } from "../files/types";

/** What frames may ask of the server's file operations. Every change can be undone unless it says otherwise. */
export interface FileOperations {
  /** Why items in this source can't be changed, or null when they can. */
  readOnlyReason: (sourceId: string) => string | null;
  /** Renames one item. Resolves with the server's reason when refused, so the rename field can show it. */
  rename: (sourceId: string, entry: Entry, name: string) => Promise<{ entry: Entry } | { error: string }>;
  /** Makes "New folder" (numbered if taken) in `dir`, for the caller to put straight into renaming. */
  createFolder: (sourceId: string, dir: string) => Promise<Entry | null>;
  move: (sourceId: string, entries: readonly Entry[], toDir: string) => Promise<void>;
  /**
   * Copies, or moves, items to a folder in any source. Moves within a source
   * are renames; everything else runs on the server and reports when done.
   */
  transfer: (action: JobAction, sourceId: string, entries: readonly Entry[], to: { sourceId: string; dir: string }) => Promise<void>;
  /** Copies items beside themselves as “Name copy”. */
  duplicate: (sourceId: string, entries: readonly Entry[]) => Promise<void>;
  /** Asks where to copy or move the items, then does. */
  chooseDestination: (sourceId: string, entries: readonly Entry[], action?: JobAction) => void;
  /** Opens the decision a running copy or move is waiting on. */
  resolveJob: (job: Job) => void;
  /** Undoes a finished copy or move, if it still can be. */
  undoJob: (jobId: string) => void;
  canUndoJob: (jobId: string) => boolean;
  /** Starts the items that failed in a finished operation again. */
  retryJob: (job: Job) => Promise<void>;
  trash: (sourceId: string, entries: readonly Entry[]) => Promise<void>;
  restore: (sourceId: string, items: readonly TrashItem[]) => Promise<void>;
  /** Asks first; can't be undone. */
  deleteForever: (sourceId: string, items: readonly TrashItem[], everything?: boolean) => Promise<void>;
  undo: () => void;
}
