/**
 * Scores how well `query` matches `text` as an in-order subsequence, or
 * returns null. Matches at word starts and consecutive runs score higher, so
 * "dl" ranks "Download" above "Folder list".
 */
export function matchScore(text: string, query: string): number | null {
  const haystack = text.toLocaleLowerCase();
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return 0;
  const direct = haystack.indexOf(needle);
  if (direct >= 0) return 1000 - direct * 2 - (haystack.length - needle.length) * 0.1 + (isWordStart(haystack, direct) ? 200 : 0);

  let score = 0;
  let position = 0;
  let previous = -2;
  for (const character of needle) {
    if (character === " ") continue;
    const found = haystack.indexOf(character, position);
    if (found < 0) return null;
    score += found === previous + 1 ? 12 : isWordStart(haystack, found) ? 8 : 1;
    previous = found;
    position = found + 1;
  }
  return score - haystack.length * 0.05;
}

function isWordStart(text: string, index: number): boolean {
  return index === 0 || /[\s/_.-]/.test(text[index - 1]!);
}
