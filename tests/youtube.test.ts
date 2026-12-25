import { describe, expect, it, vi } from "vitest";
import { createYouTube, parseChannelInput, parseDuration, YouTubeError } from "@/lib/youtube";

const ID = "UC1234567890abcdefghi_-A";

function fakeYouTube(handler: (resource: string, params: URLSearchParams) => unknown) {
  const mock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = new URL(String(input));
    const result = handler(url.pathname.split("/").at(-1)!, url.searchParams);
    return result instanceof Response ? result : Response.json(result);
  });
  return { mock, client: createYouTube("SECRET", mock as unknown as typeof fetch) };
}

const channelItem = (id: string, statistics = {}) => ({
  id,
  snippet: { title: `T ${id}`, customUrl: "@name", thumbnails: { default: { url: "d" }, medium: { url: "m" } } },
  statistics: { viewCount: "100", subscriberCount: "12", hiddenSubscriberCount: false, videoCount: "3", ...statistics },
  contentDetails: { relatedPlaylists: { uploads: "UUx" } },
});

describe("parseChannelInput", () => {
  it.each([
    ["@MyChannel", "handle", "MyChannel"],
    ["  MyChannel ", "handle", "MyChannel"],
    ["@my.chan-nel_1", "handle", "my.chan-nel_1"],
    ["@kênhcủatôi", "handle", "kênhcủatôi"],
    ["myyoutube", "handle", "myyoutube"],
    [ID, "id", ID],
    ["https://www.youtube.com/@MyChannel", "handle", "MyChannel"],
    ["youtube.com/@MyChannel/shorts", "handle", "MyChannel"],
    ["m.youtube.com/@MyChannel?si=abc", "handle", "MyChannel"],
    ["https://www.youtube.com/@k%C3%AAnh", "handle", "kênh"],
    [`http://youtube.com/channel/${ID}/videos`, "id", ID],
    [`https://studio.youtube.com/channel/${ID}/analytics`, "id", ID],
    ["https://www.youtube.com/user/OldName", "username", "OldName"],
    ["https://www.youtube.com/c/Custom", "custom", "Custom"],
    ["https://www.youtube.com/Custom", "custom", "Custom"],
  ])("reads %s", (input, kind, value) => {
    expect(parseChannelInput(input)).toEqual({ kind, value });
  });

  it.each([
    "https://www.youtube.com/watch?v=abc",
    "https://youtu.be/abc",
    "youtube.com/shorts/abc",
    "https://www.youtube.com/playlist?list=PL1",
  ])("explains that %s is not a channel", (input) => {
    expect(() => parseChannelInput(input)).toThrow(/video or playlist/);
  });

  it.each(["", "   ", "@", "my channel", "https://example.com/@x", "youtube.com", "https://youtube.com/channel/nope", "https://youtube.com/%E0%A4%A", "https://youtube.com.evil.com/@x", "x".repeat(400)])(
    "rejects %j",
    (input) => {
      expect(() => parseChannelInput(input)).toThrow(/@handle/);
    },
  );
});

describe("channels", () => {
  it("sends the key in a header, never in the address", async () => {
    const { client, mock } = fakeYouTube(() => ({ items: [channelItem(ID)] }));
    await client.resolveChannel({ kind: "handle", value: "name" });
    const [url, init] = mock.mock.calls[0];
    expect(String(url)).not.toContain("SECRET");
    expect(new URL(String(url)).searchParams.get("forHandle")).toBe("@name");
    expect(new Headers(init?.headers).get("x-goog-api-key")).toBe("SECRET");
  });

  it("tries a custom link as a handle, then as a username", async () => {
    const { client } = fakeYouTube((_, p) => (p.has("forUsername") ? { items: [channelItem(ID)] } : {}));
    expect((await client.resolveChannel({ kind: "custom", value: "Old" })).id).toBe(ID);
  });

  it("says when nothing is found", async () => {
    const { client } = fakeYouTube(() => ({}));
    await expect(client.resolveChannel({ kind: "handle", value: "x" })).rejects.toMatchObject({
      kind: "not_found",
      status: 404,
    });
  });

  it("asks for at most 50 channels at a time", async () => {
    const sizes: number[] = [];
    const { client } = fakeYouTube((_, p) => {
      const ids = p.get("id")!.split(",");
      sizes.push(ids.length);
      return { items: ids.map((id) => channelItem(id)) };
    });
    const found = await client.fetchChannels(Array.from({ length: 120 }, (_, i) => `c${i}`));
    expect(sizes).toEqual([50, 50, 20]);
    expect(found.size).toBe(120);
  });

  it("reports hidden subscribers as null, not zero", async () => {
    const { client } = fakeYouTube(() => ({
      items: [channelItem(ID, { hiddenSubscriberCount: true, subscriberCount: "0" })],
    }));
    expect((await client.fetchChannels([ID])).get(ID)).toMatchObject({ subs: null, views: 100, thumbnail: "m" });
  });
});

