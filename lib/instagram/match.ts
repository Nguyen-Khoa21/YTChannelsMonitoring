import type { StoredItem, UnmatchedVideo } from "./types";

/**
 * YouTube reports whole seconds, rounded either way: 60.4 s fits both 60 and 61.
 * The slack covers a file that is a hair past a whole second.
 */
export function durationFits(fileSeconds: number, youtubeSeconds: number): boolean {
  return youtubeSeconds >= Math.floor(fileSeconds - 0.05) && youtubeSeconds <= Math.ceil(fileSeconds + 0.05);
}

/** Ignores case, spacing and trailing hashtags. */
export function normalizeTitle(title: string): string {
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(\s+#\S+)+\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Picks the one file that clearly belongs to a video, from the channel's waiting files. */
export function matchFile(
  waiting: StoredItem[],
  video: { title: string; duration: number },
): { item: StoredItem } | { reason: UnmatchedVideo["reason"] } {
  if (waiting.length === 0) return { reason: "no_files" };
  const title = normalizeTitle(video.title);
  // A file with a title is only ever for that title.
  const fits = waiting.filter(
    (i) => durationFits(i.duration, video.duration) && (!i.title || normalizeTitle(i.title) === title),
  );
  const named = fits.filter((i) => i.title);
  const candidates = named.length > 0 ? named : fits;
  if (candidates.length === 0) return { reason: "no_match" };
  return candidates.length === 1 ? { item: candidates[0] } : { reason: "several" };
}
