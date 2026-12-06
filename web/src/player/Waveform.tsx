import { WAVEFORM_BARS } from "./waveformData";
import { formatTime, seek } from "./player";
import styles from "./player.module.css";

interface WaveformProps {
  /** Bar heights from 0 to 1, or null while decoding or when there is none. */
  levels: readonly number[] | null;
  currentTime: number;
  duration: number;
  disabled?: boolean;
}

const RESTING = Array.from({ length: WAVEFORM_BARS }, () => 0.12);

/**
 * The track's loudness as bars, filled up to the playhead. A transparent
 * native range sits on top, so seeking works by click, drag, keyboard and
 * screen reader alike.
 */
export function Waveform({ levels, currentTime, duration, disabled = false }: WaveformProps) {
  const progress = duration > 0 && !disabled ? currentTime / duration : 0;
  const bars = levels ?? RESTING;
  const played = Math.round(progress * bars.length);
  return (
    <div className={styles.waveform} data-ready={levels ? "" : undefined}>
      <div className={styles.bars} aria-hidden="true">
        {bars.map((level, index) => (
          <i
            key={index}
            data-played={index < played || undefined}
            style={{ transform: `scaleY(${Math.max(0.08, level)})`, transitionDelay: levels ? `${index * 6}ms` : undefined }}
          />
        ))}
      </div>
      <input
        type="range"
        className={styles.waveformInput}
        min={0}
        max={duration || 1}
        step={0.1}
        value={disabled ? 0 : currentTime}
        disabled={disabled || duration === 0}
        aria-label="Playback position"
        aria-valuetext={`${formatTime(currentTime)} of ${formatTime(duration)}`}
        onChange={event => seek(Number(event.target.value))}
      />
    </div>
  );
}
