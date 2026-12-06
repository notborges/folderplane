import { isRecord } from "../lib/guards";
import { getJson, invalidResponse } from "./http";

/** A picture's size and camera details. Fields the file doesn't record are absent. */
export interface ImageDetails {
  width: number;
  height: number;
  format: string;
  make?: string;
  model?: string;
  lensModel?: string;
  /** Capture time as the camera recorded it, with an offset only if it saved one. */
  takenAt?: string;
  /** Seconds. */
  exposureTime?: number;
  fNumber?: number;
  iso?: number;
  /** Millimetres. */
  focalLength?: number;
  focalLength35mm?: number;
}

const TEXT_FIELDS = ["make", "model", "lensModel", "takenAt"] as const;
const NUMBER_FIELDS = ["exposureTime", "fNumber", "iso", "focalLength", "focalLength35mm"] as const;

export async function readImageDetails(sourceId: string, path: string, signal: AbortSignal): Promise<ImageDetails> {
  const body = await getJson(`/api/v1/sources/${encodeURIComponent(sourceId)}/image?${new URLSearchParams({ path })}`, signal);
  if (!isRecord(body) || typeof body.width !== "number" || typeof body.height !== "number") throw invalidResponse("image details");
  const details: ImageDetails = { width: body.width, height: body.height, format: typeof body.format === "string" ? body.format : "" };
  for (const field of TEXT_FIELDS) {
    const value = body[field];
    if (typeof value === "string" && value.trim()) details[field] = value.trim();
  }
  for (const field of NUMBER_FIELDS) {
    const value = body[field];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) details[field] = value;
  }
  return details;
}
