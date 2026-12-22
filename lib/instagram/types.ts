/** Shared contract for the Instagram queue: outside clients, service, API routes and UI. */

// ---- What the browser sees ----

export type InstagramAccount = {
  id: string; // Instagram user_id
  username: string; // without the @
  /** Set when this account's access key needs attention. */
  error?: string;
};

/** Which Instagram account a YouTube channel posts to. */
export type InstagramLink = {
  channelId: string; // UC...
  accountId: string;
  username: string;
  /** Videos published before this moment are never posted. */
  linkedAt: string; // ISO
};

/**
 * waiting    = queued, its YouTube video has not appeared yet
 * processing = matched, Instagram is preparing or publishing it
 */
export type ItemStatus = "waiting" | "processing" | "posted" | "failed";

/** One queued video file. */
export type QueueItem = {
  id: string;
  channelId: string;
  fileName: string;
  size: number; // bytes
  duration: number; // seconds, with decimals
  /** When set, the YouTube title must match too, not only the length. */
  title: string | null;
  addedAt: string; // ISO
  status: ItemStatus;
  /** The YouTube video it was matched to. */
  videoId?: string;
  videoTitle?: string;
  username?: string; // account it is posted to
  permalink?: string;
  postedAt?: string; // ISO
  error?: string; // why it failed, written for the user
};

/** A new YouTube video with no clear match. Nothing is posted until the user decides. */
export type UnmatchedVideo = {
  videoId: string;
  channelId: string;
  title: string;
  duration: number; // whole seconds, as YouTube reports it
  publishedAt: string; // ISO
  reason: "no_files" | "no_match" | "several";
};

/** GET /api/instagram */
export type InstagramData = {
  /** What still has to be set up in Vercel. Both true = ready. */
  setup: { accounts: boolean; storage: boolean };
  channels: { id: string; title: string; handle: string | null; thumbnail: string }[];
  accounts: InstagramAccount[];
  links: InstagramLink[];
  /** Newest first. */
  items: QueueItem[];
  /** Newest first. */
  unmatched: UnmatchedVideo[];
  storage: { used: number; limit: number }; // bytes held by files not yet posted
  demo: boolean;
};

/**
 * All need a sign-in (401 otherwise); every error is { error: string }.
 *
 * GET    /api/instagram                -> InstagramData
 * PUT    /api/instagram/links          { channelId, accountId: string | null } -> InstagramData
 * POST   /api/instagram/upload         Vercel Blob's client-upload handshake (handleUpload);
 *                                      clientPayload = JSON { size: number }
 * POST   /api/instagram/items          NewItem -> InstagramData
 * DELETE /api/instagram/items/[id]     -> InstagramData   (also deletes the stored file)
 * POST   /api/instagram/items/[id]     { action: "retry" } -> InstagramData
 * POST   /api/instagram/videos/[id]    { itemId: string } | { ignore: true } -> InstagramData
 *
 * No sign-in; protected as noted:
 * GET    /api/youtube/push             the hub's subscription check
 * POST   /api/youtube/push             new-video notices, HMAC-signed
 */
export type NewItem = {
  channelId: string;
  url: string; // the uploaded Blob's URL; "demo:..." on sample data
  fileName: string;
  size: number;
  duration: number;
  title: string | null;
};

export const LIMITS = {
  minSeconds: 3,
  maxSeconds: 15 * 60,
  maxBytes: 300 * 1024 * 1024,
  /** Vercel Blob's free plan holds 1 GB and locks for 30 days when exceeded. */
  storageBytes: 900 * 1024 * 1024,
  contentTypes: ["video/mp4", "video/quicktime"],
  /** Uploaded files live under this folder in the Blob store. */
  folder: "instagram/",
} as const;

// ---- Server-side records ----

/** The stored form of an item. Extra fields never leave the server. */
export type StoredItem = QueueItem & {
  url: string | null; // null once the file is deleted
  accountId?: string;
  caption?: string;
  containerId?: string;
  containerAt?: string; // ISO
  attempts?: number;
};

/** One per YouTube video already dealt with, so it is never handled twice. */
export type VideoRecord = Omit<UnmatchedVideo, "reason"> & {
  state: "matched" | "unmatched" | "ignored";
  reason?: UnmatchedVideo["reason"];
  caption: string;
  seenAt: string; // ISO
};

// ---- Outside services, as the queue service uses them ----

export type YouTubeVideo = {
  id: string;
  channelId: string;
  title: string;
  description: string;
  publishedAt: string; // ISO
  duration: number; // whole seconds; 0 while YouTube is still processing
  isPublic: boolean; // privacyStatus public, and not an upcoming or running live stream
};

export type VideoSource = {
  /** Videos YouTube does not show to the public are missing from the result. */
  fetchVideos(ids: string[]): Promise<YouTubeVideo[]>;
  /** The channel's newest uploads, at most 10. Costs 2 quota units. */
  fetchRecentVideos(channelId: string): Promise<YouTubeVideo[]>;
};

export type ContainerStatus = {
  code: "IN_PROGRESS" | "FINISHED" | "PUBLISHED" | "ERROR" | "EXPIRED";
  /** Instagram's own explanation, when it gives one. */
  detail?: string;
};

/** Instagram, already holding an access token. Every method may throw InstagramError. */
export type InstagramClient = {
  /** The accounts this token may use, at least one. */
  accounts(): Promise<{ id: string; username: string }[]>;
  createReel(input: { accountId: string; videoUrl: string; caption: string }): Promise<string>;
  containerStatus(containerId: string): Promise<ContainerStatus>;
  /** Returns the new post's media id. */
  publish(input: { accountId: string; containerId: string }): Promise<string>;
  permalink(mediaId: string): Promise<string | null>;
  /**
   * Returns the token to use from now on. An Instagram login token is extended by 60 days, once it
   * is 24 hours old. A Unified login token is only checked, and comes back unchanged.
   */
  refreshToken(): Promise<string>;
};

/** The message is written for the user and never contains a token. */
export class InstagramError extends Error {
  readonly expose = true;
  readonly status = 502;
  constructor(
    /** auth = the token no longer works; temporary = worth trying again by itself. */
    readonly kind: "auth" | "temporary" | "rejected",
    message: string,
  ) {
    super(message);
    this.name = "InstagramError";
  }
}
