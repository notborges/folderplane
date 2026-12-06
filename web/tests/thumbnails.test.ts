import { expect, test } from "bun:test";
import { PreviewCache } from "../src/thumbnails/cache";
import { createLimit } from "../src/thumbnails/limit";
import { createMetadataCache } from "../src/thumbnails/metadataCache";
import type { Entry } from "../src/files/types";

const mediaEntry: Entry = { name: "song.mp3", path: "song.mp3", kind: "file", size: 100, modifiedAt: "2026-12-01T00:00:00Z" };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => (resolve = done));
  return { promise, resolve };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test("retries a failed request", async () => {
  let reads = 0;
  const info = createMetadataCache(async () => {
    reads += 1;
    if (reads === 1) throw new Error("offline");
    return "ready";
  });
  await expect(info("music", mediaEntry)).rejects.toThrow("offline");
  expect(await info("music", mediaEntry)).toBe("ready");
  expect(reads).toBe(2);
});

test("an evicted request's failure preserves a newer read of the same file", async () => {
  let rejectOld!: (reason: Error) => void;
  const old = new Promise<string>((_, reject) => { rejectOld = reject; });
  let reads = 0;
  const info = createMetadataCache(() => ++reads === 1 ? old : Promise.resolve("ready"), 1);
  const first = info("music", mediaEntry);
  await info("archive", mediaEntry);
  const replacement = info("music", mediaEntry);
  rejectOld(new Error("old connection failed"));
  await expect(first).rejects.toThrow("old connection failed");
  expect(info("music", mediaEntry)).toBe(replacement);
  expect(reads).toBe(3);
});

test("evicts the least recently used entry and hands it back for cleanup", () => {
  const evicted: string[] = [];
  const cache = new PreviewCache<string>(2, value => evicted.push(value));
  cache.set("a", "A");
  cache.set("b", "B");
  cache.get("a");
  cache.set("c", "C");
  expect(evicted).toEqual(["B"]);
  expect(cache.get("a")).toBe("A");
  expect(cache.get("b")).toBeUndefined();
});

test("runs no more than the limit at once and starts waiting tasks in order", async () => {
  const run = createLimit(2);
  const gates = [deferred(), deferred(), deferred()];
  const started: number[] = [];
  const results = gates.map((gate, index) => run(async () => {
    started.push(index);
    await gate.promise;
    return index;
  }));

  await settle();
  expect(started).toEqual([0, 1]);
  gates[1]!.resolve();
  await settle();
  expect(started).toEqual([0, 1, 2]);
  gates[0]!.resolve();
  gates[2]!.resolve();
  expect(await Promise.all(results)).toEqual([0, 1, 2]);
});

test("a failed task frees its slot", async () => {
  const run = createLimit(1);
  const failed = run(() => Promise.reject(new Error("broken")));
  const next = run(() => Promise.resolve("ok"));
  await expect(failed).rejects.toThrow("broken");
  expect(await next).toBe("ok");
});

test("a task aborted while waiting never runs and doesn't hold up the queue", async () => {
  const run = createLimit(1);
  const gate = deferred();
  const controller = new AbortController();
  let abortedRan = false;
  const first = run(() => gate.promise);
  const aborted = run(async () => { abortedRan = true; }, controller.signal);
  const last = run(() => Promise.resolve("last"));

  controller.abort(new Error("gone"));
  gate.resolve();
  await first;
  await expect(aborted).rejects.toThrow("gone");
  expect(await last).toBe("last");
  expect(abortedRan).toBe(false);
});
