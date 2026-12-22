/**
 * The Instagram queue: matches new YouTube videos to queued files and posts them.
 *
 * Matching and every change the user makes to a channel's files hold that channel's lock, and a
 * file is only ever claimed once per video. Posting (posting.ts) holds the item's own lock.
 */
import { createHash } from "node:crypto";
import { ServiceError } from "@/lib/service";
import type { Store } from "@/lib/store";
import { buildCaption } from "./caption";
import { matchFile } from "./match";
import { ITEM_LOCK_SECONDS, itemLock, ITEMS, postItem } from "./posting";
import {
  LIMITS,
  type InstagramAccount,
  type InstagramClient,
  type InstagramData,
  type InstagramLink,
  type NewItem,
  type QueueItem,
  type StoredItem,
  type UnmatchedVideo,
  type VideoRecord,
  type VideoSource,
  type YouTubeVideo,
} from "./types";

export type InstagramDeps = {
  store: Store;
  youtube: VideoSource;
  accounts(): Promise<InstagramAccount[]>;
  /** Throws InstagramError when the account has no working key. */
  getClient(accountId: string): Promise<InstagramClient>;
  refreshTokens(): Promise<void>;
  files: {
    /** Throws when the address is not one of our stored files. */
    check(url: string): Promise<{ url: string; size: number }>;
    remove(url: string): Promise<void>;
  };
  /** Asks YouTube's hub to start or stop sending a channel's new videos. */
  subscribe(channelId: string, mode: "subscribe" | "unsubscribe"): Promise<void>;
  setup: InstagramData["setup"];
  demo: boolean;
  now(): Date;
  sleep(ms: number): Promise<void>;
};

const LINKS = "ig:links";
const VIDEOS = "ig:videos";

const DAY = 86_400_000;
/** Older videos are never posted, however late they are noticed. */
const RECENT_MS = 7 * DAY;
/** Must stay longer than RECENT_MS, or a forgotten video could be handled again. */
const KEEP_MS = 30 * DAY;
const KEEP_FILE_MS = 60 * DAY;

const SWEEP_EVERY_SECONDS = 120;
const LOOK_AGAIN_MS = 20_000;
/** How long after a notice to keep looking for a video YouTube is still processing. */
const LOOK_FOR_MS = 120_000;

const channelLock = (id: string) => `ig:channel:${id}`;
const LOCK_TRIES = 20;
const LOCK_WAIT_MS = 250;

/** Leaves out everything that must not reach the browser. */
const toQueueItem = (i: StoredItem): QueueItem => ({
  id: i.id,
  channelId: i.channelId,
  fileName: i.fileName,
  size: i.size,
  duration: i.duration,
  title: i.title,
  addedAt: i.addedAt,
  status: i.status,
  videoId: i.videoId,
  videoTitle: i.videoTitle,
  username: i.username,
  permalink: i.permalink,
  postedAt: i.postedAt,
  error: i.error,
});

const toUnmatched = (v: VideoRecord): UnmatchedVideo => ({
  videoId: v.videoId,
  channelId: v.channelId,
  title: v.title,
  duration: v.duration,
  publishedAt: v.publishedAt,
  reason: v.reason ?? "no_match",
});

