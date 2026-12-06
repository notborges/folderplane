import { useEffect, useRef, useState } from "react";
import { listSubtitles, type SubtitleFile } from "../../api/subtitles";
import type { Entry } from "../../files/types";
import { preferredSubtitles, rememberSubtitles } from "../playbackMemory";
import { loadCues, subtitleLanguage, type Cue } from "./subtitles";

export interface Subtitles {
  files: readonly SubtitleFile[];
  selected: SubtitleFile | null;
  cues: readonly Cue[];
  choose: (file: SubtitleFile | null) => void;
  /** Off, or back to the last file chosen (else the first). */
  toggle: () => void;
}

/**
 * The subtitle files beside a video and the chosen one's cues. A video picks
 * the language chosen last by itself, so a series plays on with subtitles.
 */
export function useSubtitles(sourceId: string, entry: Entry): Subtitles {
  const [files, setFiles] = useState<readonly SubtitleFile[]>([]);
  const [selected, setSelected] = useState<SubtitleFile | null>(null);
  const [cues, setCues] = useState<readonly Cue[]>([]);
  const last = useRef<SubtitleFile | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setFiles([]);
    setSelected(null);
    listSubtitles(sourceId, entry.path, controller.signal).then(found => {
      setFiles(found);
      const language = preferredSubtitles();
      if (!language || found.length === 0) return;
      const matching = found.filter(file => subtitleLanguage(file) === language);
      // Forced subtitles only cover foreign lines; prefer the full ones.
      const pick = matching.find(file => !/(^|\.)forced(\.|$)/i.test(file.tags)) ?? matching[0] ?? (language === "*" ? found[0] : undefined);
      if (pick) {
        last.current = pick;
        setSelected(pick);
      }
    }, () => {});
    return () => controller.abort();
  }, [sourceId, entry.path]);

  useEffect(() => {
    setCues([]);
    if (!selected) return;
    const controller = new AbortController();
    loadCues(sourceId, selected, controller.signal).then(setCues, () => {});
    return () => controller.abort();
  }, [sourceId, selected]);

  function choose(file: SubtitleFile | null) {
    setSelected(file);
    if (file) last.current = file;
    rememberSubtitles(file ? subtitleLanguage(file) : null);
  }

  return {
    files,
    selected,
    cues,
    choose,
    toggle: () => choose(selected ? null : last.current ?? files[0] ?? null),
  };
}
