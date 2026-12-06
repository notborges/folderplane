import type { Entry } from "../files/types";

// Files copied with ⌘C, waiting for ⌘V. Kept apart from the browser's own
// clipboard: these are references to files on the server, not content.

export interface CopiedFiles {
  sourceId: string;
  entries: readonly Entry[];
}

let copied: CopiedFiles | null = null;

export function setCopiedFiles(next: CopiedFiles | null): void {
  copied = next;
}

export function getCopiedFiles(): CopiedFiles | null {
  return copied;
}
