/** The Instagram page on sample data: real queue code, simulated accounts and storage. */
import { demoDeps } from "@/lib/demo";
import type { Store } from "@/lib/store";
import { buildCaption } from "./caption";
import { createDemoInstagram } from "./demo-client";
import type { InstagramDeps } from "./service";
import {
  InstagramError,
  type InstagramLink,
  type StoredItem,
  type VideoRecord,
  type VideoSource,
  type YouTubeVideo,
} from "./types";

const HOUR = 3_600_000;
const MB = 1024 * 1024;
const USERNAMES = ["sample.stick.stories", "sample.pixel.lab"];

const clients = USERNAMES.map(createDemoInstagram);

async function seed(store: Store, youtube: VideoSource) {
  const start = Date.now();
  const ago = (hours: number) => new Date(start - hours * HOUR).toISOString();
  const [sticks, pixels] = await store.listChannels();

  const link = async (channelId: string, index: number): Promise<InstagramLink> => {
    const [{ id: accountId, username }] = await clients[index].accounts();
    const made = { channelId, accountId, username, linkedAt: ago(5 * 24) };
    await store.putRecord("ig:links", channelId, made);
    return made;
  };
  const record = (video: YouTubeVideo, state: Pick<VideoRecord, "state" | "reason">) =>
    store.putRecord("ig:videos", video.id, {
      videoId: video.id,
      channelId: video.channelId,
      title: video.title,
      duration: video.duration,
      publishedAt: video.publishedAt,
      caption: buildCaption(video.title, video.description),
      seenAt: video.publishedAt,
      ...state,
    } satisfies VideoRecord);
  const add = (item: StoredItem) => store.putRecord("ig:items", item.id, item);
  const matched = (video: YouTubeVideo, { accountId, username }: InstagramLink) => ({
    channelId: video.channelId,
    duration: video.duration - 0.1,
    title: null,
    addedAt: new Date(Date.parse(video.publishedAt) - HOUR).toISOString(),
    videoId: video.id,
    videoTitle: video.title,
    accountId,
    username,
    caption: buildCaption(video.title, video.description),
  });

  const sticksLink = await link(sticks.id, 0);
  const [newest, posted] = await youtube.fetchRecentVideos(sticks.id);
  await record(newest, { state: "unmatched", reason: "no_match" });
  await record(posted, { state: "matched" });
  await add({
    ...matched(posted, sticksLink),
    id: "sample-posted",
    fileName: "bridge-race-final.mp4",
    size: 31 * MB,
    status: "posted",
    postedAt: posted.publishedAt,
    permalink: "https://www.instagram.com/",
    url: null,
  });
  await add({
    id: "sample-waiting",
    channelId: sticks.id,
    fileName: "sample-river-v2.mp4",
    size: 42 * MB,
    duration: newest.duration + 4.3,
    title: null,
    addedAt: ago(3),
    status: "waiting",
    url: "demo:sample-river-v2.mp4",
  });

  const pixelsLink = await link(pixels.id, 1);
  const [failed, older] = await youtube.fetchRecentVideos(pixels.id);
  await record(failed, { state: "matched" });
  await record(older, { state: "ignored" });
  await add({
    ...matched(failed, pixelsLink),
    id: "sample-failed",
    fileName: "sample-dash.mp4",
    size: 27 * MB,
    status: "failed",
    error: "Instagram is busy right now. Try again shortly.",
    url: "demo:sample-dash.mp4",
  });
}

async function start(): Promise<InstagramDeps> {
  const { store, youtube } = demoDeps();
  await seed(store, youtube);
  const accounts = (await Promise.all(clients.map((client) => client.accounts()))).flat();
  return {
    store,
    youtube,
    accounts: async () => accounts,
    getClient: async (accountId) => {
      const client = clients[accounts.findIndex((a) => a.id === accountId)];
      if (!client) throw new InstagramError("auth", "That sample account does not exist.");
      return client;
    },
    refreshTokens: async () => {},
    files: {
      check: async (url) => {
        if (!url.startsWith("demo:")) throw new Error("Not a sample file.");
        return { url, size: 0 };
      },
      remove: async () => {},
    },
    subscribe: async () => {},
    setup: { accounts: true, storage: true },
    demo: true,
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

const shared = globalThis as typeof globalThis & { __ytdInstagramDemo?: Promise<InstagramDeps> };

export const instagramDemoDeps = () => (shared.__ytdInstagramDemo ??= start());
