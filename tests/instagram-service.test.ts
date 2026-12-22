import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInstagramService, type InstagramDeps } from "@/lib/instagram/service";
import {
  InstagramError,
  type ContainerStatus,
  type InstagramClient,
  type StoredItem,
  type VideoRecord,
  type YouTubeVideo,
} from "@/lib/instagram/types";
import { memoryStore } from "@/lib/store";

const A = "UCaaaaaaaaaaaaaaaaaaaaaa";
const B = "UCbbbbbbbbbbbbbbbbbbbbbb";
const START = Date.parse("2026-01-10T03:00:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const MB = 1024 * 1024;

type Container = { ready: number; published: boolean; status?: ContainerStatus; accountId: string; caption: string; url: string };

/** Stands in for Instagram: remembers containers and counts what became public. */
function fakeInstagram(now: () => number) {
  const containers = new Map<string, Container>();
  const posts: { accountId: string; url: string; caption: string }[] = [];
  const client = {
    me: vi.fn(async () => ({ id: "ig1", username: "one" })),
    createReel: vi.fn(async ({ accountId, videoUrl, caption }: { accountId: string; videoUrl: string; caption: string }) => {
      const id = `c${containers.size + 1}`;
      containers.set(id, { ready: now() + 12_000, published: false, accountId, caption, url: videoUrl });
      return id;
    }),
    containerStatus: vi.fn(async (id: string): Promise<ContainerStatus> => {
      const c = containers.get(id)!;
      if (c.published) return { code: "PUBLISHED" };
      return c.status ?? { code: now() >= c.ready ? "FINISHED" : "IN_PROGRESS" };
    }),
    publish: vi.fn(async ({ containerId }: { accountId: string; containerId: string }) => {
      const c = containers.get(containerId)!;
      c.published = true;
      posts.push({ accountId: c.accountId, url: c.url, caption: c.caption });
      return `m${posts.length}`;
    }),
    permalink: vi.fn(async (id: string): Promise<string | null> => `https://www.instagram.com/reel/${id}/`),
    refreshToken: vi.fn(async () => ({ token: "t", expiresIn: 1 })),
  } satisfies InstagramClient;
  return { client, containers, posts };
}

async function setup() {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  const now = () => Date.now();
  const pass = (ms: number) => void vi.setSystemTime(Date.now() + ms);
  const videos = new Map<string, YouTubeVideo>();
  const instagram = fakeInstagram(now);
  const stored = new Set<string>();
  const store = memoryStore();
  const deps = {
    store,
    youtube: {
      fetchVideos: vi.fn(async (ids: string[]) => ids.flatMap((id) => videos.get(id) ?? [])),
      fetchRecentVideos: vi.fn(async (id: string) => [...videos.values()].filter((v) => v.channelId === id).reverse()),
    },
    accounts: async () => [
      { id: "ig1", username: "one" },
      { id: "ig2", username: "two" },
      { id: "unknown:1", username: "", error: "Bad key." },
    ],
    getClient: vi.fn(async (_: string): Promise<InstagramClient> => instagram.client),
    refreshTokens: vi.fn(async () => {}),
    files: {
      check: vi.fn(async (url: string) => {
        if (!stored.has(url)) throw new Error("not ours");
        return { url, size: 10 * MB };
      }),
      remove: vi.fn(async (url: string) => void stored.delete(url)),
    },
    subscribe: vi.fn(async (_id: string, _mode: "subscribe" | "unsubscribe") => {}),
    setup: { accounts: true, storage: true },
    demo: false,
    now: () => new Date(),
    sleep: vi.fn(async (ms: number) => pass(ms)),
  } satisfies InstagramDeps;
  const service = createInstagramService(deps);

  for (const id of [A, B]) {
    await store.saveChannel({ id, title: `T${id[2]}`, handle: null, thumbnail: "t", addedAt: new Date(START).toISOString() });
  }
  await service.setLink(A, "ig1");
  pass(HOUR);

  let files = 0;
  return {
    ...instagram,
    deps,
    store,
    service,
    stored,
    videos,
    pass,
    deadline: () => now() + 4 * MIN,
    /** Queues a file and returns its id. */
    async queue(duration: number, title: string | null = null, channelId = A) {
      const url = `https://blob/instagram/${++files}.mp4`;
      stored.add(url);
      await service.addItem({ channelId, url, fileName: `${files}.mp4`, size: 1, duration, title });
      const items = await store.getRecords<StoredItem>("ig:items");
      return Object.values(items).find((i) => i.url === url)!.id;
    },
    publishVideo(id: string, duration: number, changes: Partial<YouTubeVideo> = {}) {
      videos.set(id, {
        id, channelId: A, title: `Video ${id}`, description: "About it", duration, isPublic: true,
        publishedAt: new Date().toISOString(), ...changes,
      });
    },
    notice: (...ids: string[]) =>
      service.handleNotice(ids.map((videoId) => ({ videoId, channelId: videos.get(videoId)?.channelId ?? A })), now() + 4 * MIN),
    item: async (id: string) => (await store.getRecords<StoredItem>("ig:items"))[id],
    video: async (id: string) => (await store.getRecords<VideoRecord>("ig:videos"))[id],
  };
}

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  t = await setup();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a new video", () => {
  it("is posted with its queued file, then the file is deleted", async () => {
    const id = await t.queue(60.4);
    const other = await t.queue(33);
    t.publishVideo("v1", 60);
    await t.notice("v1");

    expect(t.posts).toEqual([
      { accountId: "ig1", url: "https://blob/instagram/1.mp4", caption: expect.stringContaining("Video v1") },
    ]);
    expect(await t.item(id)).toMatchObject({
      status: "posted", videoId: "v1", username: "one", url: null,
      permalink: "https://www.instagram.com/reel/m1/", postedAt: expect.any(String),
    });
    expect([...t.stored]).toEqual(["https://blob/instagram/2.mp4"]);
    expect((await t.item(other)).status).toBe("waiting");
  });

  it("is posted once however often it is reported", async () => {
    await t.queue(60);
    await t.queue(60.2);
    t.publishVideo("v1", 60, { title: "Same" });
    await t.service.deleteItem(Object.values(await t.store.getRecords<StoredItem>("ig:items"))[1].id);
    await Promise.all([t.notice("v1", "v1"), t.notice("v1"), t.service.sweepIfDue(t.deadline())]);
    await t.queue(60);
    await t.notice("v1");
    t.pass(10 * MIN);
    await t.service.sweepIfDue(t.deadline());
    expect(t.posts).toHaveLength(1);
  });

  it("never shares one file with another video", async () => {
    await t.queue(60);
    t.publishVideo("v1", 60);
    t.publishVideo("v2", 60);
    await Promise.all([t.notice("v1"), t.notice("v2")]);
    expect(t.posts).toHaveLength(1);
    const states = [(await t.video("v1")).state, (await t.video("v2")).state].sort();
    expect(states).toEqual(["matched", "unmatched"]);
  });

  it.each([
    ["no_files", []],
    ["no_match", [45]],
    ["several", [60, 60.3]],
  ] as const)("without a clear file is put up for a decision: %s", async (reason, lengths) => {
    for (const length of lengths) await t.queue(length);
    t.publishVideo("v1", 60);
    await t.notice("v1");
    expect(t.posts).toEqual([]);
    expect((await t.service.getData()).unmatched).toMatchObject([{ videoId: "v1", reason }]);
  });

  it("does not use another channel's file", async () => {
    await t.service.setLink(B, "ig2");
    await t.queue(60, null, B);
    t.publishVideo("v1", 60);
    await t.notice("v1");
    expect(t.posts).toEqual([]);
  });

  it.each<[string, Partial<YouTubeVideo>]>([
    ["is not public", { isPublic: false }],
    ["is older than the link", { publishedAt: new Date(START - 1).toISOString() }],
    ["belongs to a channel without an account", { channelId: B }],
  ])("is left alone when it %s", async (_, changes) => {
    await t.queue(60);
    t.publishVideo("v1", 60, changes);
    await t.notice("v1");
    await t.service.sweepIfDue(t.deadline());
    expect(t.posts).toEqual([]);
    expect(await t.video("v1")).toBeUndefined();
  });

  it("is left alone when it is noticed over a week late", async () => {
    await t.queue(60);
    t.publishVideo("v1", 60);
    t.pass(8 * DAY);
    await t.service.sweepIfDue(t.deadline());
    expect(t.posts).toEqual([]);
  });

  it("is waited for while YouTube still processes it", async () => {
    await t.queue(60);
    t.publishVideo("v1", 0);
    t.deps.sleep.mockImplementationOnce(async (ms) => {
      t.pass(ms);
      t.publishVideo("v1", 60);
    });
    await t.notice("v1");
    expect(t.posts).toHaveLength(1);
  });

  it("stops being waited for after two minutes", async () => {
    await t.queue(60);
    t.publishVideo("v1", 0);
    await t.notice("v1");
    expect(t.deps.youtube.fetchVideos.mock.calls.length).toBeLessThanOrEqual(7);
    expect(await t.video("v1")).toBeUndefined();
  });

  it("is found without a notice", async () => {
    await t.queue(60);
    t.publishVideo("v1", 60);
    await t.service.sweepIfDue(t.deadline());
    expect(t.posts).toHaveLength(1);
    await t.service.sweepIfDue(t.deadline());
    expect(t.deps.youtube.fetchRecentVideos).toHaveBeenCalledTimes(1);
  });

  it("keeps its file when a run stopped between the two saves", async () => {
    const first = await t.queue(60);
    t.publishVideo("v1", 60);
    const put = t.store.putRecord.bind(t.store);
    t.store.putRecord = async (collection, id, value) => {
      if (collection === "ig:videos") throw new Error("database down");
      return put(collection, id, value);
    };
    await t.notice("v1");
    t.store.putRecord = put;
    const second = await t.queue(60);
    await t.notice("v1");
    expect(await t.video("v1")).toMatchObject({ state: "matched" });
    expect((await t.item(first)).status).toBe("posted");
    expect((await t.item(second)).status).toBe("waiting");
    expect(t.posts).toHaveLength(1);
  });
});

