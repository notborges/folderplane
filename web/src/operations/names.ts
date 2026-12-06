import type { Entry } from "../files/types";

// The server has the final word on names (internal/files/names.go); this
// mirrors its rules so a bad name is caught while typing.

const MAX_NAME_BYTES = 255;
const RESERVED_PREFIX = ".filecanvas-";
const encoder = new TextEncoder();

/** Why a new name is refused, in words for the interface, or null when it's fine. */
export function nameProblem(name: string): string | null {
  if (name === "") return "A name can't be empty.";
  if (name === "." || name === "..") return "“.” and “..” aren't names.";
  if (encoder.encode(name).length > MAX_NAME_BYTES) return "That name is too long.";
  if (name.trim() !== name) return "A name can't start or end with a space.";
  if (name.endsWith(".")) return "A name can't end with a full stop.";
  if (name.toLowerCase().startsWith(RESERVED_PREFIX)) return `Names starting with “${RESERVED_PREFIX}” are kept for Folderplane.`;
  if (/[/\\]/.test(name)) return "A name can't contain “/” or “\\”.";
  if (/[\u0000-\u001f\u007f]/.test(name)) return "A name can't contain control characters.";
  if (/[<>:"|?*]/.test(name)) return "A name can't contain < > : \" | ? or *.";
  const stem = name.toUpperCase().split(".")[0]!;
  if (/^(CON|PRN|AUX|NUL|COM\d|LPT\d)$/.test(stem)) return `“${stem}” is reserved by Windows.`;
  return null;
}

/** Where the name's extension starts, so renaming selects only the stem; folders have none. */
export function stemLength(name: string, isFolder: boolean): number {
  const dot = name.lastIndexOf(".");
  return isFolder || dot <= 0 ? name.length : dot;
}

/**
 * A name not in `taken` (compared ignoring case, as SMB shares do): the
 * name itself, else "name 2.ext", "name 3.ext"…
 */
export function uniqueName(name: string, taken: Iterable<string>, isFolder = false): string {
  const used = new Set(Array.from(taken, item => item.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  const stem = name.slice(0, stemLength(name, isFolder));
  const extension = name.slice(stem.length);
  const numbered = /^(.*) (\d+)$/.exec(stem);
  const root = numbered ? numbered[1]! : stem;
  for (let n = numbered ? Number(numbered[2]) + 1 : 2; ; n += 1) {
    const candidate = `${root} ${n}${extension}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

/** “Report copy.pdf” for Report.pdf, “Photos copy” for a folder. */
export function copyName(entry: Entry): string {
  const stem = stemLength(entry.name, entry.kind === "directory");
  return `${entry.name.slice(0, stem)} copy${entry.name.slice(stem)}`;
}
