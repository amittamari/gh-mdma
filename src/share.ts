import { diffArrays } from "diff";

/** How much of a file changed, from 0 to 1, by its lines with text. */
export function changedShare(base: string | null, head: string | null): number {
  if (base === null || head === null) return 1;
  const [before, after] = [base, head].map((source) =>
    source.split("\n").filter((line) => line.trim()),
  ) as [string[], string[]];
  let removed = 0;
  let added = 0;
  for (const part of diffArrays(before, after)) {
    if (part.removed) removed += part.count;
    if (part.added) added += part.count;
  }
  // An edited line is both removed and added, and counts once.
  return Math.max(removed, added) / Math.max(1, before.length, after.length);
}