describe("posting", () => {
  const start = async () => {
    const id = await t.queue(60);
    t.publishVideo("v1", 60);
    return id;
  };

  it("continues later when time runs out, without starting over", async () => {
    const id = await start();
    await t.service.handleNotice([{ videoId: "v1", channelId: A }], START + HOUR + 6_000);
    expect(await t.item(id)).toMatchObject({ status: "processing", containerId: "c1" });
    t.pass(5 * MIN);
    await t.service.sweepIfDue(t.deadline());
    expect((await t.item(id)).status).toBe("posted");
    expect(t.client.createReel).toHaveBeenCalledTimes(1);
  });

  it("does not post again when Instagram published but its answer was lost", async () => {
    const id = await start();
    t.client.publish.mockImplementationOnce(async ({ containerId }) => {
      t.containers.get(containerId)!.published = true;
      throw new InstagramError("temporary", "No answer.");
    });
    await t.notice("v1");
    expect(t.client.publish).toHaveBeenCalledTimes(1);
    expect((await t.item(id)).status).toBe("posted");
  });

  it("does not post again when saving the result failed", async () => {
    const id = await start();
    const put = t.store.putRecord.bind(t.store);
    t.store.putRecord = async (collection, key, value) => {
      if ((value as StoredItem).status === "posted") throw new Error("database down");
      return put(collection, key, value);
    };
    await t.notice("v1");
    t.store.putRecord = put;
    expect((await t.item(id)).status).toBe("processing");
    t.pass(10 * MIN);
    await t.service.sweepIfDue(t.deadline());
    expect((await t.item(id)).status).toBe("posted");
    expect(t.client.publish).toHaveBeenCalledTimes(1);
  });

  it("counts as posted even when the link or the file deletion fails", async () => {
    const id = await start();
    t.client.permalink.mockRejectedValueOnce(new InstagramError("temporary", "Busy."));
    t.deps.files.remove.mockRejectedValueOnce(new Error("storage down"));
    await t.notice("v1");
    expect(await t.item(id)).toMatchObject({ status: "posted", url: expect.any(String) });
    await t.service.runDaily(t.deadline());
    expect((await t.item(id)).url).toBeNull();
    expect(t.stored.size).toBe(0);
  });

  it("gives up on temporary trouble after five attempts", async () => {
    const id = await start();
    t.client.createReel.mockRejectedValue(new InstagramError("temporary", "Busy."));
    await t.notice("v1");
    expect(t.client.createReel).toHaveBeenCalledTimes(5);
    expect(await t.item(id)).toMatchObject({ status: "failed", error: "Busy." });
  });

  it("fails at once when the key is bad or the video is refused", async () => {
    const id = await start();
    t.deps.getClient.mockRejectedValueOnce(new InstagramError("auth", "Key is dead."));
    await t.notice("v1");
    expect(await t.item(id)).toMatchObject({ status: "failed", error: "Key is dead." });

    t.client.containerStatus.mockResolvedValueOnce({ code: "ERROR", detail: "Bad codec." });
    await t.service.retryItem(id);
    await t.service.post(id, t.deadline());
    expect(await t.item(id)).toMatchObject({ status: "failed", error: expect.stringContaining("Bad codec.") });
    expect((await t.item(id)).containerId).toBeUndefined();
    expect(t.posts).toEqual([]);
  });

  it("prepares the video again when the first try expired", async () => {
    const id = await start();
    t.client.containerStatus.mockResolvedValueOnce({ code: "EXPIRED" });
    await t.notice("v1");
    expect(t.client.createReel).toHaveBeenCalledTimes(2);
    expect((await t.item(id)).status).toBe("posted");
  });

  it("stops waiting for a video stuck in preparation", async () => {
    const id = await start();
    t.client.containerStatus.mockResolvedValue({ code: "IN_PROGRESS" });
    await t.notice("v1");
    t.pass(2 * HOUR);
    await t.service.sweepIfDue(t.deadline());
    expect(await t.item(id)).toMatchObject({ status: "failed", error: expect.stringContaining("hour") });
  });

  it("uses the account chosen when it was matched", async () => {
    await start();
    await t.service.handleNotice([{ videoId: "v1", channelId: A }], START + HOUR + 6_000);
    await t.service.setLink(A, "ig2");
    t.pass(5 * MIN);
    await t.service.sweepIfDue(t.deadline());
    expect(t.posts).toMatchObject([{ accountId: "ig1" }]);
  });
});

