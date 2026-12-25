import type { Video } from "./types";

export type VideoOrder = "latest" | "older" | "popular";

export const VIDEO_ORDERS: { key: VideoOrder; label: string }[] = [
  { key: "latest", label: "Latest" },
  { key: "older", label: "Older" },
  { key: "popular", label: "Most popular" },
];

export const MOST_POPULAR = 5;

/** Every video by date, or only the most viewed ones. */
export function orderVideos(videos: Video[], order: VideoOrder): Video[] {
  const newest = [...videos].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  if (order === "latest") return newest;
  if (order === "older") return newest.reverse();
  return newest.sort((a, b) => b.views - a.views).slice(0, MOST_POPULAR);
}
