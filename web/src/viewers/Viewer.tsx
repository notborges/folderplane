import type { Entry } from "../files/types";
import { AudioViewer } from "./AudioViewer";
import { ImageViewer } from "./ImageViewer";
import { PdfViewer } from "./PdfViewer";
import { TextViewer } from "./TextViewer";
import { VideoPlayer } from "./video/VideoPlayer";
import { ViewerMessage } from "./ViewerMessage";
import { viewerKind } from "./viewerKind";

interface ViewerProps {
  sourceId: string;
  entry: Entry;
  /** Files next to this one, for audio playlists. */
  siblings?: readonly Entry[] | undefined;
  /** Quick Look is a focused, larger presentation. */
  focused?: boolean;
  /** Called when the file starts or stops playing, for media. */
  onPlayingChange?: ((playing: boolean) => void) | undefined;
}

/** Picks the right viewer for a file. Callers key it by path so state resets per file. */
export function Viewer({ sourceId, entry, siblings, focused = false, onPlayingChange }: ViewerProps) {
  switch (viewerKind(entry)) {
    case "image": return <ImageViewer sourceId={sourceId} entry={entry} zoomable={focused} />;
    case "video": return <VideoPlayer sourceId={sourceId} entry={entry} autoPlay={focused} onPlayingChange={onPlayingChange} />;
    case "audio": return <AudioViewer sourceId={sourceId} entry={entry} playlist={siblings?.filter(item => viewerKind(item) === "audio")} onPlayingChange={onPlayingChange} />;
    case "pdf": return <PdfViewer sourceId={sourceId} entry={entry} />;
    case "markdown": return <TextViewer sourceId={sourceId} entry={entry} markdown />;
    case "text": return <TextViewer sourceId={sourceId} entry={entry} />;
    case "info": return <ViewerMessage sourceId={sourceId} entry={entry} />;
  }
}
