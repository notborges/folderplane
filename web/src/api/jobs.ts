import { isEntryKind, type Entry, type EntryKind } from "../files/types";
import { isRecord } from "../lib/guards";
import { parseEntry } from "./entries";
import { getJson, invalidResponse, requestJson } from "./http";
import { parseItemError, type ItemError } from "./operations";

// Copy and move jobs survive page reloads, but not a server restart.

export type JobAction = "copy" | "move";
export type JobState = "queued" | "running" | "waiting" | "done" | "cancelled" | "failed";
export type JobItemStatus = "pending" | "copying" | "done" | "skipped" | "failed" | "cancelled" | "kept";
export type JobDecision = "keep_both" | "skip" | "replace" | "stop";

export interface JobLocation {
  sourceId: string;
  path: string;
}

export interface JobItem {
  from: JobLocation;
  /** The destination folder. */
  to: JobLocation;
  /** The name it lands under, or will. */
  name: string;
  kind: EntryKind | null;
  status: JobItemStatus;
  bytes: number;
  done: number;
  entry: Entry | null;
  sourceTrash: string | null;
  replacedTrash: string | null;
  error: ItemError | null;
}

export interface JobConflict {
  id: string;
  item: number;
  existing: Entry;
  incoming: { kind: EntryKind; size: number; modifiedAt: string };
  canReplace: boolean;
  remaining: number;
}

export interface Job {
  id: string;
  action: JobAction;
  state: JobState;
  createdAt: string;
  finishedAt: string | null;
  bytesTotal: number;
  bytesDone: number;
  /** Bytes per second lately; 0 when unknown. */
  rate: number;
  current: number;
  items: JobItem[];
  conflict: JobConflict | null;
  space: { sourceId: string; need: number; free: number } | null;
  error: ItemError | null;
}

export interface JobRequestItem {
  from: JobLocation;
  to: JobLocation;
  name?: string;
}

export function isFinished(job: Job): boolean {
  return job.state === "done" || job.state === "cancelled" || job.state === "failed";
}

function parseLocation(value: unknown): JobLocation {
  if (!isRecord(value) || typeof value.sourceId !== "string" || typeof value.path !== "string") throw invalidResponse("operation");
  return { sourceId: value.sourceId, path: value.path };
}

const ACTIONS: readonly string[] = ["copy", "move"];
const STATES: readonly string[] = ["queued", "running", "waiting", "done", "cancelled", "failed"];
const ITEM_STATES: readonly string[] = ["pending", "copying", "done", "skipped", "failed", "cancelled", "kept"];
const nonNegative = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

const optionalString = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

function parseItem(value: unknown): JobItem {
  if (!isRecord(value) || typeof value.name !== "string" || typeof value.status !== "string"
    || !ITEM_STATES.includes(value.status) || !nonNegative(value.bytes) || !nonNegative(value.done)
    || (value.kind !== undefined && !isEntryKind(value.kind))) throw invalidResponse("operation");
  return {
    from: parseLocation(value.from),
    to: parseLocation(value.to),
    name: value.name,
    kind: isEntryKind(value.kind) ? value.kind : null,
    status: value.status as JobItemStatus,
    bytes: value.bytes,
    done: value.done,
    entry: value.entry === undefined ? null : parseEntry(value.entry),
    sourceTrash: optionalString(value.sourceTrash),
    replacedTrash: optionalString(value.replacedTrash),
    error: parseItemError(value.error),
  };
}

function parseConflict(value: unknown, itemCount: number): JobConflict | null {
  if (value === undefined) return null;
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.item !== "number" || !isRecord(value.incoming)
    || !Number.isInteger(value.item) || value.item < 0 || value.item >= itemCount
    || typeof value.canReplace !== "boolean" || !nonNegative(value.remaining)) throw invalidResponse("operation");
  const incoming = value.incoming;
  if (!isEntryKind(incoming.kind) || !nonNegative(incoming.size) || typeof incoming.modifiedAt !== "string") throw invalidResponse("operation");
  return {
    id: value.id, item: value.item, existing: parseEntry(value.existing), canReplace: value.canReplace, remaining: value.remaining,
    incoming: { kind: incoming.kind, size: incoming.size, modifiedAt: incoming.modifiedAt },
  };
}

export function parseJob(value: unknown): Job {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.action !== "string" || typeof value.state !== "string"
    || !ACTIONS.includes(value.action) || !STATES.includes(value.state)
    || typeof value.createdAt !== "string" || !nonNegative(value.bytesTotal) || !nonNegative(value.bytesDone)
    || !nonNegative(value.rate) || typeof value.current !== "number" || !Number.isInteger(value.current) || !Array.isArray(value.items)
    || value.current < -1 || value.current >= value.items.length) throw invalidResponse("operation");
  let space: Job["space"] = null;
  if (isRecord(value.space) && typeof value.space.sourceId === "string" && nonNegative(value.space.need) && nonNegative(value.space.free)) {
    space = { sourceId: value.space.sourceId, need: value.space.need, free: value.space.free };
  }
  if (value.space !== undefined && space === null) throw invalidResponse("operation");
  return {
    id: value.id,
    action: value.action as JobAction,
    state: value.state as JobState,
    createdAt: value.createdAt,
    finishedAt: optionalString(value.finishedAt),
    bytesTotal: value.bytesTotal,
    bytesDone: value.bytesDone,
    rate: value.rate,
    current: value.current,
    items: value.items.map(parseItem),
    conflict: parseConflict(value.conflict, value.items.length),
    space,
    error: parseItemError(value.error),
  };
}

export async function submitJob(action: JobAction, items: readonly JobRequestItem[], keepBoth = false): Promise<Job> {
  return parseJob(await requestJson("POST", "/api/v1/operations", { body: { action, items, keepBoth } }));
}

export async function listJobs(signal?: AbortSignal): Promise<Job[]> {
  const body = await getJson("/api/v1/operations", signal);
  if (!isRecord(body) || !Array.isArray(body.operations)) throw invalidResponse("operation list");
  return body.operations.map(parseJob);
}

export async function cancelJob(id: string): Promise<Job> {
  return parseJob(await requestJson("POST", `/api/v1/operations/${encodeURIComponent(id)}/cancel`, { body: {} }));
}

export async function decideJob(id: string, conflict: string, decision: JobDecision, applyToAll: boolean): Promise<Job> {
  return parseJob(await requestJson("POST", `/api/v1/operations/${encodeURIComponent(id)}/decide`, { body: { conflict, decision, applyToAll } }));
}

export async function dismissJob(id: string): Promise<void> {
  await requestJson("DELETE", `/api/v1/operations/${encodeURIComponent(id)}`);
}
