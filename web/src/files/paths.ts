// Paths are source-relative and slash-separated; "." is the source root.

export const ROOT_PATH = ".";

export function isValidPath(path: string): boolean {
  if (path === ROOT_PATH) return true;
  if (path.length === 0 || path.length > 4096 || path.includes("\\") || path.includes("\0")) return false;
  return path.split("/").every(part => part.length > 0 && part !== "." && part !== "..");
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function parentPath(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? ROOT_PATH : path.slice(0, slash);
}

/** The last path segment, or the source name at the root. */
export function folderName(path: string, sourceName: string): string {
  return path === ROOT_PATH ? sourceName : baseName(path);
}

/** Each ancestor below the root, in order, ending with `path` itself. */
export function pathSegments(path: string): Array<{ name: string; path: string }> {
  if (path === ROOT_PATH) return [];
  const parts = path.split("/");
  return parts.map((name, index) => ({ name, path: parts.slice(0, index + 1).join("/") }));
}

export function describeLocation(sourceName: string, path: string): string {
  return [sourceName, ...pathSegments(path).map(segment => segment.name)].join(" / ");
}

/** Where an item lives, without repeating its own name: "Source / Parent". */
export function describeParent(sourceName: string, path: string): string {
  return path === ROOT_PATH ? sourceName : describeLocation(sourceName, parentPath(path));
}

export function joinPath(dir: string, name: string): string {
  return dir === ROOT_PATH ? name : `${dir}/${name}`;
}

/** The path `path` has after its ancestor (or itself) `from` became `to`, or null if unrelated. */
export function relocatedPath(path: string, from: string, to: string): string | null {
  if (path === from) return to;
  if (path.startsWith(`${from}/`)) return to + path.slice(from.length);
  return null;
}

/** Typed text to a source path: slashes trimmed, "." dropped, ".." going up. Null if it climbs above the root. */
export function resolveTypedPath(text: string): string | null {
  const parts: string[] = [];
  for (const part of text.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.length === 0 ? ROOT_PATH : parts.join("/");
}
