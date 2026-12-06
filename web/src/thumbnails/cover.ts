/**
 * A stand-in album cover for audio without artwork: two hues picked from the
 * file name, so the same track always gets the same cover and neighbours differ.
 */
export function generatedCover(name: string): string {
  let hash = 2166136261;
  for (let index = 0; index < name.length; index += 1) {
    hash ^= name.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const first = Math.abs(hash) % 360;
  const second = (first + 50 + (Math.abs(hash >> 9) % 80)) % 360;
  return [
    `radial-gradient(120% 90% at 20% 10%, oklch(0.72 0.17 ${first}) 0%, transparent 58%)`,
    `radial-gradient(90% 90% at 90% 85%, oklch(0.6 0.2 ${second}) 0%, transparent 62%)`,
    `linear-gradient(135deg, oklch(0.28 0.08 ${first}), oklch(0.2 0.06 ${second}))`,
  ].join(", ");
}
