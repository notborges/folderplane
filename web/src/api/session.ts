let csrf = "";
let scope = new AbortController();
let generation = 0;
let cookieRequests: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();
let verification: ((retry: () => Promise<unknown>) => Promise<unknown>) | null = null;

export function setVerificationHandler(handler: typeof verification) {
  verification = handler;
}
export function requestVerification(retry: () => Promise<unknown>) {
  return verification?.(retry);
}

export function setCSRF(value: string) {
  csrf = value;
}
export function isCSRF(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

// Cookie responses must finish before another request can rotate the token,
// including requests from other tabs when Web Locks are available.
export function withSessionCookie<T>(signal: AbortSignal, action: () => Promise<T>): Promise<T> {
  const run = () => {
    signal.throwIfAborted();
    return typeof navigator !== "undefined" && navigator.locks
      ? navigator.locks.request("folderplane-session-cookie", { signal }, action)
      : action();
  };
  const result = cookieRequests.then(run, run);
  cookieRequests = result.catch(() => {});
  return result;
}
export function requestScope() {
  return { csrf, signal: scope.signal, generation };
}
export function currentGeneration() {
  return generation;
}
export function onSessionLost(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function invalidateSession() {
  scope.abort();
  scope = new AbortController();
  generation++;
  csrf = "";
  listeners.forEach((listener) => listener());
}
