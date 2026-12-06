import { afterEach, expect, test } from "bun:test";
import { parseJob } from "../src/api/jobs";
import { deleteForever } from "../src/api/operations";
import { getJson, requestJson, RequestError } from "../src/api/http";
import { invalidateSession, requestScope, setCSRF, setVerificationHandler } from "../src/api/session";
import { getListing, refreshListing } from "../src/files/listingStore";
import { entryIn, namesIn } from "../src/operations/folderContents";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  setVerificationHandler(null);
});

function serve(status: number, body: unknown) {
  globalThis.fetch = (async () => Response.json(body, { status })) as typeof fetch;
}

const entry = { name: "a.txt", path: "a.txt", kind: "file", size: 1, modifiedAt: "now" };
const item = { from: { sourceId: "a", path: "a.txt" }, to: { sourceId: "b", path: "." }, name: "a.txt", status: "pending", bytes: 1, done: 0 };
const conflict = { id: "choice", item: 0, existing: entry, incoming: { kind: "file", size: 1, modifiedAt: "now" }, canReplace: true, remaining: 0 };
const response = { id: "op", action: "copy", state: "waiting", createdAt: "now", bytesTotal: 1, bytesDone: 0, rate: 0, current: 0, items: [item], conflict };

test("finds conflicts and taken names past the first page", async () => {
  const first = { name: "a.txt", path: "Docs/a.txt", kind: "file", size: 1, modifiedAt: "2026-12-01T00:00:00Z" };
  const last = { ...first, name: "z.txt", path: "Docs/z.txt" };
  const cursors: Array<string | null> = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const cursor = new URL(String(input), "http://localhost").searchParams.get("cursor");
    cursors.push(cursor);
    return Response.json({ path: "Docs", entries: [cursor ? last : first], nextCursor: cursor ? null : "page-2" });
  }) as typeof fetch;

  expect(await entryIn("paged-operations", "Docs", "z.txt")).toEqual(last);
  expect(cursors).toEqual([null, "page-2"]);
  expect(await namesIn("paged-operations", "Docs")).toEqual(["a.txt", "z.txt"]);
  expect(await entryIn("paged-operations", "Docs", "missing.txt")).toBeNull();
});

test("a superseded response cannot replace the newer listing", async () => {
  let releaseOld!: (response: Response) => void;
  const old = new Promise<Response>(resolve => { releaseOld = resolve; });
  let reads = 0;
  const page = (name: string) => Response.json({ path: ".", entries: [{ name, path: name, kind: "file", size: 1, modifiedAt: "now" }], nextCursor: null });
  globalThis.fetch = (() => ++reads === 1 ? old : Promise.resolve(page("current.txt"))) as typeof fetch;
  refreshListing("request-race", ".");
  refreshListing("request-race", ".");
  await new Promise(resolve => setTimeout(resolve, 0));
  releaseOld(page("stale.txt"));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(getListing("request-race", ".").entries.map(entry => entry.name)).toEqual(["current.txt"]);
});

test("keeps valid conflicts and rejects malformed states, progress, and item references", () => {
  expect(parseJob(response).conflict?.existing).toEqual(entry);
  for (const invalid of [
    { ...response, action: "delete" }, { ...response, state: "mystery" }, { ...response, rate: Infinity },
    { ...response, conflict: { ...conflict, item: 4 } }, { ...response, current: 0.5 },
    { ...response, items: [{ ...item, status: "mystery" }] },
  ]) expect(() => parseJob(invalid)).toThrow(RequestError);
});

test("an unreadable batch error cannot become a successful permanent deletion", async () => {
  serve(200, { results: [{ error: { code: "read_only" } }] });
  await expect(deleteForever("library", ["id"])).rejects.toBeInstanceOf(RequestError);
});

