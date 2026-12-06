import { useState } from "react";
import { contentUrl } from "../api/content";
import type { Entry } from "../files/types";
import { ZoomableImage } from "./ZoomableImage";
import { ViewerMessage } from "./ViewerMessage";
import styles from "./media.module.css";

interface ImageViewerProps {
  sourceId: string;
  entry: Entry;
  /** Quick Look zooms, pans and rotates; a frame on the board just fits the picture. */
  zoomable?: boolean;
}

export function ImageViewer({ sourceId, entry, zoomable = false }: ImageViewerProps) {
  const [failed, setFailed] = useState(false);
  const source = `${contentUrl(sourceId, entry.path)}&v=${encodeURIComponent(entry.modifiedAt)}`;

  if (failed) return <ViewerMessage sourceId={sourceId} entry={entry} reason="This image couldn't be displayed by the browser." />;
  if (zoomable) return <ZoomableImage key={source} source={source} name={entry.name} onError={() => setFailed(true)} />;
  return (
    <div className={styles.stage}>
      <img key={source} className={styles.image} src={source} alt={entry.name} draggable={false} onError={() => setFailed(true)} />
    </div>
  );
}
