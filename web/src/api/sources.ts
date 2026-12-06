import { isRecord } from "../lib/guards";
import { getJson, invalidResponse } from "./http";

/** A mounted folder the server exposes, such as a NAS share. */
export interface Source {
  id: string;
  name: string;
  readOnly: boolean;
  /** Disabled sources are turned off in the server config; they're listed so boards can say so. */
  status: "ok" | "unavailable" | "disabled";
  freeBytes: number | null;
  totalBytes: number | null;
}

function optionalBytes(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function parseSources(value: unknown): Source[] {
  if (!isRecord(value) || !Array.isArray(value.sources)) throw invalidResponse("source list");
  return value.sources.map(item => {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.name !== "string") {
      throw invalidResponse("source list");
    }
    return {
      id: item.id,
      name: item.name,
      readOnly: item.readOnly !== false,
      status: item.status === "unavailable" || item.status === "disabled" ? item.status : "ok",
      freeBytes: optionalBytes(item.freeBytes),
      totalBytes: optionalBytes(item.totalBytes),
    };
  });
}

export async function listSources(signal?: AbortSignal): Promise<Source[]> {
  return parseSources(await getJson("/api/v1/sources", signal));
}
