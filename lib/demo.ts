/**
 * Sample data for running without an API key. A stand-in for YouTube's servers
 * answers in their format, so everything above it runs the real code.
 */
import { shiftDate } from "./gains";
import { memoryStore, type Store } from "./store";
import { todayDate } from "./time";
import type { Channel, Counts } from "./types";
import { createYouTube, isChannelId } from "./youtube";

const DAY = 86_400_000;
const HISTORY_DAYS = 40;
const VIDEOS = 24;

type Profile = {
  id: string;
  title: string;
  handle: string | null;
  color: string;
  seed: number;
  /** Rough views each video ends up with. */
  reach: number;
  baseSubs: number;
  topics: string[];
};

const GENERIC_TOPICS = ["Sample video", "Another sample video", "A third sample video"];

const SAMPLES: Omit<Profile, "id" | "seed">[] = [
  {
    title: "Sample Stick Stories",
    handle: "@samplestickstories",
    color: "#257de0",
    reach: 5200,
    baseSubs: 140,
    topics: ["The Sample Senate Vote", "A Very Sample River", "The Sample Bridge Race"],
  },
  {
    title: "Sample Pixel Lab",
    handle: "@samplepixellab",
    color: "#f47230",
    reach: 21000,
    baseSubs: 1900,
    topics: ["How a Sample Jump Works", "How a Sample Shield Works", "How a Sample Dash Works"],
  },
  {
    title: "Sample Quiet Facts",
    handle: "@samplequietfacts",
    color: "#00b894",
    reach: 900,
    baseSubs: 12,
    topics: ["Sample Fact About Rain", "Sample Fact About Owls", "Sample Fact About Clocks"],
  },
];

function hash(text: string): number {
  let h = 2166136261;
  for (const char of text) h = Math.imul(h ^ char.codePointAt(0)!, 16777619);
  return h >>> 0;
}

/** Steady pseudo-random number in [0, 1). */
const noise = (seed: number, n: number) => hash(`${seed}/${n}`) / 2 ** 32;

const idFor = (handle: string) => `UCdemo${hash(handle).toString(16).padStart(18, "0")}`;

const svg = (body: string, width: number, height: number) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`,
  )}`;

const avatar = (p: Profile) =>
  svg(
    `<rect width="88" height="88" fill="${p.color}"/><circle cx="44" cy="34" r="14" fill="#fff"/><path d="M16 88a28 28 0 0 1 56 0z" fill="#fff"/>`,
    88,
    88,
  );

const still = (p: Profile, i: number) =>
  svg(
    `<rect width="320" height="180" fill="${p.color}"/><circle cx="${70 + noise(p.seed, i) * 180}" cy="90" r="${28 + noise(p.seed, i + 50) * 30}" fill="#fff" opacity=".85"/><rect y="150" width="320" height="30" fill="#000" opacity=".25"/>`,
    320,
    180,
  );

/** YouTube rounds public subscriber counts down to three significant figures. */
export function roundSubs(n: number): number {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(n, 1))) - 2);
  return Math.floor(n / step) * step;
}

