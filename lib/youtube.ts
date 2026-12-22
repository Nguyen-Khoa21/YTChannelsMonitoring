import type { Video } from "./types";
import type { VideoSource, YouTubeVideo } from "./instagram/types";

const API = "https://www.googleapis.com/youtube/v3";
const PAGE = 50;
export const MAX_VIDEOS = 1000;
export const LATEST_VIDEOS = 6;

export type YouTubeErrorKind = "bad_input" | "not_found" | "bad_key" | "quota" | "unavailable";

const STATUS: Record<YouTubeErrorKind, number> = {
  bad_input: 400,
  not_found: 404,
  bad_key: 500,
  quota: 503,
  unavailable: 502,
};

/** The message is written for the dashboard's user and safe to show. */
export class YouTubeError extends Error {
  readonly expose = true;
  readonly status: number;
  constructor(
    readonly kind: YouTubeErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "YouTubeError";
    this.status = STATUS[kind];
  }
}

/** "custom" covers old /c/Name and /Name links, which the API cannot look up directly. */
export type ChannelRef = { kind: "id" | "handle" | "username" | "custom"; value: string };

export type LiveChannel = {
  id: string;
  title: string;
  handle: string | null;
  thumbnail: string;
  uploadsPlaylist: string | null;
  subs: number | null;
  views: number;
  videoCount: number;
};

export type Uploads = { views: number; likes: number; partial: boolean; videos: Video[] };

export type YouTubeClient = {
  resolveChannel(ref: ChannelRef): Promise<LiveChannel>;
  /** Channels YouTube no longer lists are missing from the map. */
  fetchChannels(ids: string[]): Promise<Map<string, LiveChannel>>;
  fetchUploads(playlistId: string | null): Promise<Uploads>;
} & VideoSource;

const CHANNEL_ID = /^UC[\w-]{22}$/;
const NAME = /^[\p{L}\p{N}\p{M}_.\-·]{1,100}$/u;
const HOSTS = /^(?:(?:www|m|music|studio)\.)?youtube\.com$/i;
const NOT_CHANNELS = new Set(["watch", "shorts", "live", "embed", "v", "clip", "playlist", "post"]);
const RESERVED = new Set(["", "feed", "results", "hashtag", "gaming", "premium", "account"]);

export const isChannelId = (value: string) => CHANNEL_ID.test(value);

const badInput = () =>
  new YouTubeError("bad_input", "Enter a channel's @handle or paste a link to its page.");
const videoLink = () =>
  new YouTubeError(
    "bad_input",
    "That link is for a video or playlist. Paste the channel's link or @handle instead.",
  );

export function parseChannelInput(input: string): ChannelRef {
  const text = input.trim();
  if (!text || text.length > 300) throw badInput();

  if (!/[/:]/.test(text) && !/^([\w-]+\.)*(youtube\.com|youtu\.be)$/i.test(text)) {
    if (CHANNEL_ID.test(text)) return { kind: "id", value: text };
    return named("handle", text.replace(/^@/, ""));
  }

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw badInput();
  }
  if (/^(www\.)?youtu\.be$/i.test(url.hostname)) throw videoLink();
  if (!HOSTS.test(url.hostname)) throw badInput();

  const [first = "", second = ""] = url.pathname
    .split("/")
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        throw badInput();
      }
    });
  if (first.startsWith("@")) return named("handle", first.slice(1));
  const section = first.toLowerCase();
  if (section === "channel") {
    if (!CHANNEL_ID.test(second)) throw badInput();
    return { kind: "id", value: second };
  }
  if (section === "user") return named("username", second);
  if (section === "c") return named("custom", second);
  if (NOT_CHANNELS.has(section)) throw videoLink();
  if (RESERVED.has(section)) throw badInput();
  return named("custom", first);
}

function named(kind: ChannelRef["kind"], value: string): ChannelRef {
  if (!NAME.test(value)) throw badInput();
  return { kind, value };
}

type Thumbnails = Record<string, { url?: string } | undefined>;
type ApiChannel = {
  id: string;
  snippet?: { title?: string; customUrl?: string; thumbnails?: Thumbnails };
  statistics?: {
    viewCount?: string;
    subscriberCount?: string;
    hiddenSubscriberCount?: boolean;
    videoCount?: string;
  };
  contentDetails?: { relatedPlaylists?: { uploads?: string } };
};
type ApiVideo = {
  id: string;
  snippet?: { title?: string; publishedAt?: string; thumbnails?: Thumbnails };
  statistics?: { viewCount?: string; likeCount?: string };
};
type ApiPlaylistItem = { contentDetails?: { videoId?: string } };
type ApiVideoFull = {
  id: string;
  snippet?: {
    title?: string;
    publishedAt?: string;
    thumbnails?: Thumbnails;
    channelId?: string;
    description?: string;
    liveBroadcastContent?: string;
  };
  contentDetails?: { duration?: string };
  status?: { privacyStatus?: string };
  statistics?: { viewCount?: string; likeCount?: string };
};
type ApiList<T> = { items?: T[]; nextPageToken?: string };
type ApiFailure = {
  error?: {
    message?: string;
    errors?: { reason?: string }[];
    details?: { reason?: string }[];
  };
};

