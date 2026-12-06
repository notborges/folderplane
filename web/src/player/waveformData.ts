import { contentUrl } from "../api/content";
import type { Entry } from "../files/types";
import { PreviewCache } from "../thumbnails/cache";
import { createLimit } from "../thumbnails/limit";

// A waveform is the loudness of the track over time, decoded in the browser.
// Decoding holds the whole track as PCM, so long files are left out: a plain
// progress line is better than freezing the tab.

export const WAVEFORM_BARS = 72;
const DECODE_LIMIT = 24 * 1024 * 1024;

const limit = createLimit(1);
const waveforms = new PreviewCache<Promise<number[]>>(60);

export function canDrawWaveform(entry: Entry): boolean {
  return entry.size > 0 && entry.size <= DECODE_LIMIT;
}

/** Peak levels between 0 and 1, one per bar, normalised to the loudest bar. */
export function waveform(sourceId: string, entry: Entry): Promise<number[]> {
  const key = `${sourceId}\n${entry.path}\n${entry.modifiedAt}`;
  const cached = waveforms.get(key);
  if (cached) return cached;
  const levels = limit(async () => {
    const response = await fetch(contentUrl(sourceId, entry.path));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const context = new OfflineAudioContext(1, 1, 44100);
    const buffer = await context.decodeAudioData(await response.arrayBuffer());
    return peaks(buffer);
  });
  levels.catch(() => {});
  waveforms.set(key, levels);
  return levels;
}

function peaks(buffer: AudioBuffer): number[] {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  const size = Math.max(1, Math.floor(buffer.length / WAVEFORM_BARS));
  const levels: number[] = [];
  for (let bar = 0; bar < WAVEFORM_BARS; bar += 1) {
    let sum = 0;
    const start = bar * size;
    const end = Math.min(buffer.length, start + size);
    // Root mean square reads closer to loudness than the raw peak.
    for (const data of channels) for (let index = start; index < end; index += 4) sum += data[index]! * data[index]!;
    levels.push(Math.sqrt(sum / Math.max(1, ((end - start) / 4) * channels.length)));
  }
  const loudest = Math.max(...levels, 1e-6);
  return levels.map(level => level / loudest);
}
