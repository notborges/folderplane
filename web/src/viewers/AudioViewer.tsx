import { useEffect, useState, type CSSProperties } from "react";
import { artworkUrl } from "../api/content";
import type { AudioInfo } from "../api/audio";
import { extensionOf } from "../files/fileTypes";
import type { Entry } from "../files/types";
import { useAsync } from "../lib/useAsync";
import { audioInfo } from "../player/audioInfo";
import { formatTime, next, playTracks, previous, togglePlayback, usePlayer } from "../player/player";
import { Waveform } from "../player/Waveform";
import { canDrawWaveform, waveform } from "../player/waveformData";
import { generatedCover } from "../thumbnails/cover";
import { CoverArt } from "../thumbnails/CoverArt";
import { IconButton } from "../ui/Button";
import { Icon } from "../ui/Icon";
import styles from "./AudioViewer.module.css";

interface AudioViewerProps {
  sourceId: string;
  entry: Entry;
  /** Other audio files in the same folder, queued after this one. */
  playlist?: readonly Entry[] | undefined;
  /** Called when this track starts or stops playing in the shared player. */
  onPlayingChange?: ((playing: boolean) => void) | undefined;
}

/** A large viewer lists this many of the folder's tracks at most. */
const MAX_LISTED = 100;

/**
 * Controls for the shared player, with the track's cover, tags and waveform.
 * The layout follows the frame: a compact row when small, cover beside the
 * controls as usual, and when large a full player washed in the cover's
 * colours, with the folder's other tracks to pick from.
 */
export function AudioViewer({ sourceId, entry, playlist, onPlayingChange }: AudioViewerProps) {
  const player = usePlayer();
  const playingTrack = player.queue[player.index];
  const current = playingTrack !== undefined && playingTrack.sourceId === sourceId && playingTrack.entry.path === entry.path;
  const playing = current && player.playing;
  useEffect(() => {
    onPlayingChange?.(playing);
    return () => onPlayingChange?.(false);
  }, [onPlayingChange, playing]);
  const info = useAudioInfo(sourceId, entry);
  const levels = useAsync(
    () => (canDrawWaveform(entry) ? waveform(sourceId, entry) : Promise.reject(new Error("too large to decode"))),
    [sourceId, entry.path, entry.modifiedAt],
  );
  const duration = current && player.duration > 0 ? player.duration : info?.durationSeconds ?? 0;
  const elapsed = current ? player.currentTime : 0;
  const tracks = playlist && playlist.some(item => item.path === entry.path) ? playlist : [entry];

  function playFrom(index: number) {
    playTracks(tracks.map(item => ({ sourceId, entry: item })), index);
  }

  function play() {
    if (current) togglePlayback();
    else playFrom(tracks.findIndex(item => item.path === entry.path));
  }

  const title = info?.title ?? stem(entry.name);
  const byline = [info?.artist, info?.album].filter(Boolean).join(" — ");
  const technical = technicalLine(entry, info);
  const hasArtwork = info?.hasArtwork ?? null;
  // The cover, blurred far past recognition, tints the whole viewer.
  const wash = hasArtwork
    ? `url("${artworkUrl(sourceId, entry.path, 256, entry.modifiedAt)}") center / cover, ${generatedCover(entry.name)}`
    : generatedCover(entry.name);

  return (
    <div className={styles.audio} data-playing={playing || undefined}>
      <div className={styles.wash} data-generated={!hasArtwork || undefined} style={{ background: wash } as CSSProperties} aria-hidden="true" />
      <div className={styles.layout}>
        <CoverArt className={styles.art} sourceId={sourceId} entry={entry} size={512} hasArtwork={hasArtwork} />
        <div className={styles.main}>
          <div className={styles.heading}>
            <span className={styles.title} title={title}>{title}</span>
            {byline && <span className={styles.byline} title={byline}>{byline}</span>}
            <span className={styles.technical}>{technical}</span>
            {current && player.error && <span className={styles.error}>{player.error}</span>}
          </div>
          <div className={styles.wave}>
            <Waveform levels={levels.status === "ready" ? levels.value : null} currentTime={elapsed} duration={duration} disabled={!current} />
          </div>
          <div className={styles.progress} aria-hidden="true">
            <i style={{ width: `${duration > 0 ? (elapsed / duration) * 100 : 0}%` }} />
          </div>
          <div className={styles.bottom}>
            <span className={styles.time}>{formatTime(elapsed)}</span>
            <div className={styles.controls}>
              <IconButton icon="skipPrevious" label="Previous" className={styles.skip} disabled={!current || player.queue.length < 2} onClick={previous} />
              <button type="button" className={styles.play} aria-label={playing ? "Pause" : "Play"} onClick={play}>
                <span className={styles.playIcon} data-shown={!playing || undefined}><Icon name="play" size="lg" stroke="bold" /></span>
                <span className={styles.playIcon} data-shown={playing || undefined}><Icon name="pause" size="lg" stroke="bold" /></span>
              </button>
              <IconButton icon="skipNext" label="Next" className={styles.skip} disabled={!current || player.index >= player.queue.length - 1} onClick={next} />
            </div>
            <span className={styles.time}>{current ? `−${formatTime(Math.max(0, duration - elapsed))}` : formatTime(duration)}</span>
          </div>
          {tracks.length > 1 && (
            <TrackList
              sourceId={sourceId}
              tracks={tracks.slice(0, MAX_LISTED)}
              viewed={entry.path}
              playingPath={playingTrack?.sourceId === sourceId ? playingTrack.entry.path : null}
              playing={player.playing}
              onPlay={playFrom}
            />
          )}
        </div>
      </div>
    </div>
  );
}