export function createInstagramService(deps: InstagramDeps) {
  const { store, youtube, now, sleep } = deps;

  const getItems = () => store.getRecords<StoredItem>(ITEMS);
  const getVideos = () => store.getRecords<VideoRecord>(VIDEOS);
  const age = (iso: string) => now().getTime() - Date.parse(iso);

  /** Runs one part of a background job; its failure is logged and the rest goes on. */
  async function attempt<T>(what: string, work: () => Promise<T>): Promise<T | null> {
    try {
      return await work();
    } catch (error) {
      console.error(`Instagram, ${what}:`, error);
      return null;
    }
  }

  async function withLock<T>(name: string, seconds: number, work: () => Promise<T>): Promise<T> {
    let owner = await store.lock(name, seconds);
    for (let tries = 1; !owner && tries < LOCK_TRIES; tries++) {
      await sleep(LOCK_WAIT_MS);
      owner = await store.lock(name, seconds);
    }
    if (!owner) throw new ServiceError(409, "Another change is still being saved. Try again in a moment.");
    try {
      return await work();
    } finally {
      await store.unlock(name, owner);
    }
  }

  const lockChannel = <T>(id: string, work: () => Promise<T>) => withLock(channelLock(id), 60, work);

  /** For changes to an item that posting might be working on. The item is read inside both locks. */
  async function changeItem(id: string, work: (item: StoredItem) => Promise<void>) {
    const missing = () => new ServiceError(404, "That file is no longer in the queue.");
    const channelId = (await getItems())[id]?.channelId;
    if (!channelId) throw missing();
    await lockChannel(channelId, async () => {
      const before = (await getItems())[id];
      if (!before) throw missing();
      if (before.status === "processing") throw new ServiceError(409, "This file is being posted right now.");
      await withLock(itemLock(id), ITEM_LOCK_SECONDS, async () => {
        const item = (await getItems())[id];
        if (!item) throw missing();
        await work(item);
      });
    });
  }

  /** Links whose channel is still on the dashboard. */
  async function activeLinks(): Promise<Map<string, InstagramLink>> {
    const [links, channels] = await Promise.all([store.getRecords<InstagramLink>(LINKS), store.listChannels()]);
    return new Map(channels.flatMap((c) => (links[c.id] ? [[c.id, links[c.id]] as const] : [])));
  }

  async function requireLink(channelId: string): Promise<InstagramLink> {
    const link = (await activeLinks()).get(channelId);
    if (!link) throw new ServiceError(409, "Choose an Instagram account for this channel first.");
    return link;
  }

  /** Hands a file to a video. The item is written before the record, see `recordIfClaimed`. */
  async function claim(item: StoredItem, video: VideoRecord, link: InstagramLink) {
    const claimed: StoredItem = {
      ...item,
      status: "processing",
      videoId: video.videoId,
      videoTitle: video.title,
      username: link.username,
      accountId: link.accountId,
      caption: video.caption,
    };
    await store.putRecord(ITEMS, item.id, claimed);
    await store.putRecord(VIDEOS, video.videoId, { ...video, state: "matched", reason: undefined });
  }

  /** Finishes the bookkeeping if an earlier run stopped halfway through `claim`. */
  async function recordIfClaimed(items: StoredItem[], video: VideoRecord): Promise<boolean> {
    if (!items.some((i) => i.videoId === video.videoId)) return false;
    await store.putRecord(VIDEOS, video.videoId, { ...video, state: "matched", reason: undefined });
    return true;
  }

  const waitingFor = (items: StoredItem[], channelId: string) =>
    items.filter((i) => i.channelId === channelId && i.status === "waiting");

  const isDue = (video: YouTubeVideo, link: InstagramLink) =>
    video.isPublic &&
    video.duration > 0 &&
    Date.parse(video.publishedAt) > Date.parse(link.linkedAt) &&
    age(video.publishedAt) < RECENT_MS;

  /** Decides once per video: give it the one file that fits, or put it up for the user to choose. */
  async function matchVideo(video: YouTubeVideo): Promise<void> {
    await lockChannel(video.channelId, async () => {
      const link = (await activeLinks()).get(video.channelId);
      if (!link || !isDue(video, link)) return;
      if ((await getVideos())[video.id]) return;

      const items = Object.values(await getItems());
      const record: VideoRecord = {
        videoId: video.id,
        channelId: video.channelId,
        title: video.title,
        duration: video.duration,
        publishedAt: video.publishedAt,
        state: "unmatched",
        caption: buildCaption(video.title, video.description),
        seenAt: now().toISOString(),
      };
      if (await recordIfClaimed(items, record)) return;

      const match = matchFile(waitingFor(items, video.channelId), video);
      if ("item" in match) await claim(match.item, record, link);
      else await store.putRecord(VIDEOS, video.id, { ...record, reason: match.reason });
    });
  }

  /** Oldest first, so an earlier video gets the first pick of the files. */
  async function matchAll(videos: YouTubeVideo[]) {
    const ordered = [...videos].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
    for (const video of ordered) await attempt(`matching ${video.id}`, () => matchVideo(video));
  }

  async function postMatched(deadline: number) {
    const due = Object.values(await getItems()).filter((i) => i.status === "processing");
    await Promise.all(due.map((i) => attempt(`posting ${i.id}`, () => postItem(deps, i.id, deadline))));
  }

  async function sweep(deadline: number) {
    const links = await activeLinks();
    const recent = await Promise.all(
      [...links.keys()].map((id) => attempt(`reading ${id}`, () => youtube.fetchRecentVideos(id))),
    );
    const seen = await getVideos();
    await matchAll(
      recent
        .flatMap((videos) => videos ?? [])
        .filter((v) => !seen[v.id] && links.has(v.channelId) && isDue(v, links.get(v.channelId)!)),
    );
    await postMatched(deadline);
  }

  async function cleanUp() {
    for (const item of Object.values(await getItems())) {
      const posted = item.status === "posted";
      const tooOld = posted
        ? age(item.postedAt ?? item.addedAt) > KEEP_MS
        : item.status !== "processing" && age(item.addedAt) > KEEP_FILE_MS;
      if (!tooOld && !(posted && item.url)) continue;
      await attempt(`cleaning up ${item.id}`, () =>
        changeItem(item.id, async (current) => {
          if (current.url) await deps.files.remove(current.url);
          if (tooOld) await store.deleteRecord(ITEMS, item.id);
          else await store.putRecord(ITEMS, item.id, { ...current, url: null });
        }),
      );
    }
    for (const video of Object.values(await getVideos())) {
      if (age(video.seenAt) > KEEP_MS) await store.deleteRecord(VIDEOS, video.videoId);
    }
  }

  const usedStorage = (items: StoredItem[]) => items.reduce((sum, i) => sum + (i.url ? i.size : 0), 0);

  async function getData(): Promise<InstagramData> {
    const [channels, accounts, links, items, videos] = await Promise.all([
      store.listChannels(),
      deps.accounts(),
      activeLinks(),
      getItems(),
      getVideos(),
    ]);
    const all = Object.values(items);
    return {
      setup: deps.setup,
      channels: channels.map(({ id, title, handle, thumbnail }) => ({ id, title, handle, thumbnail })),
      accounts,
      links: [...links.values()],
      items: all.sort((a, b) => b.addedAt.localeCompare(a.addedAt)).map(toQueueItem),
      unmatched: Object.values(videos)
        .filter((v) => v.state === "unmatched")
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
        .map(toUnmatched),
      storage: { used: usedStorage(all), limit: LIMITS.storageBytes },
      demo: deps.demo,
    };
  }

  return {
    getData,

    storageUsed: async () => usedStorage(Object.values(await getItems())),

    async setLink(channelId: string, accountId: string | null): Promise<void> {
      if (!(await store.listChannels()).some((c) => c.id === channelId)) {
        throw new ServiceError(404, "That channel is not on your dashboard.");
      }
      if (accountId === null) {
        await store.deleteRecord(LINKS, channelId);
      } else {
        const account = (await deps.accounts()).find((a) => a.id === accountId && a.username);
        if (!account) throw new ServiceError(404, "That Instagram account is not connected.");
        const current = (await store.getRecords<InstagramLink>(LINKS))[channelId];
        const link: InstagramLink = {
          channelId,
          accountId,
          username: account.username,
          linkedAt: current?.accountId === accountId ? current.linkedAt : now().toISOString(),
        };
        await store.putRecord(LINKS, channelId, link);
      }
      // Without notices, opening the page and the daily job still find new videos.
      await attempt(`notices for ${channelId}`, () =>
        deps.subscribe(channelId, accountId === null ? "unsubscribe" : "subscribe"),
      );
    },

    async addItem(input: NewItem): Promise<void> {
      await requireLink(input.channelId);
      if (!(input.duration >= LIMITS.minSeconds && input.duration <= LIMITS.maxSeconds)) {
        throw new ServiceError(400, "Reels must be between 3 seconds and 15 minutes long.");
      }
      const file = await deps.files.check(input.url).catch((error: unknown) => {
        console.error("Instagram, checking an uploaded file:", error);
        throw new ServiceError(400, "The uploaded file could not be found. Add it again.");
      });
      const item: StoredItem = {
        // From the address, so sending the same file twice adds it once.
        id: createHash("sha256").update(file.url).digest("hex").slice(0, 16),
        channelId: input.channelId,
        fileName: input.fileName.trim().slice(0, 200) || "video",
        size: file.size || input.size,
        duration: input.duration,
        title: input.title?.trim().slice(0, 200) || null,
        addedAt: now().toISOString(),
        status: "waiting",
        url: file.url,
      };
      await store.addRecord(ITEMS, item.id, item);
    },

    /** Removing a file whose post failed puts its video back up, so another can be chosen. */
    async deleteItem(id: string): Promise<void> {
      await changeItem(id, async (item) => {
        if (item.url) {
          await deps.files.remove(item.url).catch((error: unknown) => {
            console.error(`Instagram, deleting the file of ${id}:`, error);
            throw new ServiceError(502, "The file could not be deleted. Try again shortly.");
          });
        }
        const video = item.status === "failed" && item.videoId ? (await getVideos())[item.videoId] : undefined;
        await store.deleteRecord(ITEMS, id);
        if (video) {
          const others = waitingFor(Object.values(await getItems()), item.channelId);
          await store.putRecord(VIDEOS, video.videoId, {
            ...video,
            state: "unmatched",
            reason: others.length > 0 ? "no_match" : "no_files",
          });
        }
      });
    },

    /** Ready to post again afterwards; call `post`. */
    async retryItem(id: string): Promise<void> {
      await changeItem(id, async (item) => {
        if (item.status !== "failed") throw new ServiceError(409, "Only a file that was not posted can be retried.");
        if (!item.url) throw new ServiceError(409, "The video file is no longer stored. Add it again.");
        const link = await requireLink(item.channelId);
        const sameAccount = link.accountId === item.accountId;
        await store.putRecord(ITEMS, id, {
          ...item,
          status: "processing",
          error: undefined,
          attempts: 0,
          accountId: link.accountId,
          username: link.username,
          // Kept for the same account: it may turn out to be published already.
          containerId: sameAccount ? item.containerId : undefined,
        });
      });
    },

    /** The user's own match. Ready to post afterwards; call `post`. */
    async chooseFile(videoId: string, itemId: string): Promise<void> {
      const channelId = (await getVideos())[videoId]?.channelId;
      if (!channelId) throw new ServiceError(404, "That video is no longer listed.");
      await lockChannel(channelId, async () => {
        const [videos, items, link] = await Promise.all([getVideos(), getItems(), requireLink(channelId)]);
        const video = videos[videoId];
        const item = items[itemId];
        if (video?.state !== "unmatched" || (await recordIfClaimed(Object.values(items), video))) {
          throw new ServiceError(409, "This video already has a file.");
        }
        if (item?.channelId !== channelId || item.status !== "waiting") {
          throw new ServiceError(409, "That file is no longer available. Choose another.");
        }
        await claim(item, video, link);
      });
    },

    async skipVideo(videoId: string): Promise<void> {
      const channelId = (await getVideos())[videoId]?.channelId;
      if (!channelId) throw new ServiceError(404, "That video is no longer listed.");
      await lockChannel(channelId, async () => {
        const video = (await getVideos())[videoId];
        if (video?.state !== "unmatched") throw new ServiceError(409, "This video already has a file.");
        await store.putRecord(VIDEOS, videoId, { ...video, state: "ignored" });
      });
    },

    post: (itemId: string, deadline: number) =>
      attempt(`posting ${itemId}`, () => postItem(deps, itemId, deadline)),

    /** Whether the hub's question "did you ask for this?" should be answered with yes. */
    async wantsNotices(channelId: string, mode: string): Promise<boolean> {
      const linked = (await activeLinks()).has(channelId);
      return (mode === "subscribe" && linked) || (mode === "unsubscribe" && !linked);
    },

    /** New videos YouTube told us about. They can take a while to become readable. */
    async handleNotice(entries: { videoId: string; channelId: string }[], deadline: number): Promise<void> {
      const [links, seen] = await Promise.all([activeLinks(), getVideos()]);
      let pending = entries.filter((e) => links.has(e.channelId) && !seen[e.videoId]).map((e) => e.videoId);
      if (pending.length === 0) return;
      const giveUp = Math.min(now().getTime() + LOOK_FOR_MS, deadline);
      for (;;) {
        const videos = await attempt("reading new videos", () => youtube.fetchVideos(pending));
        const ready = (videos ?? []).filter((v) => v.duration > 0);
        await matchAll(ready);
        pending = pending.filter((id) => !ready.some((v) => v.id === id));
        if (pending.length === 0 || now().getTime() + LOOK_AGAIN_MS >= giveUp) break;
        await sleep(LOOK_AGAIN_MS);
      }
      await attempt("posting", () => postMatched(deadline));
    },

    /** Catches missed notices and unfinished posts. Page loads call it, so it limits itself. */
    async sweepIfDue(deadline: number): Promise<void> {
      if (await store.lock("ig:sweep", SWEEP_EVERY_SECONDS)) await attempt("checking", () => sweep(deadline));
    },

    async runDaily(deadline: number): Promise<void> {
      await attempt("renewing keys", deps.refreshTokens);
      // Notices stop after five days unless renewed.
      const links = await attempt("reading links", activeLinks);
      for (const id of links?.keys() ?? []) {
        await attempt(`notices for ${id}`, () => deps.subscribe(id, "subscribe"));
      }
      await attempt("cleaning up", cleanUp);
      await attempt("checking", () => sweep(deadline));
    },
  };
}

export type InstagramService = ReturnType<typeof createInstagramService>;