const picture = (t: Thumbnails | undefined) =>
  t?.medium?.url ?? t?.high?.url ?? t?.default?.url ?? "";

/** Counts arrive as strings; a missing one means YouTube is not sharing it. */
function count(value: string | undefined): number | null {
  if (value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toChannel(item: ApiChannel): LiveChannel {
  const stats = item.statistics ?? {};
  const customUrl = item.snippet?.customUrl;
  return {
    id: item.id,
    title: item.snippet?.title ?? "Untitled channel",
    handle: customUrl?.startsWith("@") ? customUrl : null,
    thumbnail: picture(item.snippet?.thumbnails),
    uploadsPlaylist: item.contentDetails?.relatedPlaylists?.uploads || null,
    subs: stats.hiddenSubscriberCount ? null : count(stats.subscriberCount),
    views: count(stats.viewCount) ?? 0,
    videoCount: count(stats.videoCount) ?? 0,
  };
}

function toVideo(item: ApiVideo): Video {
  return {
    id: item.id,
    title: item.snippet?.title ?? "Untitled video",
    thumbnail: picture(item.snippet?.thumbnails),
    publishedAt: item.snippet?.publishedAt ?? "",
    views: count(item.statistics?.viewCount) ?? 0,
    likes: count(item.statistics?.likeCount),
  };
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function failure(status: number, body: ApiFailure): YouTubeError {
  const error = body.error ?? {};
  const reasons = [...(error.errors ?? []), ...(error.details ?? [])].map((r) => r.reason ?? "");
  const has = (pattern: RegExp) => reasons.some((r) => pattern.test(r));

  if (has(/quotaExceeded|dailyLimitExceeded/i)) {
    return new YouTubeError(
      "quota",
      "YouTube's daily request limit is used up. It resets at midnight Pacific time.",
    );
  }
  if (status === 429 || has(/rateLimitExceeded|RATE_LIMIT_EXCEEDED/i)) {
    return new YouTubeError("quota", "YouTube is limiting requests right now. Try again shortly.");
  }
  if (has(/accessNotConfigured|SERVICE_DISABLED/i)) {
    return new YouTubeError(
      "bad_key",
      "YouTube Data API v3 is not turned on for your API key's Google Cloud project.",
    );
  }
  if (has(/_BLOCKED$|ipRefererBlocked/i)) {
    return new YouTubeError(
      "bad_key",
      "Your YouTube API key's restrictions are blocking the dashboard. Allow YouTube Data API v3 and remove any website or IP restriction.",
    );
  }
  if (status === 401 || has(/API_KEY_INVALID|keyInvalid|keyExpired/i) || /api key/i.test(error.message ?? "")) {
    return new YouTubeError("bad_key", "YouTube did not accept the API key. Check YOUTUBE_API_KEY.");
  }
  if (status === 404) return new YouTubeError("not_found", "YouTube could not find that.");
  return new YouTubeError("unavailable", `YouTube returned an error (${status}). Try again shortly.`);
}

/** Parse an ISO 8601 duration string (P1DT2H3M4S) to whole seconds. Returns 0 for garbage input. */
export function parseDuration(iso: string | undefined): number {
  if (!iso) return 0;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso);
  if (!m) return 0;
  const total =
    Number(m[1] ?? 0) * 86400 +
    Number(m[2] ?? 0) * 3600 +
    Number(m[3] ?? 0) * 60 +
    Number(m[4] ?? 0);
  return Number.isFinite(total) ? total : 0;
}

export function createYouTube(apiKey: string, fetchImpl: typeof fetch = fetch): YouTubeClient {
  async function list<T>(resource: string, params: Record<string, string>): Promise<ApiList<T>> {
    let response: Response;
    let body: unknown;
    try {
      response = await fetchImpl(`${API}/${resource}?${new URLSearchParams(params)}`, {
        headers: { "X-Goog-Api-Key": apiKey },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      body = await response.json().catch(() => null);
    } catch {
      throw new YouTubeError("unavailable", "Could not reach YouTube. Try again shortly.");
    }
    if (!response.ok) throw failure(response.status, (body ?? {}) as ApiFailure);
    if (!body) throw new YouTubeError("unavailable", "YouTube sent an unreadable reply. Try again shortly.");
    return body as ApiList<T>;
  }

  const channels = async (filter: Record<string, string>) => {
    const { items = [] } = await list<ApiChannel>("channels", {
      part: "snippet,statistics,contentDetails",
      maxResults: String(PAGE),
      ...filter,
    });
    return items.map(toChannel);
  };

  async function resolveChannel({ kind, value }: ChannelRef): Promise<LiveChannel> {
    const filters: Record<string, string>[] =
      kind === "id"
        ? [{ id: value }]
        : kind === "handle"
          ? [{ forHandle: `@${value}` }]
          : kind === "username"
            ? [{ forUsername: value }]
            : [{ forHandle: `@${value}` }, { forUsername: value }];
    for (const filter of filters) {
      const [found] = await channels(filter);
      if (found) return found;
    }
    throw new YouTubeError(
      "not_found",
      kind === "custom"
        ? "No channel found for that link. Try its @handle, shown under the channel's name."
        : "No channel found. Check the spelling of the @handle or link.",
    );
  }

  async function fetchChannels(ids: string[]) {
    const pages = await Promise.all(
      chunk([...new Set(ids)], PAGE).map((batch) => channels({ id: batch.join(",") })),
    );
    return new Map(pages.flat().map((c) => [c.id, c]));
  }

  async function uploadIds(playlistId: string) {
    const ids = new Set<string>();
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_VIDEOS / PAGE; page++) {
      const result = await list<ApiPlaylistItem>("playlistItems", {
        part: "contentDetails",
        playlistId,
        maxResults: String(PAGE),
        ...(pageToken && { pageToken }),
      });
      for (const item of result.items ?? []) {
        if (item.contentDetails?.videoId) ids.add(item.contentDetails.videoId);
      }
      pageToken = result.nextPageToken;
      if (!pageToken) break;
    }
    return { ids: [...ids], partial: Boolean(pageToken) };
  }

  async function fetchUploads(playlistId: string | null): Promise<Uploads> {
    const none: Uploads = { views: 0, likes: 0, partial: false, videos: [] };
    if (!playlistId) return none;

    let uploads: Awaited<ReturnType<typeof uploadIds>>;
    try {
      uploads = await uploadIds(playlistId);
    } catch (error) {
      // A channel with no uploads has no uploads playlist.
      if (error instanceof YouTubeError && error.kind === "not_found") return none;
      throw error;
    }

    const batches = await Promise.all(
      chunk(uploads.ids, PAGE).map((ids) =>
        list<ApiVideo>("videos", {
          part: "snippet,statistics",
          id: ids.join(","),
          maxResults: String(PAGE),
        }),
      ),
    );
    const videos = batches.flatMap((b) => b.items ?? []).map(toVideo);
    return {
      views: videos.reduce((sum, v) => sum + v.views, 0),
      likes: videos.reduce((sum, v) => sum + (v.likes ?? 0), 0),
      partial: uploads.partial,
      videos: videos
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
        .slice(0, LATEST_VIDEOS),
    };
  }

  async function fetchVideos(ids: string[]): Promise<YouTubeVideo[]> {
    if (ids.length === 0) return [];
    const batches = await Promise.all(
      chunk([...new Set(ids)], PAGE).map((batch) =>
        list<ApiVideoFull>("videos", {
          part: "snippet,contentDetails,status",
          id: batch.join(","),
          maxResults: String(PAGE),
        }),
      ),
    );
    return batches
      .flatMap((b) => b.items ?? [])
      .flatMap((item): YouTubeVideo[] => {
        const privacyStatus = item.status?.privacyStatus;
        const lbc = item.snippet?.liveBroadcastContent;
        const isPublic =
          privacyStatus === "public" && (!lbc || lbc === "none");
        if (!isPublic) return [];
        return [
          {
            id: item.id,
            channelId: item.snippet?.channelId ?? "",
            title: item.snippet?.title ?? "Untitled",
            description: item.snippet?.description ?? "",
            publishedAt: item.snippet?.publishedAt ?? "",
            duration: parseDuration(item.contentDetails?.duration),
            isPublic,
          },
        ];
      });
  }

  async function fetchRecentVideos(channelId: string): Promise<YouTubeVideo[]> {
    const playlistId = `UU${channelId.slice(2)}`;
    let items: ApiPlaylistItem[];
    try {
      const result = await list<ApiPlaylistItem>("playlistItems", {
        part: "contentDetails",
        playlistId,
        maxResults: "10",
      });
      items = result.items ?? [];
    } catch (error) {
      if (error instanceof YouTubeError && error.kind === "not_found") return [];
      throw error;
    }
    const videoIds = items
      .map((i) => i.contentDetails?.videoId)
      .filter((id): id is string => !!id);
    return fetchVideos(videoIds);
  }

  return { resolveChannel, fetchChannels, fetchUploads, fetchVideos, fetchRecentVideos };
}
