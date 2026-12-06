import type { Entry } from "../files/types";

export interface EntryViewProps {
  entries: readonly Entry[];
  start: number;
  end: number;
  offsetTop: number;
  totalHeight: number;
  selected: ReadonlySet<string>;
  focus: string | null;
  /** Prefix for option ids, referenced by aria-activedescendant. */
  idPrefix: string;
  sourceId: string;
  now: number;
  /** The entry being renamed in place, if any. */
  rename: RenameState | null;
  /** Paths on their way to another folder. */
  moving: ReadonlySet<string>;
}

export interface RenameState {
  path: string;
  submit: (entry: Entry, name: string) => Promise<string | null>;
  cancel: () => void;
}
