import { describe, expect, it } from "vitest";
import type { Video } from "@/lib/types";
import { orderVideos } from "@/lib/videos";

const videos = [30, 5, 80, 5, 60, 10, 70].map(
  (views, i): Video => ({
    id: `v${i}`, title: `v${i}`, thumbnail: "", publishedAt: `2026-01-1${i}T00:00:00Z`, views, likes: null,
  }),
);
const ids = (list: Video[]) => list.map((v) => v.id).join(" ");

describe("orderVideos", () => {
  it("lists every video by date, either way round", () => {
    expect(ids(orderVideos(videos, "latest"))).toBe("v6 v5 v4 v3 v2 v1 v0");
    expect(ids(orderVideos(videos, "older"))).toBe("v0 v1 v2 v3 v4 v5 v6");
  });

  it("keeps the five most viewed", () => {
    expect(ids(orderVideos(videos, "popular"))).toBe("v2 v6 v4 v0 v5");
  });

  it("leaves the list it was given alone", () => {
    orderVideos(videos, "popular");
    expect(ids(videos)).toBe("v0 v1 v2 v3 v4 v5 v6");
  });
});
