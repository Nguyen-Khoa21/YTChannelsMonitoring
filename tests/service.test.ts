import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDemo, roundSubs } from "@/lib/demo";
import { createService } from "@/lib/service";
import { memoryStore, type Store } from "@/lib/store";
import { createYouTube, YouTubeError, type LiveChannel, type Uploads } from "@/lib/youtube";

const A = "UCaaaaaaaaaaaaaaaaaaaaaa";
const B = "UCbbbbbbbbbbbbbbbbbbbbbb";
const MIN = 60_000;

const live = (id: string, n: number): LiveChannel => ({
  id, title: `T${id[2]}`, handle: "@h", thumbnail: "t", uploadsPlaylist: `UU${id.slice(2)}`,
  subs: n, views: n * 10, videoCount: 3,
});

function setup() {
  let clock = Date.parse("2026-01-10T03:00:00Z");
  const channels = new Map([[A, live(A, 10)], [B, live(B, 100)]]);
  const youtube = {
    resolveChannel: vi.fn(async ({ value }: { value: string }) => channels.get(value)!),
    fetchChannels: vi.fn(async (ids: string[]) => new Map(ids.flatMap((id) => {
      const found = channels.get(id);
      return found ? [[id, found] as const] : [];
    }))),
    fetchUploads: vi.fn(async (_: string | null): Promise<Uploads> => ({ views: 0, likes: 7, partial: false, videos: [] })),
    fetchVideos: async () => [],
    fetchRecentVideos: async () => [],
  };
  const store: Store = memoryStore();
  const service = createService({ store, youtube, demo: false, now: () => new Date(clock) });
  return { youtube, store, service, channels, pass: (ms: number) => void (clock += ms) };
}

const down = new YouTubeError("unavailable", "Could not reach YouTube.");

describe("service", () => {
  it("saves starting numbers when a channel is added", async () => {
    const { service, store } = setup();
    expect(await service.addChannel(A)).toMatchObject({ id: A, addedAt: "2026-01-10T03:00:00.000Z" });
    const counts = { subs: 10, views: 100, likes: 7 };
    expect((await store.getHistory([A]))[A]).toEqual([{ date: "2026-01-10", first: counts, last: counts }]);
    await expect(service.addChannel(A)).rejects.toMatchObject({ status: 409 });
  });

  it("reuses live numbers for 55 seconds and likes for 10 minutes", async () => {
    const { service, youtube, pass, channels } = setup();
    await service.addChannel(A);
    await service.getDashboard();
    pass(50_000);
    await service.getDashboard();
    expect(youtube.fetchChannels).toHaveBeenCalledTimes(1);

    channels.set(A, live(A, 12));
    pass(10_000);
    const data = await service.getDashboard();
    expect(data.channels[0]).toMatchObject({
      counts: { subs: 12, views: 120, likes: 7 },
      history: [{ first: { subs: 10 }, last: { subs: 12 } }],
    });
    expect(youtube.fetchUploads).toHaveBeenCalledTimes(1);

    pass(10 * MIN);
    await service.getDashboard();
    expect(youtube.fetchUploads).toHaveBeenCalledTimes(2);
  });

  it("adds up video views while YouTube's channel total lags behind", async () => {
    const { service, youtube, channels, pass } = setup();
    channels.set(A, { ...live(A, 4), views: 0 });
    youtube.fetchUploads.mockResolvedValue({ views: 1176, likes: 36, partial: false, videos: [] });
    await service.addChannel(A);
    expect((await service.getDashboard()).channels[0]).toMatchObject({
      counts: { views: 1176 },
      history: [{ first: { views: 1176 }, last: { views: 1176 } }],
    });

    // A partial catch-up must not pull the number down.
    channels.set(A, { ...live(A, 4), views: 900 });
    pass(MIN);
    expect((await service.getDashboard()).channels[0].counts.views).toBe(1176);

    // Once ahead (it also counts removed videos), the channel total is used.
    channels.set(A, { ...live(A, 4), views: 1300 });
    pass(MIN);
    expect((await service.getDashboard()).channels[0].counts.views).toBe(1300);
  });

  it("shows adds and removals at once", async () => {
    const { service } = setup();
    expect((await service.getDashboard()).channels).toEqual([]);
    await service.addChannel(A);
    expect((await service.getDashboard()).channels.map((c) => c.id)).toEqual([A]);
    await service.addChannel(B);
    expect((await service.getDashboard()).channels.map((c) => c.id)).toEqual([A, B]);
    await service.removeChannel(A);
    expect((await service.getDashboard()).channels.map((c) => c.id)).toEqual([B]);
    await expect(service.removeChannel(A)).rejects.toMatchObject({ status: 404 });
  });

  it("serves the last numbers when YouTube is down, then recovers", async () => {
    const { service, youtube, pass, store } = setup();
    await service.addChannel(A);
    const before = await service.getDashboard();
    pass(MIN);
    youtube.fetchChannels.mockRejectedValueOnce(down);
    const data = await service.getDashboard();
    expect(data.updatedAt).toBe(before.updatedAt);
    expect(data.channels[0]).toMatchObject({ counts: { subs: 10, views: 100, likes: 7 }, videoCount: 3, error: down.message });
    expect((await store.getHistory([A]))[A]).toHaveLength(1);
    expect((await service.getDashboard()).channels[0].error).toBeUndefined();
  });

  it("does not record anything new on the next day while YouTube is down", async () => {
    const { service, youtube, pass, store } = setup();
    await service.addChannel(A);
    pass(24 * 60 * MIN);
    youtube.fetchChannels.mockRejectedValue(down);
    await service.getDashboard();
    await expect(service.saveDailySnapshots()).rejects.toMatchObject({ status: 502 });
    expect((await store.getHistory([A]))[A].map((s) => s.date)).toEqual(["2026-01-10"]);
  });

  it("keeps one channel's failed likes from affecting another", async () => {
    const { service, youtube, pass } = setup();
    await service.addChannel(A);
    await service.addChannel(B);
    await service.getDashboard();
    pass(11 * MIN);
    youtube.fetchUploads.mockImplementation(async (id) => {
      if (id?.includes("aaa")) throw down;
      return { views: 0, likes: 9, partial: false, videos: [] };
    });
    const [a, b] = (await service.getDashboard()).channels;
    expect(a).toMatchObject({ counts: { likes: 7 }, error: expect.stringContaining("Likes") });
    expect(b.counts.likes).toBe(9);
    expect(b.error).toBeUndefined();
  });

  it("never saves unknown likes as a baseline", async () => {
    const { service, youtube, pass, store } = setup();
    youtube.fetchUploads.mockRejectedValue(down);
    await service.addChannel(A);
    const [stat] = (await service.getDashboard()).channels;
    expect(stat).toMatchObject({ counts: { subs: 10, likes: null }, history: [] });
    expect((await store.getHistory([A]))[A]).toEqual([]);

    youtube.fetchUploads.mockResolvedValue({ views: 0, likes: 50, partial: false, videos: [] });
    pass(MIN);
    expect((await service.getDashboard()).channels[0].history[0].first.likes).toBe(50);
  });

  it("flags a channel YouTube no longer lists", async () => {
    const { service, channels, pass } = setup();
    await service.addChannel(A);
    await service.addChannel(B);
    await service.getDashboard();
    channels.delete(A);
    pass(MIN);
    const [a, b] = (await service.getDashboard()).channels;
    expect(a).toMatchObject({ counts: { subs: 10 }, error: expect.stringMatching(/no longer/) });
    expect(b.error).toBeUndefined();
  });

  it("reads everything fresh for the daily save", async () => {
    const { service, channels, youtube, store, pass } = setup();
    await service.addChannel(A);
    await service.addChannel(B);
    await service.getDashboard();
    channels.set(A, live(A, 20));
    youtube.fetchUploads.mockResolvedValue({ views: 0, likes: 8, partial: false, videos: [] });
    pass(1000);
    expect(await service.saveDailySnapshots()).toBe(2);
    expect((await store.getHistory([A]))[A][0]).toMatchObject({ first: { subs: 10, likes: 7 }, last: { subs: 20, likes: 8 } });
  });

  it("does not hide storage failures", async () => {
    const { service, store } = setup();
    await service.addChannel(A);
    vi.spyOn(store, "getHistory").mockRejectedValue(new Error("redis down"));
    await expect(service.getDashboard()).rejects.toThrow("redis down");
  });
});

