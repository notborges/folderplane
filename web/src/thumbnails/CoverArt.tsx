import { useState } from "react";
import { artworkUrl } from "../api/content";
import type { Entry } from "../files/types";
import { cx } from "../lib/cx";
import { generatedCover } from "./cover";
import styles from "./CoverArt.module.css";

interface CoverArtProps {
  sourceId: string;
  entry: Entry;
  size: 256 | 512;
  /** False when the server already said there's no embedded cover, so it isn't requested. */
  hasArtwork?: boolean | null;
  className?: string | undefined;
}

/**
 * An audio file's cover: the embedded picture when there is one, over a
 * gradient made from its name, with a note until the picture arrives.
 */
export function CoverArt({ sourceId, entry, size, hasArtwork = null, className }: CoverArtProps) {
  const src = artworkUrl(sourceId, entry.path, size, entry.modifiedAt);
  // Tracked per URL, so switching files never shows the last file's state.
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const showImage = hasArtwork !== false && failed !== src;
  return (
    <div className={cx(styles.cover, className)} style={{ background: generatedCover(entry.name) }}>
      {showImage && (
        <img
          className={styles.image}
          data-loaded={loaded === src || undefined}
          src={src}
          alt=""
          draggable={false}
          onLoad={() => setLoaded(src)}
          onError={() => setFailed(src)}
        />
      )}
      {loaded !== src && (
        <svg className={styles.note} viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9 17.5V6l10-2v11.5" />
          <circle cx="6.5" cy="17.5" r="2.5" />
          <circle cx="16.5" cy="15.5" r="2.5" />
        </svg>
      )}
    </div>
  );
}
