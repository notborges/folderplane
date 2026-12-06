import { useEffect, useMemo, useRef } from "react";
import { isFinished, type Job, type JobItem } from "../api/jobs";
import { FileIcon } from "../files/FileIcon";
import { formatCount, formatSize } from "../files/format";
import { useJobs } from "./jobsStore";
import { Ring } from "./Ring";
import styles from "./IncomingItems.module.css";

/** Beyond this, the rest are counted: the folder itself needs the room. */
const SHOWN = 3;

const underWay = (item: JobItem) => item.status === "pending" || item.status === "copying";

/** Paths in a source being moved elsewhere, for dimming their rows. The set is stable while nothing changes. */
export function useMovingPaths(sourceId: string): ReadonlySet<string> {
  const jobs = useJobs();
  const key = jobs
    .filter(job => job.action === "move" && !isFinished(job))
    .flatMap(job => job.items.filter(item => underWay(item) && item.from.sourceId === sourceId).map(item => item.from.path))
    .join("\n");
  return useMemo(() => new Set(key === "" ? [] : key.split("\n")), [key]);
}

const isBlocked = (job: Job, item: JobItem) => job.state === "waiting" && job.conflict !== null && job.items[job.conflict.item] === item;

function progressText(job: Job, item: JobItem): string {
  if (isBlocked(job, item)) return "Name is taken";
  if (item.status === "pending") return "Waiting";
  return item.bytes > 0 ? `${formatSize(item.done)} of ${formatSize(item.bytes)}` : "Copying";
}

interface IncomingItemsProps {
  sourceId: string;
  path: string;
  /** Something landed while the rest is still on its way. */
  onArrived: () => void;
}

/** Items being copied or moved into a folder, at the foot of its frame until they land. */
export function IncomingItems({ sourceId, path, onArrived }: IncomingItemsProps) {
  const jobs = useJobs();
  const incoming = jobs
    .filter(job => !isFinished(job))
    .flatMap(job => job.items.filter(item => item.to.sourceId === sourceId && item.to.path === path).map(item => ({ job, item })));
  const pending = incoming.filter(({ item }) => underWay(item)).sort((a, b) => Number(b.item.status === "copying") - Number(a.item.status === "copying"));
  const arrived = incoming.filter(({ item }) => item.status === "done").length;

  const seen = useRef(arrived);
  const callback = useRef(onArrived);
  callback.current = onArrived;
  useEffect(() => {
    if (arrived > seen.current) callback.current();
    seen.current = arrived;
  }, [arrived]);

  if (pending.length === 0) return null;
  return (
    <ul className={styles.incoming} aria-label="On their way here">
      {pending.slice(0, SHOWN).map(({ job, item }) => (
        <li key={`${job.id}:${item.from.sourceId}:${item.from.path}`} className={styles.item}>
          <span className={styles.icon}><FileIcon entry={{ name: item.name, kind: item.kind ?? "file" }} size={18} /></span>
          <span className={styles.name}>{item.name}</span>
          <span className={styles.progress}>
            {isBlocked(job, item)
              ? <Ring progress={1} tone="waiting" />
              : item.status === "copying" && <Ring progress={item.bytes > 0 ? item.done / item.bytes : 0} />}
            {progressText(job, item)}
          </span>
        </li>
      ))}
      {pending.length > SHOWN && <li className={styles.more}>and {formatCount(pending.length - SHOWN, "more item", "more items")}</li>}
    </ul>
  );
}
