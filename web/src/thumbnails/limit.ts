/**
 * Runs at most `concurrency` tasks at once. Previews are generated in the
 * browser from full files, so a folder of videos or PDFs must not open every
 * connection at the same time and starve the listing requests behind them.
 */
export function createLimit(concurrency: number) {
  let active = 0;
  const waiting: Array<() => void> = [];

  function release() {
    active -= 1;
    waiting.shift()?.();
  }

  return function run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        if (signal?.aborted) {
          reject(signal.reason);
          waiting.shift()?.();
          return;
        }
        active += 1;
        task().then(resolve, reject).finally(release);
      };
      if (active < concurrency) start();
      else waiting.push(start);
    });
  };
}
