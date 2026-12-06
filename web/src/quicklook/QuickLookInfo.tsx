import { kindLabel } from "../files/fileTypes";
import { formatExact, formatSize } from "../files/format";
import type { Entry } from "../files/types";
import { Fact, Facts } from "../ui/Facts";
import { ImageFacts } from "../viewers/ImageFacts";
import { viewerKind } from "../viewers/viewerKind";
import styles from "./QuickLook.module.css";

/** The side panel of facts about the file in Quick Look, kept open while stepping through a folder. */
export function QuickLookInfo({ sourceId, entry }: { sourceId: string; entry: Entry }) {
  return (
    <aside className={styles.info} aria-label="Info" data-scroll-area="">
      <Facts>
        <Fact label="Kind">{kindLabel(entry)}</Fact>
        <Fact label="Size">{formatSize(entry.size)}</Fact>
        <Fact label="Modified">{formatExact(entry.modifiedAt)}</Fact>
        {viewerKind(entry) === "image" && <ImageFacts key={entry.path} sourceId={sourceId} entry={entry} />}
      </Facts>
    </aside>
  );
}