describe("uploads", () => {
  function library(total: number, likeCount: (i: number) => string | undefined) {
    return fakeYouTube((resource, p) => {
      if (resource === "playlistItems") {
        const start = Number(p.get("pageToken") ?? 0);
        const end = Math.min(start + 50, total);
        return {
          items: Array.from({ length: end - start }, (_, i) => ({ contentDetails: { videoId: `v${start + i}` } })),
          nextPageToken: end < total ? String(end) : undefined,
        };
      }
      return {
        items: p.get("id")!.split(",").map((id) => {
          const i = Number(id.slice(1));
          return {
            id,
            snippet: { title: id, publishedAt: new Date(Date.UTC(2026, 0, 1) - i * 3.6e6).toISOString() },
            statistics: { viewCount: "5", likeCount: likeCount(i) },
          };
        }),
      };
    });
  }

  it("adds up views and likes across pages and keeps every video, newest first", async () => {
    const { client } = library(120, (i) => (i === 0 ? undefined : "2"));
    const result = await client.fetchUploads("UU");
    expect(result).toMatchObject({ views: 600, likes: 238, partial: false });
    expect(result.videos.map((v) => v.id)).toEqual(Array.from({ length: 120 }, (_, i) => `v${i}`));
    expect(result.videos[0].likes).toBeNull();
  });

  it("stops at 1000 videos and says the total is partial", async () => {
    const { client, mock } = library(1500, () => "1");
    expect(await client.fetchUploads("UU")).toMatchObject({ likes: 1000, partial: true });
    expect(mock).toHaveBeenCalledTimes(40);
  });

  it("is not partial at exactly 1000", async () => {
    expect((await library(1000, () => "1").client.fetchUploads("UU")).partial).toBe(false);
  });

  it("treats a missing or empty uploads playlist as no videos", async () => {
    const none = { views: 0, likes: 0, partial: false, videos: [] };
    const missing = fakeYouTube(() =>
      Response.json({ error: { errors: [{ reason: "playlistNotFound" }] } }, { status: 404 }),
    );
    expect(await missing.client.fetchUploads("UU")).toEqual(none);
    expect(await missing.client.fetchUploads(null)).toEqual(none);
    expect(await fakeYouTube(() => ({ items: [] })).client.fetchUploads("UU")).toEqual(none);
  });
});

describe("errors", () => {
  const failWith = (status: number, error: unknown) =>
    fakeYouTube(() => Response.json({ error }, { status })).client.fetchChannels([ID]);

  it.each([
    [403, { errors: [{ reason: "quotaExceeded" }] }, "quota", /daily request limit/],
    [429, {}, "quota", /limiting/],
    [400, { message: "API key not valid.", details: [{ reason: "API_KEY_INVALID" }] }, "bad_key", /YOUTUBE_API_KEY/],
    [403, { errors: [{ reason: "accessNotConfigured" }] }, "bad_key", /not turned on/],
    [403, { details: [{ reason: "API_KEY_HTTP_REFERRER_BLOCKED" }] }, "bad_key", /restrictions/],
    [500, {}, "unavailable", /500/],
  ])("explains %i %j", async (status, error, kind, message) => {
    const failure = await failWith(status, error).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(YouTubeError);
    expect(failure).toMatchObject({ kind, message: expect.stringMatching(message) });
  });

  it("handles a dropped connection and a non-JSON reply without leaking details", async () => {
    const down = createYouTube("SECRET", (async () => {
      throw new Error("connect SECRET");
    }) as unknown as typeof fetch);
    await expect(down.fetchChannels([ID])).rejects.toThrow("Could not reach YouTube. Try again shortly.");
    await expect(fakeYouTube(() => new Response("<html>")).client.fetchChannels([ID])).rejects.toMatchObject({
      kind: "unavailable",
    });
  });
});

