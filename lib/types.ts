/** Shared contract between the data layer, API routes and UI. */

/** null = YouTube does not expose it (hidden subscribers) or it could not be read. */
export type Counts = {
  subs: number | null;
  views: number;
  likes: number | null;
};

/** One calendar day in the dashboard's timezone. */
export type Snapshot = {
  date: string; // YYYY-MM-DD
  first: Counts; // first reading that day
  last: Counts; // latest reading that day
};

export type Channel = {
  id: string; // UC...
  title: string;
  handle: string | null; // includes the @
  thumbnail: string;
  addedAt: string; // ISO
};

export type Video = {
  id: string;
  title: string;
  thumbnail: string;
  publishedAt: string; // ISO
  views: number;
  likes: number | null; // null = likes hidden
};

export type ChannelStats = Channel & {
  counts: Counts;
  videoCount: number;
  /** Newest first, at most 6. */
  videos: Video[];
  /** Oldest first; the last entry is today. */
  history: Snapshot[];
  /** When likes and videos were last read (they refresh every 10 minutes). */
  likesUpdatedAt: string | null;
  /** True when the channel has too many uploads to add up all likes. */
  likesPartial: boolean;
  /** Set when live numbers failed and older saved ones are shown. */
  error?: string;
};

/** GET /api/stats */
export type DashboardData = {
  channels: ChannelStats[];
  today: string; // YYYY-MM-DD in the dashboard's timezone
  updatedAt: string; // ISO time the live numbers were read
  demo: boolean; // sample data, no API key set
};

/** Every non-2xx API response. 401 means signed out. */
export type ApiError = { error: string };

/**
 * GET    /api/stats          -> DashboardData
 * POST   /api/channels       { input: string } -> { channel: Channel }
 * DELETE /api/channels/[id]  -> { ok: true }   (history is kept)
 * POST   /api/login          { password: string } -> { ok: true }
 * POST   /api/logout         -> { ok: true }
 * GET    /api/cron           Bearer CRON_SECRET -> { ok: true, saved: number }
 */
