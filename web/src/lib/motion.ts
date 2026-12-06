// Animations run from script (FLIP, Web Animations) read their timing from
// the same tokens as the stylesheets, so motion is tuned in one place.

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** A duration token in milliseconds, e.g. motionDuration("--duration-spring"). */
export function motionDuration(name: string, fallback: number): number {
  const value = token(name);
  const amount = parseFloat(value);
  if (Number.isNaN(amount)) return fallback;
  return value.endsWith("ms") ? amount : amount * 1000;
}

/** An easing token, e.g. motionEasing("--ease-spring"). */
export function motionEasing(name: string, fallback = "ease-out"): string {
  return token(name) || fallback;
}