interface TrackListProps {
  sourceId: string;
  tracks: readonly Entry[];
  viewed: string;
  playingPath: string | null;
  playing: boolean;
  onPlay: (index: number) => void;
}

/** The folder's tracks, in a large viewer: the one playing is marked, and a click plays from there. */
function TrackList({ sourceId, tracks, viewed, playingPath, playing, onPlay }: TrackListProps) {
  return (
    <div className={styles.tracks}>
      <div className={styles.tracksHeading}>In this folder</div>
      <ol className={styles.trackList}>
        {tracks.map((track, index) => (
          <li key={track.path}>
            <TrackRow
              sourceId={sourceId}
              track={track}
              number={index + 1}
              current={track.path === (playingPath ?? viewed)}
              sounding={playing && track.path === playingPath}
              onPlay={() => onPlay(index)}
            />
          </li>
        ))}
      </ol>
    </div>
  );
}

interface TrackRowProps {
  sourceId: string;
  track: Entry;
  number: number;
  current: boolean;
  sounding: boolean;
  onPlay: () => void;
}

function TrackRow({ sourceId, track, number, current, sounding, onPlay }: TrackRowProps) {
  const info = useAudioInfo(sourceId, track);
  return (
    <button type="button" className={styles.track} aria-current={current || undefined} onClick={onPlay}>
      <span className={styles.trackNumber}>{sounding ? <Icon name="volume" size="sm" /> : number}</span>
      <CoverArt className={styles.trackArt} sourceId={sourceId} entry={track} size={256} hasArtwork={info?.hasArtwork ?? null} />
      <span className={styles.trackTitle}>{info?.title ?? stem(track.name)}</span>
      {info?.durationSeconds !== undefined && <span className={styles.trackTime}>{formatTime(info.durationSeconds)}</span>}
    </button>
  );
}

function useAudioInfo(sourceId: string, entry: Entry): AudioInfo | null {
  const [info, setInfo] = useState<{ key: string; value: AudioInfo } | null>(null);
  const key = `${sourceId}\n${entry.path}\n${entry.modifiedAt}`;
  useEffect(() => {
    let current = true;
    audioInfo(sourceId, entry).then(value => current && setInfo({ key, value }), () => {});
    return () => {
      current = false;
    };
  }, [sourceId, entry, key]);
  return info?.key === key ? info.value : null;
}

function stem(name: string): string {
  return name.replace(/\.[^.]+$/, "");
}

/** Codec and quality, e.g. "FLAC · 44.1 kHz · 24-bit". */
function technicalLine(entry: Entry, info: AudioInfo | null): string {
  const parts = [info?.codec ?? extensionOf(entry.name).toUpperCase()];
  if (info?.sampleRate) parts.push(`${(info.sampleRate / 1000).toFixed(info.sampleRate % 1000 ? 1 : 0)} kHz`);
  if (info?.bitDepth) parts.push(`${info.bitDepth}-bit`);
  else if (info?.bitrate) parts.push(`${Math.round(info.bitrate)} kbps`);
  return parts.filter(Boolean).join(" · ");
}
