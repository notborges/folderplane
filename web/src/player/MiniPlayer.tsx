import { FileIcon } from "../files/FileIcon";
import { IconButton } from "../ui/Button";
import { next, previous, stopPlayback, togglePlayback, usePlayer } from "./player";
import { Scrubber } from "./Scrubber";
import styles from "./player.module.css";

/** Now playing, docked at the bottom of the app while anything is queued. */
export function MiniPlayer() {
  const player = usePlayer();
  const track = player.queue[player.index];
  if (!track) return null;

  return (
    <section className={styles.mini} aria-label="Now playing">
      <FileIcon entry={track.entry} size={18} />
      <div className={styles.miniTitle} title={track.entry.name}>{track.entry.name}</div>
      <div className={styles.miniButtons}>
        <IconButton icon="skipPrevious" label="Previous" onClick={previous} />
        <IconButton icon={player.playing ? "pause" : "play"} label={player.playing ? "Pause" : "Play"} onClick={togglePlayback} />
        <IconButton icon="skipNext" label="Next" disabled={player.index >= player.queue.length - 1} onClick={next} />
      </div>
      <div className={styles.miniScrubber}>
        <Scrubber currentTime={player.currentTime} duration={player.duration} />
      </div>
      <IconButton icon="close" label="Stop and close player" onClick={stopPlayback} />
    </section>
  );
}