describe("parseDuration", () => {
  it.each([
    ["PT30S", 30],
    ["PT1M30S", 90],
    ["PT1H", 3600],
    ["P1DT2H3M4S", 86400 + 7200 + 180 + 4],
    ["P0D", 0],
    ["PT0S", 0],
    ["PT1M", 60],
    ["", 0],
    ["garbage", 0],
    [undefined, 0],
  ] as [string | undefined, number][])("parses %s -> %i", (iso, expected) => {
    expect(parseDuration(iso)).toBe(expected);
  });
});

describe("fetchVideos", () => {
  function videoItem(id: string, privacyStatus = "public", lbc = "none") {
    return {
      id,
      snippet: { title: `T ${id}`, channelId: "UCx", publishedAt: "2026-01-01T00:00:00Z", description: "d", liveBroadcastContent: lbc },
      contentDetails: { duration: "PT45S" },
      status: { privacyStatus },
    };
  }

  it("filters out non-public videos", async () => {
    const { client } = fakeYouTube((resource, p) => {
      if (resource === "videos") {
        const ids = p.get("id")!.split(",");
        return { items: ids.map((id) => videoItem(id, id === "v2" ? "private" : "public")) };
      }
      return {};
    });
    const result = await client.fetchVideos(["v1", "v2", "v3"]);
    expect(result.map((v) => v.id)).toEqual(["v1", "v3"]);
  });

  it("filters out live/upcoming broadcasts", async () => {
    const { client } = fakeYouTube(() => ({
      items: [videoItem("v1", "public", "live"), videoItem("v2", "public", "none")],
    }));
    const result = await client.fetchVideos(["v1", "v2"]);
    expect(result.map((v) => v.id)).toEqual(["v2"]);
  });

  it("parses duration and sets fields", async () => {
    const { client } = fakeYouTube(() => ({ items: [videoItem("v1")] }));
    const [v] = await client.fetchVideos(["v1"]);
    expect(v).toMatchObject({ id: "v1", duration: 45, isPublic: true, channelId: "UCx" });
  });

  it("returns empty array for empty input", async () => {
    const { client } = fakeYouTube(() => ({}));
    expect(await client.fetchVideos([])).toEqual([]);
  });
});

describe("fetchRecentVideos", () => {
  const CH = "UCaaaaaaaaaaaaaaaaaaaaaa";

  it("uses the UU playlist and fetches videos", async () => {
    const { client, mock } = fakeYouTube((resource, p) => {
      if (resource === "playlistItems") {
        expect(p.get("playlistId")).toBe(`UU${CH.slice(2)}`);
        expect(p.get("maxResults")).toBe("10");
        return { items: [{ contentDetails: { videoId: "v1" } }] };
      }
      if (resource === "videos") {
        return {
          items: [{
            id: "v1",
            snippet: { title: "T", channelId: CH, publishedAt: "2026-01-01T00:00:00Z", description: "d", liveBroadcastContent: "none" },
            contentDetails: { duration: "PT30S" },
            status: { privacyStatus: "public" },
          }],
        };
      }
      return {};
    });
    const result = await client.fetchRecentVideos(CH);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: "v1", duration: 30 });
    void mock;
  });

  it("returns empty array when playlist is not found", async () => {
    const { client } = fakeYouTube((resource) => {
      if (resource === "playlistItems") {
        return Response.json({ error: { errors: [{ reason: "playlistNotFound" }] } }, { status: 404 });
      }
      return {};
    });
    expect(await client.fetchRecentVideos(CH)).toEqual([]);
  });
});