test("account loading distinguishes an unavailable backend from a web page at the API address", async () => {
  for (const body of ["", "<html>Bad gateway</html>", JSON.stringify({ error: "Connection refused" })]) {
    globalThis.fetch = (async () => new Response(body, { status: 502 })) as typeof fetch;
    await expect(getJson("/api/v1/auth/context")).rejects.toMatchObject({
      status: 502,
      code: "http_502",
      message: "Couldn't reach the Folderplane server. Check that it's running, then try again.",
    });
  }
  globalThis.fetch = (async () => new Response("<html>Folderplane</html>")) as typeof fetch;
  await expect(getJson("/api/v1/auth/context")).rejects.toMatchObject({
    status: 200,
    code: "invalid_response",
    message: "This address isn't serving the Folderplane API. Check the server address and try again.",
  });
  globalThis.fetch = (async () => new Response("404 page not found\n", { status: 404 })) as typeof fetch;
  await expect(getJson("/api/v1/auth/context")).rejects.toMatchObject({
    status: 404,
    code: "http_404",
    message: "The Folderplane API wasn't found at this address. Check the address and restart the server with the current version.",
  });
  serve(429, { error: { code: "auth_throttled", message: "Try again later." } });
  await expect(getJson("/api/v1/auth/context")).rejects.toMatchObject({
    status: 429,
    code: "auth_throttled",
    message: "Try again later.",
  });
});

test("cookie renewal finishes before token rotation and queued requests use the new CSRF", async () => {
  const oldCSRF = "a".repeat(43), newCSRF = "b".repeat(43);
  setCSRF(oldCSRF);
  let release!: (response: Response) => void;
  let started!: () => void;
  const blocked = new Promise<Response>(resolve => { release = resolve; });
  const ready = new Promise<void>(resolve => { started = resolve; });
  const calls: Array<{ url: string; csrf: string | null }> = [];
  globalThis.fetch = (async (input, init) => {
    calls.push({ url: String(input), csrf: new Headers(init?.headers).get("X-CSRF-Token") });
    if (calls.length === 1) { started(); return blocked; }
    if (String(input).endsWith("reauthenticate")) return Response.json({ session: { csrf: newCSRF } });
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  const renewal = requestJson("POST", "/api/v1/account/activity", { body: {} });
  await ready;
  const rotation = requestJson("POST", "/api/v1/auth/reauthenticate", { body: {} });
  const nextRenewal = requestJson("POST", "/api/v1/account/activity", { body: {} });
  await Promise.resolve();
  expect(calls).toHaveLength(1);
  release(new Response(null, { status: 204 }));
  await Promise.all([renewal, rotation, nextRenewal]);
  expect(calls.map(call => call.csrf)).toEqual([oldCSRF, oldCSRF, newCSRF]);
  expect(requestScope().csrf).toBe(newCSRF);

  const pending = requestJson("POST", "/api/v1/account/activity", { body: {} });
  invalidateSession();
  setCSRF("c".repeat(43));
  await expect(pending).rejects.toBeDefined();
  expect(calls).toHaveLength(3);
});

test("a fresh verification request can run before retrying a queued sensitive action", async () => {
  setCSRF("a".repeat(43));
  let verified = false;
  const calls: string[] = [];
  globalThis.fetch = (async input => {
    calls.push(String(input));
    if (String(input).endsWith("reauthenticate")) {
      verified = true;
      return Response.json({ session: { csrf: "b".repeat(43) } });
    }
    return verified ? new Response(null, { status: 204 }) : Response.json({
      error: { code: "reauthentication_required", message: "Verify your account." },
    }, { status: 403 });
  }) as typeof fetch;
  setVerificationHandler(async retry => {
    await requestJson("POST", "/api/v1/auth/reauthenticate", { body: {} });
    return retry();
  });
  await requestJson("POST", "/api/v1/account/password", { body: {} });
  expect(calls).toEqual(["/api/v1/account/password", "/api/v1/auth/reauthenticate", "/api/v1/account/password"]);
});
