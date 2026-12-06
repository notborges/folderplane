import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { contentUrl, thumbnailUrl } from "../../api/content";
import type { VideoInfo } from "../../api/video";
import type { Entry } from "../../files/types";
import { claimMediaSession, formatTime, pausePlayback } from "../../player/player";
import { videoInfo } from "../../thumbnails/videoInfo";
import { Button, IconButton } from "../../ui/Button";
import { Icon, type IconName } from "../../ui/Icon";
import {
  playbackKey, preferredSpeed, preferredVolume, rememberPosition, rememberShowsRemaining, rememberSpeed, rememberVolume,
  resumePosition, showsRemaining,
} from "../playbackMemory";
import { ViewerMessage } from "../ViewerMessage";
import { useInQuickLook } from "../ViewerTools";
import { PlayerMenu, SPEEDS } from "./PlayerMenu";
import { SeekBar } from "./SeekBar";
import { cuesAt, type Cue } from "./subtitles";
import { useSubtitles } from "./useSubtitles";
import { usePlayerIdle } from "./usePlayerIdle";
import { SKIP_SECONDS, useVideoShortcuts } from "./useVideoShortcuts";
import styles from "./VideoPlayer.module.css";

interface VideoPlayerProps {
  sourceId: string;
  entry: Entry;
  autoPlay?: boolean;
  /** Playing, or in picture in picture, where it plays on while it shows. */
  onPlayingChange?: ((playing: boolean) => void) | undefined;
}

/** How often the position is saved while playing. */
const SAVE_INTERVAL_MS = 5000;
/** How long the "Resumed" note stays up. */
const RESUMED_NOTE_MS = 6000;
const FLASH_MS = 1100;

/** The video playing now, so starting another pauses it. */
let playingVideo: HTMLVideoElement | null = null;

interface Flash {
  icon: IconName;
  text: string;
  side: "start" | "end" | "middle";
  id: number;
}

/**
 * Plays a video with Folderplane's own controls: a floating bar with a seek
 * bar that previews frames, a menu for speed, subtitles and loop, full
 * screen that keeps the controls, and the keys video sites use. A video
 * resumes where it was left (per file, in this browser), and speed, volume
 * and subtitle language carry over to the next one.
 */
