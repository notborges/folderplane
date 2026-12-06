/** Loads and decodes a grid of video frames before notifying its viewers. */
export class PreviewSheet {
  sheet: HTMLImageElement | null = null;
  private loading = false;
  private failed = false;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly url: string, private readonly columns: number, private readonly rows = 1) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  load() {
    if (this.sheet || this.loading || this.failed) return;
    this.loading = true;
    const image = new Image();
    image.src = this.url;
    image.decode().then(
      () => {
        this.sheet = image;
        this.listeners.forEach(listener => listener());
      },
      // Keep the fallback thumbnail when the server cannot decode this video.
      () => { this.failed = true; },
    ).finally(() => { this.loading = false; });
  }

  /** Width over height of one frame. */
  get ratio(): number {
    if (!this.sheet) return Number.NaN;
    return (this.sheet.naturalWidth / this.columns) / (this.sheet.naturalHeight / this.rows);
  }

  release() {
    this.sheet = null;
  }
}
