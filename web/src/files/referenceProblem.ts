import type { Listing } from "./listingStore";

/**
 * Why a folder or file on the board can't be shown. A missing item can be
 * located again; an offline source usually comes back by itself.
 */
export type ReferenceProblem = "missing" | "offline" | "disabled" | "unknownSource";

/** A short label for the problem, for objects too zoomed out for the full message. */
export const PROBLEM_LABELS: Record<ReferenceProblem, string> = {
  missing: "Not found",
  offline: "Source offline",
  disabled: "Source turned off",
  unknownSource: "Source not found",
};

/** The problem behind a failed listing, or null for errors that aren't about the reference itself. */
export function listingProblem(listing: Listing): ReferenceProblem | null {
  if (listing.status !== "error") return null;
  switch (listing.errorCode) {
    case "not_found":
    case "not_directory":
      return "missing";
    case "source_unavailable":
      return "offline";
    case "source_disabled":
      return "disabled";
    case "source_not_found":
      return "unknownSource";
    default:
      return null;
  }
}