describe("the user's changes", () => {
  const failed = async () => {
    const id = await t.queue(60);
    t.publishVideo("v1", 60);
    t.deps.getClient.mockRejectedValueOnce(new InstagramError("auth", "Key is dead."));
    await t.notice("v1");
    return id;
  };

  it("retry posts a failed file, to the account now chosen", async () => {
    const id = await failed();
    await t.service.setLink(A, "ig2");
    await t.service.retryItem(id);
    await expect(t.service.retryItem(id)).rejects.toMatchObject({ status: 409 });
    await t.service.post(id, t.deadline());
    expect(await t.item(id)).toMatchObject({ status: "posted", username: "two" });
    expect(t.posts).toMatchObject([{ accountId: "ig2" }]);
    await expect(t.service.retryItem(id)).rejects.toMatchObject({ status: 409 });
  });

  it("retry does not repeat a post that went through after all", async () => {
    const id = await t.queue(60);
    t.publishVideo("v1", 60);
    t.client.publish.mockImplementationOnce(async () => {
      throw new InstagramError("rejected", "Unknown.");
    });
    await t.notice("v1");
    expect((await t.item(id)).status).toBe("failed");
    t.containers.get("c1")!.published = true;
    await t.service.retryItem(id);
    await t.service.post(id, t.deadline());
    expect((await t.item(id)).status).toBe("posted");
    expect(t.client.publish).toHaveBeenCalledTimes(1);
  });

  it("choosing a file posts it for that video", async () => {
    const id = await t.queue(45);
    t.publishVideo("v1", 60);
    await t.notice("v1");
    await t.service.chooseFile("v1", id);
    await expect(t.service.chooseFile("v1", id)).rejects.toMatchObject({ status: 409 });
    await t.service.post(id, t.deadline());
    expect(t.posts).toHaveLength(1);
    expect((await t.service.getData()).unmatched).toEqual([]);
    await expect(t.service.chooseFile("nope", id)).rejects.toMatchObject({ status: 404 });
  });

  it("skipping a video settles it", async () => {
    t.publishVideo("v1", 60);
    await t.notice("v1");
    await t.service.skipVideo("v1");
    await t.queue(60);
    await t.notice("v1");
    expect(t.posts).toEqual([]);
    expect((await t.service.getData()).unmatched).toEqual([]);
  });

  it("removing a failed file frees its video for another", async () => {
    const id = await failed();
    await t.service.deleteItem(id);
    expect(t.stored.size).toBe(0);
    expect((await t.service.getData()).unmatched).toMatchObject([{ videoId: "v1", reason: "no_files" }]);
    const next = await t.queue(60);
    await t.service.chooseFile("v1", next);
    await t.service.post(next, t.deadline());
    expect(t.posts).toHaveLength(1);
  });

  it("removing is refused while posting, and undone when storage fails", async () => {
    const id = await t.queue(60);
    t.deps.files.remove.mockRejectedValueOnce(new Error("storage down"));
    await expect(t.service.deleteItem(id)).rejects.toMatchObject({ status: 502 });
    t.publishVideo("v1", 60);
    await t.service.handleNotice([{ videoId: "v1", channelId: A }], START + HOUR + 6_000);
    await expect(t.service.deleteItem(id)).rejects.toMatchObject({ status: 409 });
    await expect(t.service.deleteItem("nope")).rejects.toMatchObject({ status: 404 });
  });

  it("adding checks the channel, the length and the file, and works once", async () => {
    const url = "https://blob/instagram/x.mp4";
    const file = { channelId: A, url, fileName: " x.mp4 ", size: 1, duration: 60, title: "  " };
    await expect(t.service.addItem(file)).rejects.toMatchObject({ status: 400 });
    t.stored.add(url);
    await expect(t.service.addItem({ ...file, channelId: B })).rejects.toMatchObject({ status: 409 });
    for (const duration of [2, 901, NaN]) {
      await expect(t.service.addItem({ ...file, duration })).rejects.toMatchObject({ status: 400 });
    }
    await t.service.addItem(file);
    await t.service.addItem(file);
    const data = await t.service.getData();
    expect(data.items).toMatchObject([{ fileName: "x.mp4", title: null, size: 10 * MB }]);
    expect(data.storage.used).toBe(10 * MB);
    expect(await t.service.storageUsed()).toBe(10 * MB);
  });

  it("choosing an account asks for notices and keeps its start when unchanged", async () => {
    const { linkedAt } = (await t.service.getData()).links[0];
    await t.service.setLink(A, "ig1");
    expect((await t.service.getData()).links[0].linkedAt).toBe(linkedAt);
    await t.service.setLink(A, "ig2");
    expect((await t.service.getData()).links[0].linkedAt > linkedAt).toBe(true);
    await expect(t.service.setLink(A, "nope")).rejects.toMatchObject({ status: 404 });
    await expect(t.service.setLink(A, "unknown:1")).rejects.toMatchObject({ status: 404 });
    await expect(t.service.setLink("UCx", "ig1")).rejects.toMatchObject({ status: 404 });

    expect(await t.service.wantsNotices(A, "subscribe")).toBe(true);
    expect(await t.service.wantsNotices(A, "unsubscribe")).toBe(false);
    t.deps.subscribe.mockRejectedValueOnce(new Error("hub down"));
    await t.service.setLink(A, null);
    expect(t.deps.subscribe).toHaveBeenLastCalledWith(A, "unsubscribe");
    expect(await t.service.wantsNotices(A, "subscribe")).toBe(false);
    expect(await t.service.wantsNotices(A, "unsubscribe")).toBe(true);
    expect((await t.service.getData()).links).toEqual([]);
  });

  it("the browser never sees where files are or what is sent", async () => {
    const id = await failed();
    expect(await t.item(id)).toHaveProperty("url");
    const [item] = (await t.service.getData()).items;
    for (const key of ["url", "accountId", "caption", "containerId", "containerAt", "attempts"]) {
      expect(item).not.toHaveProperty(key);
    }
  });
});

