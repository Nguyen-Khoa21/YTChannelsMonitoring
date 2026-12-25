import { demoDeps } from "./demo";
import { getStore, SetupError, type Store } from "./store";
import { todayDate } from "./time";
import type { Channel, ChannelStats, Counts, DashboardData, Snapshot } from "./types";
import {
  createYouTube,
  parseChannelInput,
  YouTubeError,
  type LiveChannel,
  type Uploads,
  type YouTubeClient,
} from "./youtube";

const LIVE_MS = 55_000;
const UPLOADS_MS = 10 * 60_000;
/** Old readings stay around this long to fall back on when YouTube fails. */
const KEEP_SECONDS = 30 * 24 * 60 * 60;

const DASHBOARD_KEY = "dashboard";
const uploadsKey = (id: string) => `uploads:v3:${id}`;

export type Deps = {
  store: Store;
  youtube: YouTubeClient;
  demo: boolean;
  now?: () => Date;
};

export class ServiceError extends Error {
  readonly expose = true;
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ServiceError";
  }
}

type UploadsReading = Uploads & { at: string };

const messageOf = (error: unknown) =>
  error instanceof YouTubeError ? error.message : "Could not read YouTube. Try again shortly.";

const sameCounts = (a: Counts, b: Counts) =>
  a.subs === b.subs && a.views === b.views && a.likes === b.likes;

