/** A small least-recently-used map for generated previews. */
export class PreviewCache<T> {
  private readonly entries = new Map<string, T>();

  constructor(private readonly capacity: number, private readonly evict?: (value: T) => void) {}

  get(key: string): T | undefined {
    const value = this.entries.get(key);
    if (value !== undefined) {
      this.entries.delete(key);
      this.entries.set(key, value);
    }
    return value;
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  set(key: string, value: T): void {
    this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.capacity) {
      const [oldest, evicted] = this.entries.entries().next().value as [string, T];
      this.entries.delete(oldest);
      this.evict?.(evicted);
    }
  }
}
