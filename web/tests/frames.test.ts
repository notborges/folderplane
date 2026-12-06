import { expect, test } from "bun:test";
import { selectByClick, selectByStep } from "../src/frames/selection";
import type { Entry } from "../src/files/types";

const entry = (name: string): Entry => ({ name, path: name, kind: "file", size: 1, modifiedAt: "2026-01-01T00:00:00Z" });
const entries = ["alpha", "beta", "bravo", "charlie", "delta"].map(entry);
const none = { selected: new Set<string>(), anchor: null, focus: null };

test("shift-click selects the range from the anchor", () => {
  const first = selectByClick(none, entries, "beta", "replace");
  const range = selectByClick(first, entries, "delta", "range");
  expect([...range.selected]).toEqual(["beta", "bravo", "charlie", "delta"]);
  expect(range.anchor).toBe("beta");
});

test("stepping clamps at the ends and extends from the anchor", () => {
  const start = selectByStep(none, entries, 1, false);
  expect(start.focus).toBe("alpha");
  expect(selectByStep(start, entries, -10, false).focus).toBe("alpha");
  const extended = selectByStep(selectByStep(start, entries, 1, true), entries, 1, true);
  expect([...extended.selected]).toEqual(["alpha", "beta", "bravo"]);
});