export function createService({ store, youtube, demo, now = () => new Date() }: Deps) {
  const isFresh = (iso: string, maxAge: number) => {
    const age = now().getTime() - Date.parse(iso);
    return age >= 0 && age < maxAge;
  };

  async function readUploads(live: LiveChannel, force: boolean) {
    const saved = await store.getCache<UploadsReading>(uploadsKey(live.id));
    if (saved && !force && isFresh(saved.at, UPLOADS_MS)) return { reading: saved };
    try {
      const reading: UploadsReading = {
        at: now().toISOString(),
        ...(await youtube.fetchUploads(live.uploadsPlaylist)),
      };
      await store.setCache(uploadsKey(live.id), reading, KEEP_SECONDS);
      return { reading };
    } catch (error) {
      if (!(error instanceof YouTubeError)) throw error;
      return { reading: saved, error: `Likes and videos may be out of date. ${error.message}` };
    }
  }

  /** Older saved numbers, for when YouTube gives us nothing new. */
  function saved(
    channel: Channel,
    history: Snapshot[],
    previous: ChannelStats | undefined,
    error: string,
  ): ChannelStats {
    return {
      ...channel,
      ...(previous && {
        title: previous.title,
        handle: previous.handle,
        thumbnail: previous.thumbnail,
      }),
      counts: history.at(-1)?.last ?? previous?.counts ?? { subs: null, views: 0, likes: null },
      videoCount: previous?.videoCount ?? 0,
      videos: previous?.videos ?? [],
      history,
      likesUpdatedAt: previous?.likesUpdatedAt ?? null,
      likesPartial: previous?.likesPartial ?? false,
      error,
    };
  }

  async function current(
    channel: Channel,
    live: LiveChannel,
    history: Snapshot[],
    today: string,
    force: boolean,
  ): Promise<ChannelStats> {
    const { reading, error } = await readUploads(live, force);
    const counts: Counts = {
      subs: live.subs,
      // YouTube's channel total trails its video counts, and can sit at 0 on a new channel.
      views: Math.max(live.views, reading?.views ?? history.at(-1)?.last.views ?? 0),
      likes: reading?.likes ?? history.at(-1)?.last.likes ?? null,
    };

    let days = history;
    // Unknown likes would become a gap or a false baseline, so that reading is not saved.
    if (counts.likes !== null) {
      const latest = history.at(-1);
      const todays = latest?.date === today ? latest : undefined;
      if (!todays || !sameCounts(todays.last, counts)) {
        await store.recordSnapshot(channel.id, today, counts);
      }
      days = [
        ...(todays ? history.slice(0, -1) : history),
        { date: today, first: todays?.first ?? counts, last: counts },
      ];
    }

    return {
      id: channel.id,
      addedAt: channel.addedAt,
      title: live.title,
      handle: live.handle,
      thumbnail: live.thumbnail,
      counts,
      videoCount: live.videoCount,
      videos: reading?.videos ?? [],
      history: days,
      likesUpdatedAt: reading?.at ?? null,
      likesPartial: reading?.partial ?? false,
      ...(error && { error }),
    };
  }

  async function read(force: boolean): Promise<{ data: DashboardData; saved: number }> {
    const today = todayDate(now());
    const [channels, cached] = await Promise.all([
      store.listChannels(),
      store.getCache<DashboardData>(DASHBOARD_KEY),
    ]);

    // Matching the channel list too means an add or remove shows at once.
    const upToDate =
      cached &&
      cached.today === today &&
      isFresh(cached.updatedAt, LIVE_MS) &&
      cached.channels.length === channels.length &&
      cached.channels.every((c, i) => c.id === channels[i].id);
    if (upToDate && !force) return { data: cached, saved: 0 };

    const updatedAt = now().toISOString();
    if (channels.length === 0) return { data: { channels: [], today, updatedAt, demo }, saved: 0 };

    const ids = channels.map((c) => c.id);
    const previous = new Map(cached?.channels.map((c) => [c.id, c]));
    const [history, result] = await Promise.all([
      store.getHistory(ids),
      youtube.fetchChannels(ids).then(
        (live) => ({ live }),
        (error: unknown) => ({ error: messageOf(error) }),
      ),
    ]);

    if ("error" in result) {
      return {
        saved: 0,
        data: {
          channels: channels.map((c) => saved(c, history[c.id], previous.get(c.id), result.error)),
          today,
          updatedAt: cached?.updatedAt ?? updatedAt,
          demo,
        },
      };
    }

    let recorded = 0;
    const stats = await Promise.all(
      channels.map(async (channel) => {
        const live = result.live.get(channel.id);
        if (!live) {
          return saved(
            channel,
            history[channel.id],
            previous.get(channel.id),
            "YouTube no longer lists this channel. These are the last saved numbers.",
          );
        }
        const stat = await current(channel, live, history[channel.id], today, force);
        if (stat.counts.likes !== null) recorded++;
        return stat;
      }),
    );
    const data: DashboardData = { channels: stats, today, updatedAt, demo };
    await store.setCache(DASHBOARD_KEY, data, KEEP_SECONDS);
    return { data, saved: recorded };
  }

  return {
    async getDashboard(): Promise<DashboardData> {
      return (await read(false)).data;
    },

    async addChannel(input: string): Promise<Channel> {
      const live = await youtube.resolveChannel(parseChannelInput(input));
      if ((await store.listChannels()).some((c) => c.id === live.id)) {
        throw new ServiceError(409, `${live.title} is already on your dashboard.`);
      }
      const channel: Channel = {
        id: live.id,
        title: live.title,
        handle: live.handle,
        thumbnail: live.thumbnail,
        addedAt: now().toISOString(),
      };
      await store.saveChannel(channel);
      // Take the starting numbers now; gains are counted from here.
      const history = (await store.getHistory([live.id]))[live.id];
      await current(channel, live, history, todayDate(now()), false);
      return channel;
    },

    async removeChannel(id: string): Promise<void> {
      if (!(await store.removeChannel(id))) {
        throw new ServiceError(404, "That channel is not on your dashboard.");
      }
    },

    /** The daily job: reads everything fresh and returns how many channels were saved. */
    async saveDailySnapshots(): Promise<number> {
      const { data, saved } = await read(true);
      for (const c of data.channels) if (c.error) console.error(`Daily save, ${c.id}: ${c.error}`);
      if (data.channels.length > 0 && saved === 0) {
        throw new ServiceError(502, data.channels[0].error ?? "No channel could be read.");
      }
      return saved;
    },
  };
}

/** Null means sample data, which only ever happens on your own computer. */
export function youtubeKey(): string | null {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (key) return key;
  if (process.env.VERCEL) {
    throw new SetupError(
      "No YouTube API key is set. In Vercel, add YOUTUBE_API_KEY under Environment Variables, then redeploy.",
    );
  }
  return null;
}

function service() {
  const key = youtubeKey();
  return createService(key ? { store: getStore(), youtube: createYouTube(key), demo: false } : demoDeps());
}

export const getDashboard = async () => service().getDashboard();
export const addChannel = async (input: string) => service().addChannel(input);
export const removeChannel = async (id: string) => service().removeChannel(id);
export const saveDailySnapshots = async () => service().saveDailySnapshots();

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Shows messages written for the user; anything unexpected is logged and kept vague. */
export function errorResponse(error: unknown): Response {
  if (error instanceof Error && "expose" in error && "status" in error) {
    return json({ error: error.message }, error.status as number);
  }
  console.error(error);
  return json({ error: "Something went wrong on the server. Try again shortly." }, 500);
}
