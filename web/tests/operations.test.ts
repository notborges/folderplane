import { expect, test } from "bun:test";
import { relocatedPath } from "../src/files/paths";

test("follows an item and what's inside it to a new place", () => {
  expect(relocatedPath("Photos", "Photos", "Archive/Photos")).toBe("Archive/Photos");
  expect(relocatedPath("Photos/2026/a.jpg", "Photos", "Pics")).toBe("Pics/2026/a.jpg");
  expect(relocatedPath("Photos-old", "Photos", "Pics")).toBeNull();
});