describe("the daily run", () => {
  it("renews keys and notices, and clears what is old", async () => {
    const posted = await t.queue(60);
    const waiting = await t.queue(45);
    t.publishVideo("v1", 60);
    await t.notice("v1");
    t.deps.subscribe.mockClear();

    t.pass(31 * DAY);
    await t.service.runDaily(t.deadline());
    expect(t.deps.refreshTokens).toHaveBeenCalledTimes(1);
    expect(t.deps.subscribe.mock.calls).toEqual([[A, "subscribe"]]);
    expect(await t.item(posted)).toBeUndefined();
    expect(await t.video("v1")).toBeUndefined();
    expect((await t.item(waiting)).status).toBe("waiting");

    t.pass(30 * DAY);
    await t.service.runDaily(t.deadline());
    expect(await t.item(waiting)).toBeUndefined();
    expect(t.stored.size).toBe(0);
    expect(t.posts).toHaveLength(1);
  });

  it("carries on when one part fails", async () => {
    await t.queue(60);
    t.publishVideo("v1", 60);
    t.deps.refreshTokens.mockRejectedValueOnce(new Error("down"));
    t.deps.subscribe.mockRejectedValueOnce(new Error("down"));
    await t.service.runDaily(t.deadline());
    expect(t.posts).toHaveLength(1);
  });
});