export function VideoPlayer({ sourceId, entry, autoPlay = false, onPlayingChange }: VideoPlayerProps) {
  const inQuickLook = useInQuickLook();
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const key = playbackKey(sourceId, entry.path, entry.size);
  const lastSave = useRef(0);
  const ownsSession = useRef(false);
  const pointerType = useRef("mouse");
  const menuByKeyboard = useRef(false);

  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(true);
  const [started, setStarted] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [{ volume, muted }, setVolumeState] = useState(preferredVolume);
  const [speed, setSpeed] = useState(preferredSpeed);
  const [loop, setLoop] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [remainingShown, setRemainingShown] = useState(showsRemaining);
  const [resumedAt, setResumedAt] = useState<number | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [ratio, setRatio] = useState<number | null>(null);
  const [captions, setCaptions] = useState<readonly Cue[]>([]);
  const [inPictureInPicture, setInPictureInPicture] = useState(false);
  const subtitles = useSubtitles(sourceId, entry);
  const idle = usePlayerIdle(root, !paused && !menuOpen && !scrubbing);

  useEffect(() => {
    let current = true;
    videoInfo(sourceId, entry).then(details => {
      if (!current) return;
      setInfo(details);
      if (details.width > 0 && details.height > 0) setRatio(ratio => ratio ?? details.width / details.height);
    }, () => {});
    return () => {
      current = false;
    };
  }, [sourceId, entry]);

  const save = useCallback(() => {
    const element = video.current;
    if (element && element.readyState > 0) rememberPosition(key, element.currentTime, element.duration);
    lastSave.current = Date.now();
  }, [key]);

  // Closing Quick Look or a frame unmounts the player without pausing it, and
  // by cleanup time the ref is already empty, so keep the element from mount.
  useEffect(() => {
    const element = video.current;
    return () => {
      if (element && element.readyState > 0) rememberPosition(key, element.currentTime, element.duration);
      if (playingVideo === element) playingVideo = null;
    };
  }, [key]);

  useEffect(() => () => {
    if (ownsSession.current) claimMediaSession();
  }, []);

  useEffect(() => {
    if (resumedAt === null) return;
    const timer = window.setTimeout(() => setResumedAt(null), RESUMED_NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [resumedAt]);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flash]);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Captions and the clock follow the picture frame by frame while playing;
  // the element's own time updates come only a few times a second.
  const cues = subtitles.cues;
  const showCaptionsAt = useCallback((at: number) => {
    setCaptions(showing => {
      const next = cuesAt(cues, at);
      return next.length === showing.length && next.every((cue, index) => cue === showing[index]) ? showing : next;
    });
  }, [cues]);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    showCaptionsAt(element.currentTime);
    if (paused) return;
    let frame = requestAnimationFrame(function loop() {
      const at = element.currentTime;
      showCaptionsAt(at);
      setTime(previous => (Math.floor(previous) === Math.floor(at) ? previous : at));
      frame = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(frame);
  }, [paused, showCaptionsAt]);

  function showFlash(icon: IconName, text: string, side: Flash["side"] = "middle") {
    setFlash({ icon, text, side, id: Date.now() });
  }

  function togglePlay() {
    const element = video.current;
    if (!element) return;
    if (element.paused || element.ended) void element.play().catch(() => {});
    else element.pause();
  }

  function seekTo(at: number) {
    const element = video.current;
    if (!element || !Number.isFinite(element.duration)) return;
    const clamped = Math.min(element.duration, Math.max(0, at));
    element.currentTime = clamped;
    setTime(clamped);
    showCaptionsAt(clamped);
  }

  function skip(seconds: number) {
    const element = video.current;
    if (!element) return;
    seekTo(element.currentTime + seconds);
    showFlash(seconds < 0 ? "rewind" : "fastForward", `${Math.abs(seconds)} s`, seconds < 0 ? "start" : "end");
  }

  function setVolume(level: number) {
    const element = video.current;
    if (!element) return;
    element.volume = Math.min(1, Math.max(0, level));
    element.muted = element.volume === 0;
  }

  function nudgeVolume(step: number) {
    const element = video.current;
    if (!element) return;
    setVolume((element.muted ? 0 : element.volume) + step);
    showFlash(element.muted ? "mute" : "volume", `${Math.round(element.volume * 100)}%`);
  }

  function toggleMute() {
    const element = video.current;
    if (!element) return;
    element.muted = !element.muted;
    if (!element.muted && element.volume === 0) element.volume = 0.5;
  }

  function changeSpeed(next: number) {
    const element = video.current;
    if (!element) return;
    element.defaultPlaybackRate = element.playbackRate = next;
  }

  function stepSpeed(direction: 1 | -1) {
    const index = SPEEDS.findIndex(value => value >= speed);
    const next = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, (index < 0 ? SPEEDS.length - 1 : index) + direction))]!;
    changeSpeed(next);
    showFlash("speed", `${next}×`);
  }

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const enter = () => setInPictureInPicture(true);
    const leave = () => setInPictureInPicture(false);
    element.addEventListener("enterpictureinpicture", enter);
    element.addEventListener("leavepictureinpicture", leave);
    return () => {
      element.removeEventListener("enterpictureinpicture", enter);
      element.removeEventListener("leavepictureinpicture", leave);
    };
  }, []);

  const playingOrFloating = !paused || inPictureInPicture;
  useEffect(() => {
    onPlayingChange?.(playingOrFloating);
    return () => onPlayingChange?.(false);
  }, [onPlayingChange, playingOrFloating]);

  function toggleFullscreen() {
    if (document.fullscreenElement === root.current) void document.exitFullscreen().catch(() => {});
    else void root.current?.requestFullscreen().catch(() => {});
  }

  const pictureInPicture = typeof document !== "undefined" && document.pictureInPictureEnabled
    ? () => {
      const element = video.current;
      if (!element) return;
      if (document.pictureInPictureElement === element) void document.exitPictureInPicture().catch(() => {});
      else void element.requestPictureInPicture().catch(() => {});
      setMenuOpen(false);
    }
    : null;

  function toggleCaptions() {
    if (subtitles.files.length === 0) return;
    subtitles.toggle();
    showFlash("captions", subtitles.selected ? "Subtitles off" : "Subtitles on");
  }

  const handleKey = useVideoShortcuts({
    root, video, inQuickLook, togglePlay, skip, nudgeVolume,
    toggleMute, toggleFullscreen, toggleCaptions, seekTo, stepSpeed,
  });

  function claimSession() {
    if (!("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    session.metadata = new MediaMetadata({
      title: entry.name,
      artwork: [{ src: thumbnailUrl(sourceId, entry.path, 512, entry.modifiedAt), sizes: "512x512" }],
    });
    session.setActionHandler("play", () => void video.current?.play());
    session.setActionHandler("pause", () => video.current?.pause());
    session.setActionHandler("seekbackward", () => skip(-SKIP_SECONDS));
    session.setActionHandler("seekforward", () => skip(SKIP_SECONDS));
    session.setActionHandler("seekto", details => details.seekTime !== undefined && seekTo(details.seekTime));
    session.setActionHandler("nexttrack", null);
    session.setActionHandler("previoustrack", null);
    ownsSession.current = true;
  }

  if (failed) return <ViewerMessage sourceId={sourceId} entry={entry} reason="The browser can't play this video's format or codec." />;

  const remaining = Math.max(0, duration - time);
  const controlsShown = !idle || paused || menuOpen;

  return (
    <div className={styles.stage} data-focused={inQuickLook || undefined}>
      <div
        ref={root}
        className={styles.player}
        data-player=""
        data-idle={(idle && !paused && !menuOpen) || undefined}
        data-fullscreen={fullscreen || undefined}
        tabIndex={-1}
        style={{ "--ratio": ratio ?? 16 / 9 } as CSSProperties}
        // A click on a control acts without taking focus from the player, so
        // its keys keep working and no focus ring lands on the control.
        onMouseDown={event => {
          if (!(event.target as Element).closest("button")) return;
          event.preventDefault();
          root.current?.focus({ preventScroll: true });
        }}
        onKeyDown={event => {
          if (handleKey(event, true)) {
            event.preventDefault();
            event.stopPropagation();
          } else if (event.key === " " && event.target !== root.current) {
            // Space presses the focused control; Quick Look mustn't take it to close.
            event.stopPropagation();
          }
        }}
      >
        <video
          ref={video}
          key={entry.path}
          className={styles.video}
          src={contentUrl(sourceId, entry.path)}
          preload="metadata"
          playsInline
          autoPlay={autoPlay}
          loop={loop}
          onPointerDown={event => {
            pointerType.current = event.pointerType;
            root.current?.focus({ preventScroll: true });
          }}
          onClick={() => {
            // A tap on a touch screen first brings the controls back.
            if (pointerType.current === "touch" && idle && !paused) return;
            togglePlay();
          }}
          onDoubleClick={toggleFullscreen}
          onLoadedMetadata={event => {
            const element = event.currentTarget;
            element.defaultPlaybackRate = element.playbackRate = speed;
            element.volume = volume;
            element.muted = muted;
            setDuration(Number.isFinite(element.duration) ? element.duration : 0);
            if (element.videoWidth > 0 && element.videoHeight > 0) setRatio(element.videoWidth / element.videoHeight);
            const position = resumePosition(key);
            if (position !== null && position < element.duration) {
              element.currentTime = position;
              setTime(position);
              setResumedAt(position);
            }
          }}
          onDurationChange={event => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
          onPlay={event => {
            const element = event.currentTarget;
            if (playingVideo && playingVideo !== element) playingVideo.pause();
            playingVideo = element;
            pausePlayback();
            claimSession();
            setPaused(false);
            setStarted(true);
          }}
          onPause={() => {
            setPaused(true);
            setWaiting(false);
            save();
          }}
          onWaiting={() => setWaiting(true)}
          onPlaying={() => setWaiting(false)}
          onCanPlay={() => setWaiting(false)}
          onSeeked={event => {
            setTime(event.currentTarget.currentTime);
            showCaptionsAt(event.currentTarget.currentTime);
          }}
          onTimeUpdate={event => {
            if (event.currentTarget.paused) setTime(event.currentTarget.currentTime);
            if (Date.now() - lastSave.current > SAVE_INTERVAL_MS) save();
          }}
          onRateChange={event => {
            const rate = event.currentTarget.playbackRate;
            setSpeed(rate);
            if (event.currentTarget.readyState > 0) rememberSpeed(rate);
          }}
          onVolumeChange={event => {
            const element = event.currentTarget;
            setVolumeState({ volume: element.volume, muted: element.muted });
            rememberVolume(element.volume, element.muted);
          }}
          onEnded={save}
          onError={() => setFailed(true)}
        />

        {captions.length > 0 && (
          <div className={styles.captions} data-raised={controlsShown || undefined} aria-live="off">
            {captions.flatMap(cue => cue.lines).map((line, index) => <span key={index}>{line}</span>)}
          </div>
        )}

        <div className={styles.shade} data-shown={controlsShown || undefined} />

        {fullscreen && (
          <div className={styles.title} data-shown={controlsShown || undefined}>
            <span>{entry.name}</span>
          </div>
        )}

        {resumedAt !== null && (
          <div className={styles.resumed} role="status">
            <span>Resumed at {formatTime(resumedAt)}</span>
            <Button
              variant="ghost"
              size="small"
              onClick={() => {
                seekTo(0);
                setResumedAt(null);
              }}
            >
              Start over
            </Button>
          </div>
        )}

        {paused && !scrubbing && !menuOpen && (
          <button
            type="button"
            className={styles.bigPlay}
            aria-label={started ? "Play" : "Play video"}
            tabIndex={-1}
            // It goes away once playing; the player keeps the focus for its keys.
            onPointerDown={event => {
              event.preventDefault();
              root.current?.focus({ preventScroll: true });
            }}
            onClick={togglePlay}
          >
            <Icon name="play" size="xl" />
          </button>
        )}
        {waiting && !paused && <div className={styles.spinner} role="status" aria-label="Loading" />}

        {flash && (
          <div key={flash.id} className={styles.flash} data-side={flash.side} aria-hidden="true">
            <Icon name={flash.icon} size="md" />
            {flash.text}
          </div>
        )}

        <div className={styles.bar} data-shown={controlsShown || undefined} data-bar="">
          <IconButton icon={paused ? "play" : "pause"} label={paused ? "Play" : "Pause"} shortcut="K" className={styles.control} onClick={togglePlay} />
          <span className={styles.time}>{formatTime(time)}</span>
          <SeekBar
            video={video}
            sourceId={sourceId}
            entry={entry}
            duration={duration}
            currentTime={time}
            playing={!paused}
            onSeek={seekTo}
            onScrubbing={setScrubbing}
          />
          <button
            type="button"
            className={styles.timeButton}
            title={remainingShown ? "Show the length" : "Show the time left"}
            onClick={() => {
              setRemainingShown(!remainingShown);
              rememberShowsRemaining(!remainingShown);
            }}
          >
            {remainingShown ? `−${formatTime(remaining)}` : formatTime(duration)}
          </button>
          <div className={styles.volume}>
            <IconButton icon={muted || volume === 0 ? "mute" : "volume"} label={muted ? "Unmute" : "Mute"} shortcut="M" className={styles.control} onClick={toggleMute} />
            <input
              type="range"
              className={styles.volumeSlider}
              aria-label="Volume"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              style={{ "--fill": `${(muted ? 0 : volume) * 100}%` } as CSSProperties}
              onChange={event => setVolume(Number(event.target.value))}
              onPointerUp={() => root.current?.focus({ preventScroll: true })}
              onKeyDown={event => event.stopPropagation()}
            />
          </div>
          {subtitles.files.length > 0 && (
            <IconButton
              icon="captions"
              label={subtitles.selected ? "Turn subtitles off" : "Turn subtitles on"}
              shortcut="C"
              className={styles.control}
              data-wide=""
              aria-pressed={subtitles.selected !== null}
              onClick={toggleCaptions}
            />
          )}
          <IconButton
            icon="more"
            label="Settings"
            className={styles.control}
            data-menu-button=""
            aria-expanded={menuOpen}
            aria-pressed={menuOpen}
            onClick={event => {
              // A click from the keyboard has no detail.
              menuByKeyboard.current = event.detail === 0;
              setMenuOpen(open => !open);
            }}
          />
          <IconButton
            icon={fullscreen ? "restore" : "maximize"}
            label={fullscreen ? "Exit full screen" : "Full screen"}
            shortcut="F"
            className={styles.control}
            data-wide=""
            onClick={toggleFullscreen}
          />
        </div>

        {menuOpen && (
          <PlayerMenu
            openedByKeyboard={menuByKeyboard.current}
            entry={entry}
            info={info}
            speed={speed}
            loop={loop}
            subtitles={subtitles.files}
            subtitle={subtitles.selected}
            remaining={remaining / (speed || 1)}
            muted={muted}
            fullscreen={fullscreen}
            onSpeed={changeSpeed}
            onLoop={() => setLoop(on => !on)}
            onSubtitle={file => {
              subtitles.choose(file);
              setMenuOpen(false);
              root.current?.focus({ preventScroll: true });
            }}
            onPictureInPicture={pictureInPicture}
            onMute={toggleMute}
            onFullscreen={() => {
              setMenuOpen(false);
              toggleFullscreen();
            }}
            onClose={() => {
              setMenuOpen(false);
              root.current?.focus({ preventScroll: true });
            }}
          />
        )}
      </div>
    </div>
  );
}
