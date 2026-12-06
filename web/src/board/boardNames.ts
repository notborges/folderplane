import type { BoardSummary } from "../api/boards";

/** The server's limit; checked here first so a rename can say what's wrong. */
export const BOARD_NAME_MAX = 80;

const sameName = (a: string, b: string) => a.trim().localeCompare(b.trim(), undefined, { sensitivity: "accent" }) === 0;

/** Why `name` can't be used for a board, or null if it can. `exceptId` is the board being renamed. */
export function boardNameProblem(name: string, boards: readonly BoardSummary[], exceptId?: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Give the board a name.";
  if ([...trimmed].length > BOARD_NAME_MAX) return `Board names can be up to ${BOARD_NAME_MAX} characters.`;
  if (/\p{Cc}/u.test(trimmed)) return "Board names can't contain control characters.";
  const taken = boards.find(board => board.id !== exceptId && sameName(board.name, trimmed));
  return taken ? `There's already a board called “${taken.name}”.` : null;
}

/** `base`, or `base 2`, `base 3`… whichever no board uses yet. */
export function uniqueBoardName(base: string, boards: readonly BoardSummary[]): string {
  const free = (name: string) => !boards.some(board => sameName(board.name, name));
  for (let index = 1; ; index += 1) {
    const suffix = index === 1 ? "" : ` ${index}`;
    const name = [...base].slice(0, BOARD_NAME_MAX - suffix.length).join("").trimEnd() + suffix;
    if (free(name)) return name;
  }
}
