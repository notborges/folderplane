import { useSyncExternalStore } from "react";
import { isFinished, listJobs, type Job } from "../api/jobs";
import { parentPath } from "../files/paths";

// The server's copy and move operations, shared by the dock, the tray and
// folder frames. Polled about once a second while any is active (the server
// keeps the truth, so a reload or another tab sees the same list), and not
// at all when none is.

const ACTIVE_POLL_MS = 1000;
const HIDDEN_POLL_MS = 5000;

let jobs: readonly Job[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let polling = false;
const listeners = new Set<() => void>();
const changeListeners = new Set<(job: Job, previous: Job | undefined) => void>();

function publish(next: readonly Job[]) {
  const before = new Map(jobs.map(job => [job.id, job]));
  jobs = next;
  listeners.forEach(listener => listener());
  for (const job of next) {
    const previous = before.get(job.id);
    if (!previous || previous.state !== job.state || previous.conflict?.id !== job.conflict?.id) {
      changeListeners.forEach(listener => listener(job, previous));
    }
  }
}

function schedule() {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (!jobs.some(job => !isFinished(job))) return;
  timer = setTimeout(() => void refreshJobs(), document.hidden ? HIDDEN_POLL_MS : ACTIVE_POLL_MS);
}

/** Fetches the list now, then keeps polling while anything is active. */
export async function refreshJobs(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    publish(await listJobs());
  } catch {
    // Offline for a moment: keep what's shown and try again on the next tick.
  } finally {
    polling = false;
    schedule();
  }
}

/** Puts a job the server just returned into the list, without waiting for the next poll. */
export function upsertJob(job: Job): void {
  const index = jobs.findIndex(other => other.id === job.id);
  publish(index < 0 ? [job, ...jobs] : jobs.map(other => (other.id === job.id ? job : other)));
  schedule();
}

export function removeJobs(ids: readonly string[]): void {
  publish(jobs.filter(job => !ids.includes(job.id)));
}

/** Calls back when a job appears, changes state, or reaches a new conflict. */
export function onJobChange(listener: (job: Job, previous: Job | undefined) => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useJobs(): readonly Job[] {
  return useSyncExternalStore(subscribe, () => jobs);
}

/** Whether a job copies items beside themselves, which reads better as duplicating. */
export function isDuplicate(job: Job): boolean {
  return job.action === "copy" && job.items.every(item => item.from.sourceId === item.to.sourceId && parentPath(item.from.path) === item.to.path);
}

export function getJob(id: string): Job | undefined {
  return jobs.find(job => job.id === id);
}
