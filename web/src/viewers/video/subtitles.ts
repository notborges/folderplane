import { contentUrl } from "../../api/content";
import type { SubtitleFile } from "../../api/subtitles";

/** One caption: when it shows, in seconds, and its lines as plain text. */
export interface Cue {
  start: number;
  end: number;
  lines: string[];
}

/** Larger than any real subtitle file; past this it's something else misnamed. */
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * A subtitle file's cues. The file comes as bytes so its encoding can be
 * worked out here: older SRT files are often Windows-1252, not UTF-8.
 */
export async function loadCues(sourceId: string, file: SubtitleFile, signal?: AbortSignal): Promise<Cue[]> {
  const response = await fetch(contentUrl(sourceId, file.path), signal ? { signal } : {});
  if (!response.ok) throw new Error(`Subtitles couldn't be read (${response.status}).`);
  if (Number(response.headers.get("Content-Length")) > MAX_BYTES) throw new Error("This subtitle file is too large.");
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) throw new Error("This subtitle file is too large.");
  return parseCues(decodeText(new Uint8Array(bytes)));
}

/** UTF-8 or UTF-16 by byte-order mark; then UTF-8 if it is valid, else Windows-1252. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

// 00:01:02,345 or 01:02.345: hours are optional, and SRT uses a comma.
const TIMING = /^\s*((?:\d+:)?\d{1,2}:\d{1,2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{1,2}[.,]\d{1,3})/;

/** Cues of an SRT or WebVTT file, sorted by start. Styling, positions and notes are dropped. */
export function parseCues(text: string): Cue[] {
  const cues: Cue[] = [];
  const blocks = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split(/\n{2,}/);
  for (const block of blocks) {
    const rows = block.split("\n");
    const timingRow = rows.findIndex(row => TIMING.test(row));
    if (timingRow < 0) continue;
    const match = TIMING.exec(rows[timingRow]!)!;
    const start = seconds(match[1]!);
    const end = seconds(match[2]!);
    const lines = rows.slice(timingRow + 1).map(cleanLine).filter(line => line !== "");
    if (end > start && lines.length > 0) cues.push({ start, end, lines });
  }
  return cues.sort((a, b) => a.start - b.start);
}

function seconds(timestamp: string): number {
  const [clock = "", fraction = "0"] = timestamp.split(/[.,]/);
  const parts = clock.split(":").map(Number);
  while (parts.length < 3) parts.unshift(0);
  const [hours = 0, minutes = 0, secs = 0] = parts;
  return hours * 3600 + minutes * 60 + secs + Number(fraction.padEnd(3, "0")) / 1000;
}

/** Text only: tags (<i>, <c.yellow>, <font>), ASS overrides ({\an8}) and VTT entities removed. */
function cleanLine(line: string): string {
  return line
    .replace(/<[^>]*>/g, "")
    .replace(/\{\\[^}]*\}/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
}

/** The cues showing at time, which may overlap. Cues are sorted by start. */
export function cuesAt(cues: readonly Cue[], time: number): Cue[] {
  // The last cue starting at or before time; overlapping ones sit just before it.
  let low = 0;
  let high = cues.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (cues[middle]!.start <= time) low = middle + 1;
    else high = middle;
  }
  const showing: Cue[] = [];
  for (let index = low - 1; index >= 0 && showing.length < 3; index--) {
    const cue = cues[index]!;
    if (cue.end > time) showing.unshift(cue);
    // Cues rarely run past a few later ones; stop looking well before the start.
    if (low - index > 8) break;
  }
  return showing;
}

const THREE_LETTER: Record<string, string> = {
  eng: "en", por: "pt", spa: "es", fre: "fr", fra: "fr", ger: "de", deu: "de", ita: "it", jpn: "ja", kor: "ko",
  chi: "zh", zho: "zh", rus: "ru", dut: "nl", nld: "nl", swe: "sv", nor: "no", dan: "da", fin: "fi", pol: "pl",
  tur: "tr", ara: "ar", heb: "he", hin: "hi", gre: "el", ell: "el", cze: "cs", ces: "cs", hun: "hu", rum: "ro",
  ron: "ro", ukr: "uk", tha: "th", vie: "vi", ind: "id", may: "ms", msa: "ms", cat: "ca", hrv: "hr", srp: "sr",
};

// Not "hi": alone it is more likely Hindi than "hearing impaired".
const FLAGS: Record<string, string> = { forced: "forced", sdh: "SDH", cc: "CC", default: "" };

function languageName(tag: string): string | null {
  const code = THREE_LETTER[tag.toLowerCase()] ?? tag;
  if (!/^[a-z]{2}(?:[-_][a-z]{2,4})?$/i.test(code)) return null;
  try {
    const name = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" }).of(code.replace("_", "-"));
    return name ?? null;
  } catch {
    return null;
  }
}

/**
 * A readable name for a subtitle file: "English", "Portuguese (Brazil),
 * forced", or what its name says when it names no language.
 */
export function subtitleLabel(file: SubtitleFile): string {
  if (file.tags === "") return "Default";
  const parts = file.tags.split(/[.]/).filter(Boolean);
  const words: string[] = [];
  const flags: string[] = [];
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower in FLAGS) {
      if (FLAGS[lower]) flags.push(FLAGS[lower]);
      continue;
    }
    words.push(languageName(part) ?? part.replace(/^\d+_/, "").replace(/[_]+/g, " "));
  }
  const name = words.join(" ") || "Subtitles";
  return flags.length > 0 ? `${name}, ${flags.join(", ")}` : name;
}

/** The language part of a file's tags, to pick the same language for the next video. */
export function subtitleLanguage(file: SubtitleFile): string {
  for (const part of file.tags.split(".")) {
    const code = THREE_LETTER[part.toLowerCase()] ?? part;
    if (languageName(code)) return code.toLowerCase().replace("_", "-");
  }
  // A file named just like the video says no language; "*" picks such a file next time.
  return file.tags.toLowerCase() || "*";
}