export function createDemo(startedAt: Date = new Date(), now: () => Date = () => new Date()) {
  const profiles = new Map<string, Profile>();

  function profile(id: string, details: Partial<Profile> = {}): Profile {
    const known = profiles.get(id);
    if (known) return known;
    const seed = hash(id);
    const made: Profile = {
      id,
      title: "Sample Channel",
      handle: null,
      color: ["#6a4ce2", "#ee7fac", "#008a17", "#ec4647"][seed % 4],
      seed,
      reach: 500 + (seed % 8000),
      baseSubs: seed % 400,
      topics: GENERIC_TOPICS,
      ...details,
    };
    profiles.set(id, made);
    return made;
  }

  const samples = SAMPLES.map((s) => profile(idFor(s.handle!), s));

  function byHandle(raw: string): Profile | undefined {
    const handle = raw.toLowerCase();
    if (handle === "@missing") return undefined;
    return profile(idFor(handle), { handle, title: `Sample ${raw.slice(1)}` });
  }

  function videoAt(p: Profile, i: number, at: number) {
    const publishedAt = startedAt.getTime() - (i * 2.5 + 0.4 + noise(p.seed, i)) * DAY;
    const age = (at - publishedAt) / DAY;
    if (age < 0) return null;
    const reach = p.reach * (0.3 + 1.7 * noise(p.seed, i + 100));
    const views = Math.floor(reach * (1 - Math.exp(-age / 3)) + reach * 0.01 * age);
    return {
      publishedAt,
      views,
      likes: Math.floor(views * (0.03 + 0.03 * noise(p.seed, i + 200))),
      title: `${p.topics[i % p.topics.length]}, part ${Math.ceil((VIDEOS - i) / p.topics.length)}`,
    };
  }

  function totals(p: Profile, at: number) {
    const videos = Array.from({ length: VIDEOS }, (_, i) => videoAt(p, i, at)).filter((v) => !!v);
    const views = videos.reduce((sum, v) => sum + v.views, 0);
    const counts: Counts = {
      subs: roundSubs(p.baseSubs + Math.floor(views * 0.011)),
      views,
      likes: videos.reduce((sum, v) => sum + v.likes, 0),
    };
    return { counts, videoCount: videos.length };
  }

  const channelItem = (p: Profile) => {
    const { counts, videoCount } = totals(p, now().getTime());
    return {
      id: p.id,
      snippet: {
        title: p.title,
        customUrl: p.handle ?? undefined,
        thumbnails: { medium: { url: avatar(p) } },
      },
      statistics: {
        viewCount: String(counts.views),
        subscriberCount: String(counts.subs),
        hiddenSubscriberCount: false,
        videoCount: String(videoCount),
      },
      contentDetails: { relatedPlaylists: { uploads: `UU${p.id.slice(2)}` } },
    };
  };

  const videoItem = (id: string) => {
    const [suffix, index] = id.split("~");
    const p = profile(`UC${suffix}`);
    const v = videoAt(p, Number(index), now().getTime());
    if (!v) return null;
    const durationSeconds = Math.round(25 + noise(p.seed, Number(index) + 300) * 50);
    return {
      id,
      snippet: {
        title: v.title,
        publishedAt: new Date(v.publishedAt).toISOString(),
        thumbnails: { medium: { url: still(p, Number(index)) } },
        channelId: p.id,
        description: `${p.title}: ${v.title}`,
      },
      statistics: { viewCount: String(v.views), likeCount: String(v.likes) },
      contentDetails: { duration: `PT${durationSeconds}S` },
      status: { privacyStatus: "public" },
    };
  };

  const demoFetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const get = (name: string) => url.searchParams.get(name);
    const ids = get("id")?.split(",") ?? [];
    let items: unknown[] = [];
    switch (url.pathname.split("/").at(-1)) {
      case "channels": {
        const name = get("forHandle") ?? (get("forUsername") && `@${get("forUsername")}`);
        const found = name ? [byHandle(name)] : ids.filter(isChannelId).map((id) => profile(id));
        items = found.filter((p) => !!p).map(channelItem);
        break;
      }
      case "playlistItems": {
        const maxResults = Math.min(Number(get("maxResults") ?? VIDEOS), VIDEOS);
        items = Array.from({ length: maxResults }, (_, i) => ({
          contentDetails: { videoId: `${get("playlistId")!.slice(2)}~${i}` },
        }));
        break;
      }
      case "videos":
        items = ids.map(videoItem).filter((v) => !!v);
        break;
    }
    return Response.json({ items });
  }) as typeof fetch;

  /** The three sample channels, as if they had been tracked for weeks. */
  async function seed(store: Store) {
    const today = todayDate(startedAt);
    for (const [i, p] of samples.entries()) {
      const channel: Channel = {
        id: p.id,
        title: p.title,
        handle: p.handle,
        thumbnail: avatar(p),
        addedAt: new Date(startedAt.getTime() - HISTORY_DAYS * DAY + i * 1000).toISOString(),
      };
      await store.saveChannel(channel);
      for (let back = HISTORY_DAYS; back >= 1; back--) {
        const at = startedAt.getTime() - back * DAY;
        const date = shiftDate(today, -back);
        await store.recordSnapshot(p.id, date, totals(p, at - DAY / 2).counts);
        await store.recordSnapshot(p.id, date, totals(p, at).counts);
      }
    }
  }

  return { fetch: demoFetch, seed };
}

/** Defers every call until the sample history is in place. */
function seededStore(seed: (store: Store) => Promise<void>): Store {
  const store = memoryStore();
  const ready = seed(store);
  return new Proxy(store, {
    get(target, name) {
      const method = target[name as keyof Store] as (...args: unknown[]) => Promise<unknown>;
      return async (...args: unknown[]) => {
        await ready;
        return method.apply(target, args);
      };
    },
  });
}

function startDemo() {
  const demo = createDemo();
  return { store: seededStore(demo.seed), youtube: createYouTube("demo", demo.fetch), demo: true };
}

// Shared by every route, so a channel added through one shows up in another.
const shared = globalThis as typeof globalThis & { __ytdDemo?: ReturnType<typeof startDemo> };

export const demoDeps = () => (shared.__ytdDemo ??= startDemo());
