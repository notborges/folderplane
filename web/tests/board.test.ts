import { expect, test } from "bun:test";
import { parseDocument } from "../src/board/document";

const folder = (id: string) => ({
  id, kind: "folder", sourceId: "library", path: ".", view: "list", sort: { key: "name", direction: "asc" }, showHidden: false,
  x: 0, y: 0, width: 640, height: 460,
});

test("drops invalid objects individually", () => {
  const parsed = parseDocument({
    schema: 1,
    camera: { x: 0, y: 0, zoom: 1 },
    objects: [
      folder("good"),
      { ...folder("escape"), path: "../etc" },
      { ...folder("bad-source"), sourceId: "Not Valid" },
      { id: "note", kind: "note", text: "hi", x: 0, y: 0, width: 200, height: 100 },
      { id: "file-root", kind: "file", sourceId: "library", path: ".", x: 0, y: 0, width: 300, height: 200 },
      folder("good"),
    ],
  });
  expect(parsed.objects.map(object => object.id)).toEqual(["good", "note"]);
});
