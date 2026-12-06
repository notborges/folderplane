import type { ImageDetails } from "../api/images";
import { formatExact, formatNumber } from "./format";

const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

/** "Sony ILCE-7RM4", without repeating the maker when the model already names it. */
export function cameraName({ make, model }: ImageDetails): string | null {
  const maker = make ? tidyMaker(make) : "";
  if (!model) return maker || null;
  if (!maker || model.toLowerCase().startsWith(maker.toLowerCase())) return model;
  return `${maker} ${model}`;
}

// Makers write themselves as "NIKON CORPORATION" or "SONY"; show "Nikon" and "Sony".
function tidyMaker(make: string): string {
  const name = make.replace(/(\s+(corporation|corp\.?|co\.,? ?ltd\.?|imaging))+$/i, "").trim();
  return /^[A-Z]{4,}$/.test(name) ? name[0] + name.slice(1).toLowerCase() : name;
}

/** "1/125 s", "0.3 s" or "30 s", as cameras show shutter speeds. */
export function formatExposure(seconds: number): string {
  if (seconds >= 0.3) return `${decimal.format(seconds)} s`;
  return `1/${formatNumber(Math.round(1 / seconds))} s`;
}

export function formatAperture(fNumber: number): string {
  return `ƒ/${decimal.format(fNumber)}`;
}

export function formatFocalLength({ focalLength, focalLength35mm }: ImageDetails): string | null {
  if (!focalLength) return null;
  const actual = `${decimal.format(focalLength)} mm`;
  return focalLength35mm && Math.round(focalLength35mm) !== Math.round(focalLength) ? `${actual} (${focalLength35mm} mm equiv.)` : actual;
}

/** One line for the exposure triangle: "1/125 s · ƒ/1.8 · ISO 200". */
export function exposureSummary({ exposureTime, fNumber, iso }: ImageDetails): string | null {
  const parts = [exposureTime && formatExposure(exposureTime), fNumber && formatAperture(fNumber), iso && `ISO ${formatNumber(iso)}`].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * The camera's clock time, whatever zone the viewer is in: a photo taken at
 * 9 in the morning reads 9 in the morning.
 */
export function formatTaken(takenAt: string): string {
  return formatExact(takenAt.slice(0, 19));
}
