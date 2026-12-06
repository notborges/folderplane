import { useEffect, useRef, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import { cancelJob, dismissJob, isFinished, type Job } from "../api/jobs";
import { errorMessage } from "../api/http";
import { formatCount, formatModified, formatSize } from "../files/format";
import { baseName, folderName } from "../files/paths";
import { Button, IconButton } from "../ui/Button";
import chrome from "../ui/chrome.module.css";
import { Icon } from "../ui/Icon";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { isDuplicate, removeJobs, upsertJob, useJobs } from "./jobsStore";
import { Ring } from "./Ring";
import styles from "./Transfers.module.css";

/** How long a finished operation keeps the dock button showing. */
const RECENT_MS = 8000;

function count(job: Job): string {
  return job.items.length === 1 ? `“${baseName(job.items[0]!.from.path)}”` : `${job.items.length} items`;
}

function destination(job: Job, sourceName: (id: string) => string): string {
  const item = job.items[0];
  return item ? folderName(item.to.path, sourceName(item.to.sourceId)) : "";
}

/** Items that arrived, including moved ones whose original had to stay. */
function landed(job: Job): Job["items"] {
  return job.items.filter(item => item.status === "done" || item.status === "kept");
}

/** Items done, skipped or otherwise settled, for progress when there are no bytes to count. */
function settled(job: Job): number {
  return job.items.filter(item => item.status !== "pending" && item.status !== "copying").length;
}

function fraction(jobs: readonly Job[]): number {
  const total = jobs.reduce((sum, job) => sum + job.bytesTotal, 0);
  if (total > 0) return jobs.reduce((sum, job) => sum + job.bytesDone, 0) / total;
  const items = jobs.reduce((sum, job) => sum + job.items.length, 0);
  return items > 0 ? jobs.reduce((sum, job) => sum + settled(job), 0) / items : 0;
}

function hasProblems(job: Job): boolean {
  return job.state === "failed" || job.items.some(item => item.status === "failed" || item.status === "kept");
}

function formatRemaining(seconds: number): string {
  if (seconds < 50) return "less than a minute left";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} min left`;
  return `about ${Math.floor(minutes / 60)} h ${minutes % 60} min left`;
}

/**
 * The dock's Transfers button and its tray. The button appears while a copy
 * or move runs, for a few seconds after one finishes, and until problems
 * have been looked at; the tray lists every operation the server keeps.
 */
export function Transfers({ trayHost }: { trayHost: HTMLElement | null }) {
  const jobs = useJobs();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [acknowledged, setAcknowledged] = useState<ReadonlySet<string>>(new Set());
  const buttonRef = useRef<HTMLButtonElement>(null);
  const trayRef = useRef<HTMLDivElement>(null);

  const active = jobs.filter(job => !isFinished(job));
  const recent = jobs.filter(job => isFinished(job) && landed(job).length > 0 && job.finishedAt !== null && now - Date.parse(job.finishedAt) < RECENT_MS);
  const troubled = jobs.filter(job => isFinished(job) && hasProblems(job) && !acknowledged.has(job.id));

  // Tick while something finished recently, so the button can go when it's old news.
  useEffect(() => {
    if (recent.length === 0 && active.length === 0) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [recent.length, active.length]);

  useEffect(() => {
    if (!open) return;
    setAcknowledged(new Set(jobs.filter(isFinished).map(job => job.id)));
    const close = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!buttonRef.current?.contains(target) && !trayRef.current?.contains(target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", escape);
    };
  }, [open, jobs]);

  if (active.length === 0 && recent.length === 0 && troubled.length === 0 && !open) return null;
  return (
    <>
      <span className={chrome.divider} />
      <DockButton ref={buttonRef} active={active} recent={recent} troubled={troubled} open={open} onToggle={() => setOpen(value => !value)} />
      {open && trayHost && createPortal(<Tray ref={trayRef} jobs={jobs} now={now} />, trayHost)}
    </>
  );
}

function DockButton({ ref, active, recent, troubled, open, onToggle }: {
  ref: Ref<HTMLButtonElement>;
  active: readonly Job[];
  recent: readonly Job[];
  troubled: readonly Job[];
  open: boolean;
  onToggle: () => void;
}) {
  const waiting = active.some(job => job.state === "waiting");
  let content;
  if (active.length > 0) {
    const label = active.length === 1 ? `${active[0]!.action === "copy" ? "Copying" : "Moving"} ${active[0]!.items.length === 1 ? "1 item" : `${active[0]!.items.length} items`}` : `${active.length} transfers`;
    content = (
      <>
        <Ring progress={fraction(active)} tone={waiting ? "waiting" : undefined} />
        {label}
        <span className={styles.detail}>{waiting ? "Waiting" : `${Math.floor(fraction(active) * 100)}%`}</span>
        {waiting && <i className={styles.dot} />}
      </>
    );
  } else if (troubled.length > 0) {
    const failed = troubled.reduce((sum, job) => sum + (job.state === "failed" ? job.items.length : job.items.filter(item => item.status === "failed").length), 0);
    content = (
      <>
        <i className={styles.dot} data-tone="danger" />
        {failed > 0 ? `${failed === 1 ? "1 item" : `${failed} items`} failed` : "Originals kept"}
      </>
    );
  } else if (recent[0]) {
    const job = recent[0];
    const arrived = landed(job).length;
    content = (
      <>
        <span className={styles.check}><Icon name="check" size="xs" /></span>
        {job.action === "copy" ? "Copied" : "Moved"} {formatCount(arrived, "item", "items")}
      </>
    );
  }
  // Nothing to report: only here to close the tray it opened.
  content ??= "Transfers";
  return (
    <button
      ref={ref}
      type="button"
      className={styles.button}
      aria-expanded={open}
      aria-haspopup="dialog"
      // Keep the keyboard where it was: a click shouldn't leave a focus ring here.
      onMouseDown={event => event.preventDefault()}
      onClick={onToggle}
    >
      {content}
    </button>
  );
}

function Tray({ ref, jobs, now }: { ref: Ref<HTMLDivElement>; jobs: readonly Job[]; now: number }) {
  const finished = jobs.filter(isFinished);
  const workspace = useWorkspace();
  const clear = () => {
    const ids = finished.map(job => job.id);
    removeJobs(ids);
    ids.forEach(id => void dismissJob(id).catch(() => undefined));
  };
  return (
    <div ref={ref} className={styles.tray} role="dialog" aria-label="Transfers" onMouseDown={event => event.preventDefault()}>
      <header className={styles.header}>
        <h3 className={styles.heading}>Transfers</h3>
        {finished.length > 0 && <Button variant="ghost" size="small" onClick={clear}>Clear finished</Button>}
      </header>
      {jobs.length === 0 && <p className={styles.empty}>Nothing is being copied or moved.</p>}
      <div className={styles.list}>
        {jobs.map(job => <JobRow key={job.id} job={job} now={now} sourceName={workspace.sourceName} />)}
      </div>
    </div>
  );
}

function JobRow({ job, now, sourceName }: { job: Job; now: number; sourceName: (id: string) => string }) {
  const { files, notify, openFolder } = useWorkspace();
  const into = destination(job, sourceName);
  const copying = job.action === "copy";
  const cancel = () => cancelJob(job.id).then(upsertJob, error => notify(errorMessage(error, "Couldn't cancel it."), { tone: "warning" }));
  const dismiss = () => {
    removeJobs([job.id]);
    void dismissJob(job.id).catch(() => undefined);
  };

  if (!isFinished(job)) {
    const current = job.current >= 0 ? job.items[job.current] : undefined;
    const waiting = job.state === "waiting" && job.conflict;
    const from = job.items[0] ? sourceName(job.items[0].from.sourceId) : "";
    const bytes = job.bytesTotal > 0;
    const remaining = job.rate > 0 && bytes ? (job.bytesTotal - job.bytesDone) / job.rate : null;
    const details = job.state === "queued" ? "Waiting for another transfer to finish"
      : waiting ? `${settled(job)} of ${job.items.length} items · waiting for you`
        : bytes ? [`${formatSize(job.bytesDone)} of ${formatSize(job.bytesTotal)}`, job.rate > 0 ? `${formatSize(job.rate)}/s` : null, remaining !== null ? formatRemaining(remaining) : null].filter(Boolean).join(" · ")
          : `${settled(job)} of ${job.items.length} items`;
    return (
      <div className={styles.job} data-waiting={waiting ? "" : undefined}>
        <span className={styles.icon}><Icon name={copying ? "copy" : "moveTo"} size="sm" /></span>
        <div className={styles.text}>
          <div className={styles.title}>{copying ? "Copying" : "Moving"} {count(job)} to {into}</div>
          {waiting
            ? <div className={styles.warning}><i className={styles.dot} />“{baseName(job.items[job.conflict!.item]!.from.path)}” is already there</div>
            : <div className={styles.subtitle}>From {from}{current ? ` · ${baseName(current.from.path)}` : ""}</div>}
          <div className={styles.bar} data-tone={waiting ? "waiting" : undefined}>
            <i style={{ width: `${Math.round(fraction([job]) * 100)}%` }} />
          </div>
          <div className={styles.subtitle}>{details}</div>
        </div>
        <div className={styles.actions}>
          {waiting
            ? <Button size="small" onClick={() => files.resolveJob(job)}>Choose…</Button>
            : <IconButton icon="close" label="Cancel" size="small" onClick={() => void cancel()} />}
        </div>
      </div>
    );
  }

  const arrived = landed(job);
  const failed = job.items.filter(item => item.status === "failed");
  const verb = copying ? "Copied" : "Moved";
  let icon = <span className={styles.icon} data-tone="success"><Icon name="check" size="sm" /></span>;
  let title = isDuplicate(job) ? `Duplicated ${count(job)}` : `${verb} ${count(job)} to ${into}`;
  let subtitle = [formatSize(arrived.reduce((sum, item) => sum + item.bytes, 0)), job.finishedAt ? formatModified(job.finishedAt, now) : null].filter(Boolean).join(" · ");
  if (job.state === "failed") {
    icon = <span className={styles.icon} data-tone="danger"><Icon name="alert" size="sm" /></span>;
    title = `Couldn't ${job.action} ${count(job)} to ${into}`;
    subtitle = job.space
      ? `Not enough space on ${sourceName(job.space.sourceId)}: needs ${formatSize(job.space.need)}, ${formatSize(job.space.free)} free`
      : job.error?.message ?? "";
  } else if (job.state === "cancelled") {
    icon = <span className={styles.icon}><Icon name="close" size="sm" /></span>;
    title = `Cancelled ${copying ? "copying" : "moving"} ${count(job)}`;
    subtitle = `${arrived.length} of ${job.items.length} finished`;
  } else if (arrived.length === 0 && failed.length === 0) {
    icon = <span className={styles.icon}><Icon name="minus" size="sm" /></span>;
    title = `Skipped ${count(job)}`;
    subtitle = `Already in ${into}`;
  } else if (failed.length > 0 || arrived.length < job.items.length) {
    icon = <span className={styles.icon} data-tone={failed.length > 0 ? "danger" : undefined}><Icon name={failed.length > 0 ? "alert" : "check"} size="sm" /></span>;
    title = `${verb} ${arrived.length} of ${job.items.length} items to ${into}`;
    subtitle = failed[0]?.error?.message ?? `${job.items.length - arrived.length} skipped`;
  }
  const first = arrived[0];
  const canRetry = job.state === "failed" || failed.length > 0;
  return (
    <div className={styles.job}>
      {icon}
      <div className={styles.text}>
        <div className={styles.title}>{title}</div>
        <div className={styles.subtitle}>{subtitle}</div>
        <div className={styles.links}>
          {first && <Button variant="ghost" size="small" className={styles.link} onClick={() => openFolder(first.to.sourceId, first.to.path)}>Show</Button>}
          {files.canUndoJob(job.id) && <Button variant="ghost" size="small" className={styles.link} onClick={() => files.undoJob(job.id)}>Undo</Button>}
          {canRetry && <Button variant="ghost" size="small" className={styles.link} onClick={() => void files.retryJob(job)}>Try again</Button>}
        </div>
      </div>
      <div className={styles.actions}>
        <IconButton icon="close" label="Remove from list" size="small" onClick={dismiss} />
      </div>
    </div>
  );
}
