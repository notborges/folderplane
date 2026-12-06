// Objects created a moment ago that should take the keyboard once they mount:
// a new note's text, a new group's name. Kept outside React so an object that
// remounts after being culled offscreen doesn't grab focus again.
const fresh = new Set<string>();

export function markFresh(id: string): void {
  fresh.add(id);
}

/** True once for an object marked fresh; later calls return false. */
export function takeFresh(id: string): boolean {
  return fresh.delete(id);
}
