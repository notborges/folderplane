import { isRecord } from "../lib/guards";
import { getJson, invalidResponse } from "./http";

/** What the server's FFmpeg reads from a video. */
export interface VideoInfo {
  /** Seconds; 0 when the file doesn't record its length. */
  duration: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec?: string;
  hdr: boolean;
}

export async function readVideoInfo(sourceId: string, path: string, signal?: AbortSignal): Promise<VideoInfo> {
  const body = await getJson(`/api/v1/sources/${encodeURIComponent(sourceId)}/video?${new URLSearchParams({ path })}`, signal);
  if (!isRecord(body) || typeof body.videoCodec !== "string") throw invalidResponse("video details");
  const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
  const info: VideoInfo = {
    duration: number(body.duration),
    width: number(body.width),
    height: number(body.height),
    videoCodec: body.videoCodec,
    hdr: body.hdr === true,
  };
  if (typeof body.audioCodec === "string" && body.audioCodec) info.audioCodec = body.audioCodec;
  return info;
}
