import { isEntryKind, type Entry, type EntryKind } from "../files/types";
import { isRecord } from "../lib/guards";
import { parseEntry } from "./entries";
import { getJson, invalidResponse, requestJson } from "./http";

/** An item's state as last seen, so an undo refuses to act if it has changed. */
export interface Expect {
  kind: EntryKind;
  size?: number;
  modifiedAt?: string;
}

export interface TrashItem {
  id: string;
  name: string;
  /** Where it was, relative to the source. */
  path: string;
  kind: EntryKind;
  size: number;
  trashedAt: string;
}

/** One failed item in a batch: the same code and message a request error has. */
export interface ItemError {
  code: string;
  message: string;
}

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: ItemError };

export interface MoveItem {
  path: string;
  /** Destination folder; the item's own folder for a rename. */
  to: string;
  name?: string;
  expect?: Expect;
}

function base(sourceId: string): string {
  return `/api/v1/sources/${encodeURIComponent(sourceId)}`;
}

export function parseItemError(value: unknown): ItemError | null {
  if (!isRecord(value) || typeof value.code !== "string" || typeof value.message !== "string") return null;
  return { code: value.code, message: value.message };
}

function parseTrashItem(value: unknown): TrashItem {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.name !== "string" || typeof value.path !== "string"
    || !isEntryKind(value.kind) || typeof value.size !== "number" || !Number.isFinite(value.size) || value.size < 0 || typeof value.trashedAt !== "string") {
    throw invalidResponse("trash item");
  }
  return { id: value.id, name: value.name, path: value.path, kind: value.kind, size: value.size, trashedAt: value.trashedAt };
}

/** Reads a batch response: one outcome per item, in request order. */
function parseResults<T>(value: unknown, count: number, parse: (result: Record<string, unknown>) => T): Outcome<T>[] {
  if (!isRecord(value) || !Array.isArray(value.results) || value.results.length !== count) throw invalidResponse("operation result");
  return value.results.map(result => {
    if (!isRecord(result)) throw invalidResponse("operation result");
    const error = parseItemError(result.error);
    if (result.error !== undefined && !error) throw invalidResponse("operation result");
    return error ? { ok: false, error } : { ok: true, value: parse(result) };
  });
}

export async function createFolder(sourceId: string, path: string, name: string): Promise<Entry> {
  const body = await requestJson("POST", `${base(sourceId)}/folders`, { body: { path, name } });
  if (!isRecord(body)) throw invalidResponse("folder");
  return parseEntry(body.entry);
}

export async function moveItems(sourceId: string, items: readonly MoveItem[]): Promise<Outcome<Entry>[]> {
  const body = await requestJson("POST", `${base(sourceId)}/move`, { body: { items } });
  return parseResults(body, items.length, result => parseEntry(result.entry));
}

export async function trashItems(sourceId: string, paths: readonly string[]): Promise<Outcome<TrashItem>[]> {
  const body = await requestJson("POST", `${base(sourceId)}/trash`, { body: { paths } });
  return parseResults(body, paths.length, result => parseTrashItem(result.item));
}

export async function listTrash(sourceId: string, signal?: AbortSignal): Promise<TrashItem[]> {
  const body = await getJson(`${base(sourceId)}/trash`, signal);
  if (!isRecord(body) || !Array.isArray(body.items)) throw invalidResponse("trash listing");
  return body.items.map(parseTrashItem);
}

export async function restoreItems(sourceId: string, items: ReadonlyArray<{ id: string; name?: string }>): Promise<Outcome<Entry>[]> {
  const body = await requestJson("POST", `${base(sourceId)}/trash/restore`, { body: { items } });
  return parseResults(body, items.length, result => parseEntry(result.entry));
}

export async function deleteForever(sourceId: string, ids: readonly string[]): Promise<Outcome<null>[]> {
  const body = await requestJson("POST", `${base(sourceId)}/trash/delete`, { body: { ids } });
  return parseResults(body, ids.length, () => null);
}