describe("sample data", () => {
  it("runs the real code with three seeded channels that keep growing", async () => {
    let clock = Date.parse("2026-01-10T03:00:00Z");
    const now = () => new Date(clock);
    const demo = createDemo(now(), now);
    const store = memoryStore();
    await demo.seed(store);
    const service = createService({ store, youtube: createYouTube("demo", demo.fetch), demo: true, now });

    const before = await service.getDashboard();
    expect(before.demo).toBe(true);
    expect(before.channels).toHaveLength(3);
    for (const c of before.channels) {
      expect(c.title).toMatch(/^Sample/);
      expect(c.history).toHaveLength(41);
      expect(c.videos).toHaveLength(c.videoCount);
      const views = c.history.map((s) => s.last.views);
      expect(views).toEqual([...views].sort((x, y) => x - y));
      expect(c.counts.likes).toBeGreaterThan(0);
    }

    clock += 30 * MIN;
    const after = await service.getDashboard();
    expect(after.channels[1].counts.views).toBeGreaterThan(before.channels[1].counts.views);

    await service.addChannel("https://youtube.com/@Anything");
    expect((await service.getDashboard()).channels[3]).toMatchObject({ handle: "@anything", history: [{}] });
    await expect(service.addChannel("@missing")).rejects.toMatchObject({ status: 404 });
  });

  it("rounds subscribers the way YouTube does", () => {
    expect([0, 7, 999, 1234, 123456].map(roundSubs)).toEqual([0, 7, 999, 1230, 123000]);
  });
});

describe("setup", () => {
  beforeEach(() => vi.stubEnv("YOUTUBE_API_KEY", ""));
  afterEach(() => vi.unstubAllEnvs());

  it("asks for a key on Vercel instead of showing sample data", async () => {
    vi.stubEnv("VERCEL", "1");
    const { getDashboard } = await import("@/lib/service");
    await expect(getDashboard()).rejects.toThrow(/YOUTUBE_API_KEY/);
  });
});
