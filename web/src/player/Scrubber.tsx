import { formatTime, seek } from "./player";
import styles from "./player.module.css";

interface ScrubberProps {
  currentTime: number;
  duration: number;
  disabled?: boolean;
}

/** A native range input, so it is keyboard and screen-reader operable for free. */
export function Scrubber({ currentTime, duration, disabled = false }: ScrubberProps) {
  const progress = duration > 0 ? (currentTime / duration) * 100 : 0;
  return (
    <div className={styles.scrubber}>
      <span className={styles.time}>{formatTime(currentTime)}</span>
      <input
        type="range"
        className={styles.range}
        min={0}
        max={duration || 1}
        step={0.1}
        value={disabled ? 0 : currentTime}
        disabled={disabled || duration === 0}
        aria-label="Playback position"
        aria-valuetext={`${formatTime(currentTime)} of ${formatTime(duration)}`}
        style={{ ["--progress" as string]: `${disabled ? 0 : progress}%` }}
        onChange={event => seek(Number(event.target.value))}
      />
      <span className={styles.time}>{formatTime(duration)}</span>
    </div>
  );
}
