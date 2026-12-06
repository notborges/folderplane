import { isRecord } from "../lib/guards";
import { getJson, invalidResponse, requestJson, RequestError } from "./http";

export interface BoardSummary {
  id: string;
  name: string;
  version: number;
  updatedAt: string;
}

export interface StoredBoard extends BoardSummary {
  /** Opaque to the server; the board module owns and validates its schema. */
  document: unknown;
}

export function parseSummary(value: unknown): BoardSummary {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.name !== "string"
    || typeof value.version !== "number" || typeof value.updatedAt !== "string") {
    throw invalidResponse("board");
  }
  return { id: value.id, name: value.name, version: value.version, updatedAt: value.updatedAt };
}

function parseBoard(value: unknown): StoredBoard {
  if (!isRecord(value)) throw invalidResponse("board");
  return { ...parseSummary(value), document: value.document };
}

export async function listBoards(signal?: AbortSignal): Promise<BoardSummary[]> {
  const body = await getJson("/api/v1/boards", signal);
  if (!isRecord(body) || !Array.isArray(body.boards)) throw invalidResponse("board list");
  return body.boards.map(parseSummary);
}

export async function getBoard(id: string, signal?: AbortSignal): Promise<StoredBoard> {
  return parseBoard(await getJson(`/api/v1/boards/${encodeURIComponent(id)}`, signal));
}

export async function createBoard(name: string, document: unknown): Promise<StoredBoard> {
  return parseBoard(await requestJson("POST", "/api/v1/boards", { body: { name, document } }));
}

/** Thrown when another tab or device saved the board first. */
export class BoardConflict extends Error {
  readonly current: StoredBoard;

  constructor(current: StoredBoard) {
    super("This board was changed somewhere else.");
    this.current = current;
  }
}

export async function saveBoard(id: string, name: string, document: unknown, version: number): Promise<StoredBoard> {
  try {
    return parseBoard(await requestJson("PUT", `/api/v1/boards/${encodeURIComponent(id)}`, { body: { name, document, version } }));
  } catch (error) {
    if (error instanceof RequestError && error.code === "version_conflict" && isRecord(error.body)) {
      // The server sends the winning version beside the error: {"error": {...}, "current": {...}}.
      throw new BoardConflict(parseBoard(error.body.current));
    }
    throw error;
  }
}

export async function deleteBoard(id: string): Promise<void> {
  await requestJson("DELETE", `/api/v1/boards/${encodeURIComponent(id)}`);
}
