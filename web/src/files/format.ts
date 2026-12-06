const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const integer = new Intl.NumberFormat();
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const shortDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "short" });
const exactDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

const SIZE_UNITS = ["KB", "MB", "GB", "TB", "PB"] as const;

/** Decimal units, matching what macOS Finder reports. */
export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${integer.format(bytes)} ${bytes === 1 ? "byte" : "bytes"}`;
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < SIZE_UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${decimal.format(value)} ${SIZE_UNITS[unit]}`;
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Relative within a week ("3 hours ago"), a calendar date beyond that. */
export function formatModified(timestamp: string, now: number): string {
  const time = Date.parse(timestamp);
  if (!Number.isFinite(time)) return "—";
  const seconds = Math.round((time - now) / 1000);
  const distance = Math.abs(seconds);
  if (distance < MINUTE) return "Just now";
  if (distance < HOUR) return relative.format(Math.round(seconds / MINUTE), "minute");
  if (distance < DAY) return relative.format(Math.round(seconds / HOUR), "hour");
  if (distance < 7 * DAY) return relative.format(Math.round(seconds / DAY), "day");
  return shortDate.format(time);
}

/** The date and time, compact enough for a list column: "2 Dec 2026, 14:02". */
export function formatExact(timestamp: string): string {
  const time = Date.parse(timestamp);
  return Number.isFinite(time) ? exactDate.format(time) : "—";
}

export function formatTimestamp(timestamp: string): string {
  const time = Date.parse(timestamp);
  return Number.isFinite(time) ? fullDate.format(time) : "Unknown date";
}

export function formatNumber(value: number): string {
  return integer.format(value);
}

export function formatCount(count: number, singular: string, plural: string): string {
  return `${integer.format(count)} ${count === 1 ? singular : plural}`;
}

/** Quote one item's name; use a count for a selection. */
export function describeItems(entries: readonly { name: string }[]): string {
  return entries.length === 1 ? `“${entries[0]!.name}”` : formatCount(entries.length, "item", "items");
}
