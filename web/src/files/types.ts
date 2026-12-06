export type EntryKind = "directory" | "file" | "symlink" | "other";

export function isEntryKind(value: unknown): value is EntryKind {
  return value === "directory" || value === "file" || value === "symlink" || value === "other";
}

export interface Entry {
  name: string;
  /** Source-relative, slash-separated path. Never a server filesystem path. */
  path: string;
  kind: EntryKind;
  /** Bytes. For directories this is filesystem metadata, not a content total. */
  size: number;
  /** UTC RFC 3339 timestamp. */
  modifiedAt: string;
}

export interface Directory {
  path: string;
  entries: Entry[];
}
