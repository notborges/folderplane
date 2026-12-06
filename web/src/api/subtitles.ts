import { isRecord } from "../lib/guards";
import { getJson, invalidResponse } from "./http";

/** A subtitle file the server found for a video. */
export interface SubtitleFile {
  path: string;
  name: string;
  /** What the name adds to the video's ("en", "pt-BR.forced"), or the whole name for a file named otherwise. */
  tags: string;
  format: "srt" | "vtt";
}

export async function listSubtitles(sourceId: string, path: string, signal?: AbortSignal): Promise<SubtitleFile[]> {
  const body = await getJson(`/api/v1/sources/${encodeURIComponent(sourceId)}/subtitles?${new URLSearchParams({ path })}`, signal);
  if (!isRecord(body) || !Array.isArray(body.subtitles)) throw invalidResponse("subtitles");
  return body.subtitles.flatMap((item: unknown): SubtitleFile[] => {
    if (!isRecord(item) || typeof item.path !== "string" || typeof item.name !== "string" || typeof item.tags !== "string") return [];
    if (item.format !== "srt" && item.format !== "vtt") return [];
    return [{ path: item.path, name: item.name, tags: item.tags, format: item.format }];
  });
}
