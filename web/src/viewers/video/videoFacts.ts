import type { VideoInfo } from "../../api/video";

const CODECS: Record<string, string> = {
  h264: "H.264", hevc: "HEVC", h265: "HEVC", av1: "AV1", vp9: "VP9", vp8: "VP8", mpeg4: "MPEG-4", mpeg2video: "MPEG-2",
  prores: "ProRes", aac: "AAC", ac3: "AC-3", eac3: "E-AC-3", dts: "DTS", truehd: "TrueHD", mp3: "MP3", opus: "Opus",
  vorbis: "Vorbis", flac: "FLAC", alac: "ALAC",
};

function codecName(codec: string): string {
  return CODECS[codec.toLowerCase()] ?? (codec.startsWith("pcm_") ? "PCM" : codec.toUpperCase());
}

/** "1920 × 1080 · HEVC · E-AC-3 · HDR", from what the server read of the file. */
export function describeVideo(info: VideoInfo | null): string | null {
  if (!info) return null;
  const parts: string[] = [];
  if (info.width > 0 && info.height > 0) parts.push(`${info.width} × ${info.height}`);
  parts.push(codecName(info.videoCodec));
  if (info.audioCodec) parts.push(codecName(info.audioCodec));
  if (info.hdr) parts.push("HDR");
  return parts.join(" · ");
}
