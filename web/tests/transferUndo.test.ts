import { afterEach, expect, test } from "bun:test";
import type { Job, JobItem } from "../src/api/jobs";
import type { Entry } from "../src/files/types";
import { canUndoTransfer, undoTransfer } from "../src/operations/undoTransfer";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const destination: Entry = { name: "photo.jpg", path: "Photos/photo.jpg", kind: "file", size: 12, modifiedAt: "2026-12-01T00:00:00Z" };
const original = { ...destination, path: "Inbox/photo.jpg" };

function job(item: Partial<JobItem> = {}): Job {
  return {
    id: "move", action: "move", state: "done", createdAt: "", finishedAt: "", bytesTotal: 12, bytesDone: 12, rate: 0, current: -1,
    conflict: null, space: null, error: null,
    items: [{ from: { sourceId: "inbox", path: original.path }, to: { sourceId: "library", path: "Photos" },
      name: destination.name, kind: "file", status: "done", bytes: 12, done: 12, entry: destination,
      sourceTrash: "original", replacedTrash: null, error: null, ...item }],
  };
}

function host() {
  const warnings: string[] = [];
  const relocated: unknown[][] = [];
  return { warnings, relocated, refresh: () => {}, warn: (message: string) => warnings.push(message), onRelocated: (...args: unknown[]) => relocated.push(args) };
}

function respond(handler: (path: string, body: Record<string, unknown> | null) => unknown) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), "http://localhost").pathname;
    return Response.json(handler(path, init?.body ? JSON.parse(String(init.body)) : null));
  }) as typeof fetch;
}

test("a failed original restore leaves the destination available and board references unchanged", async () => {
  const requests: string[] = [];
  respond(path => {
    requests.push(path);
    if (path.endsWith("/entries")) return { path: "Photos", entries: [destination], nextCursor: null };
    if (path === "/api/v1/sources/inbox/trash/restore") return { results: [{ error: { code: "conflict", message: "The original name is taken." } }] };
    throw new Error(`Unexpected mutation: ${path}`);
  });
  const effects = host();
  await undoTransfer(job(), effects);
  expect(requests).toEqual(["/api/v1/sources/library/entries", "/api/v1/sources/inbox/trash/restore"]);
  expect(effects.relocated).toEqual([]);
  expect(effects.warnings).toHaveLength(1);
});

test("undo restores the original before trashing its copy, then restores a replaced item", async () => {
  const mutations: string[] = [];
  respond(path => {
    if (path.endsWith("/entries")) return { path: "Photos", entries: [destination], nextCursor: null };
    mutations.push(path);
    if (path === "/api/v1/sources/inbox/trash/restore") return { results: [{ entry: original }] };
    if (path === "/api/v1/sources/library/trash") return { results: [{ item: { id: "copy", ...destination, trashedAt: "now" } }] };
    if (path === "/api/v1/sources/library/trash/restore") return { results: [{ entry: destination }] };
    throw new Error(path);
  });
  const effects = host();
  await undoTransfer(job({ replacedTrash: "previous" }), effects);
  expect(mutations).toEqual(["/api/v1/sources/inbox/trash/restore", "/api/v1/sources/library/trash", "/api/v1/sources/library/trash/restore"]);
  expect(effects.relocated).toEqual([["library", destination.path, original.path, "inbox"]]);
  expect(effects.warnings).toEqual([]);
});

test("same-source undo sends the saved version and stops recovery if the server refuses it", async () => {
  const mutations: string[] = [];
  let requestBody: unknown;
  respond((path, body) => {
    mutations.push(path);
    requestBody = body;
    return { results: [{ error: { code: "changed", message: "The file changed." } }] };
  });
  const effects = host();
  await undoTransfer(job({ from: { sourceId: "library", path: original.path }, sourceTrash: null, replacedTrash: "previous" }), effects);
  expect(mutations).toEqual(["/api/v1/sources/library/move"]);
  expect(requestBody).toEqual({ items: [{ path: destination.path, to: "Inbox", name: "photo.jpg", expect: { kind: "file", size: 12, modifiedAt: destination.modifiedAt } }] });
  expect(effects.relocated).toEqual([]);
  expect(effects.warnings).toHaveLength(1);
});

test("changed destination copies are kept, while a failed publish still allows replacement recovery", async () => {
  const effects = host();
  respond(path => {
    if (path.endsWith("/entries")) return { path: "Photos", entries: [{ ...destination, size: 99 }], nextCursor: null };
    throw new Error(`Unexpected mutation: ${path}`);
  });
  await undoTransfer(job(), effects);
  expect(effects.relocated).toEqual([]);
  expect(effects.warnings[0]).toContain("was kept");

  const recovery = job({ entry: null, status: "failed", sourceTrash: null, replacedTrash: "previous" });
  expect(canUndoTransfer(recovery)).toBe(true);
  let restored = false;
  respond(path => {
    expect(path).toBe("/api/v1/sources/library/trash/restore");
    restored = true;
    return { results: [{ entry: destination }] };
  });
  const recovered = host();
  await undoTransfer(recovery, recovered);
  expect(restored).toBe(true);
  expect(recovered.warnings).toEqual([]);
});
