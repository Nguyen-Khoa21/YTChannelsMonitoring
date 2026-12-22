import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Redis } from "@upstash/redis";
import type { Channel, Counts, Snapshot } from "./types";

/** Something the owner has to set up. The message is safe to show. */
export class SetupError extends Error {
  readonly expose = true;
  readonly status = 500;
  constructor(message: string) {
    super(message);
    this.name = "SetupError";
  }
}

export interface Store {
  /** Oldest first. */
  listChannels(): Promise<Channel[]>;
  saveChannel(channel: Channel): Promise<void>;
  /** Keeps the history, so adding the channel again picks up where it left off. */
  removeChannel(id: string): Promise<boolean>;
  /** Oldest first, for each id. */
  getHistory(ids: string[]): Promise<Record<string, Snapshot[]>>;
  /** Sets the day's `first` once and its `last` every time. */
  recordSnapshot(id: string, date: string, counts: Counts): Promise<void>;
  getCache<T>(key: string): Promise<T | null>;
  setCache(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  /** Counts up within a fixed window that starts at the first call. */
  incr(key: string, ttlSeconds: number): Promise<number>;
}

/** v2: earlier readings took views from YouTube's lagging channel total, a false baseline. */
const historyKey = (id: string) => `history:v2:${id}`;

type HistoryFields = Record<string, Counts>; // "2026-01-31:first" | "2026-01-31:last"

function toSnapshots(fields: HistoryFields | null | undefined): Snapshot[] {
  const days = new Map<string, Partial<Snapshot>>();
  for (const [field, counts] of Object.entries(fields ?? {})) {
    const [date, which] = field.split(":");
    const day = days.get(date) ?? {};
    day[which as "first" | "last"] = counts;
    days.set(date, day);
  }
  return [...days]
    .map(([date, { first, last }]) => ({ date, first: (first ?? last)!, last: (last ?? first)! }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

const byAdded = (a: Channel, b: Channel) => a.addedAt.localeCompare(b.addedAt);

// ---- Redis ----

export class RedisStore implements Store {
  constructor(
    private redis: Redis,
    private prefix = "ytd:",
  ) {}

  private key = (name: string) => `${this.prefix}${name}`;

  async listChannels() {
    const all = await this.redis.hgetall<Record<string, Channel>>(this.key("channels"));
    return Object.values(all ?? {}).sort(byAdded);
  }

  async saveChannel(channel: Channel) {
    await this.redis.hset(this.key("channels"), { [channel.id]: channel });
  }

  async removeChannel(id: string) {
    return (await this.redis.hdel(this.key("channels"), id)) > 0;
  }

  async getHistory(ids: string[]) {
    if (ids.length === 0) return {};
    const pipeline = this.redis.pipeline();
    for (const id of ids) pipeline.hgetall(this.key(historyKey(id)));
    const results = await pipeline.exec<(HistoryFields | null)[]>();
    return Object.fromEntries(ids.map((id, i) => [id, toSnapshots(results[i])]));
  }

  async recordSnapshot(id: string, date: string, counts: Counts) {
    const key = this.key(historyKey(id));
    await this.redis
      .multi()
      .hsetnx(key, `${date}:first`, counts)
      .hset(key, { [`${date}:last`]: counts })
      .exec();
  }

  async getCache<T>(key: string) {
    return this.redis.get<T>(this.key(`cache:${key}`));
  }

  async setCache(key: string, value: unknown, ttlSeconds: number) {
    await this.redis.set(this.key(`cache:${key}`), value, { ex: ttlSeconds });
  }

  async incr(key: string, ttlSeconds: number) {
    const name = this.key(`count:${key}`);
    const [total] = await this.redis
      .multi()
      .incr(name)
      .expire(name, ttlSeconds, "NX")
      .exec<[number, number]>();
    return total;
  }
}

// ---- Local JSON (file or memory) ----

type Data = {
  channels: Record<string, Channel>;
  history: Record<string, HistoryFields>;
  cache: Record<string, { value: unknown; expires: number }>;
};
type Backend = { load(): Promise<Data>; save(data: Data): Promise<void> };

const emptyData = (): Data => ({ channels: {}, history: {}, cache: {} });

export class JsonStore implements Store {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private backend: Backend) {}

  /** One operation at a time, so a read-change-write can never lose another's change. */
  private run<T>(work: (data: Data) => T, save: boolean): Promise<T> {
    const next = this.queue.then(async () => {
      const data = await this.backend.load();
      const result = work(data);
      if (save) await this.backend.save(data);
      return structuredClone(result);
    });
    this.queue = next.catch(() => {});
    return next;
  }

  listChannels() {
    return this.run((d) => Object.values(d.channels).sort(byAdded), false);
  }

  saveChannel(channel: Channel) {
    return this.run((d) => void (d.channels[channel.id] = { ...channel }), true);
  }

  removeChannel(id: string) {
    return this.run((d) => {
      const had = id in d.channels;
      delete d.channels[id];
      return had;
    }, true);
  }

  getHistory(ids: string[]) {
    return this.run(
      (d) => Object.fromEntries(ids.map((id) => [id, toSnapshots(d.history[id])])),
      false,
    );
  }

  recordSnapshot(id: string, date: string, counts: Counts) {
    return this.run((d) => {
      const fields = (d.history[id] ??= {});
      fields[`${date}:first`] ??= { ...counts };
      fields[`${date}:last`] = { ...counts };
    }, true);
  }

  getCache<T>(key: string) {
    return this.run((d) => {
      const entry = d.cache[key];
      return entry && entry.expires > Date.now() ? (entry.value as T) : null;
    }, false);
  }

  setCache(key: string, value: unknown, ttlSeconds: number) {
    const copy = structuredClone(value);
    return this.run((d) => {
      dropExpired(d);
      d.cache[key] = { value: copy, expires: Date.now() + ttlSeconds * 1000 };
    }, true);
  }

  incr(key: string, ttlSeconds: number) {
    return this.run((d) => {
      dropExpired(d);
      const entry = (d.cache[`count:${key}`] ??= {
        value: 0,
        expires: Date.now() + ttlSeconds * 1000,
      });
      return (entry.value = (entry.value as number) + 1);
    }, true);
  }
}

function dropExpired(data: Data) {
  for (const [key, entry] of Object.entries(data.cache)) {
    if (entry.expires <= Date.now()) delete data.cache[key];
  }
}

export function memoryStore(): Store {
  const data = emptyData();
  return new JsonStore({ load: async () => data, save: async () => {} });
}

export function fileStore(file: string): Store {
  return new JsonStore({
    async load() {
      let text: string;
      try {
        text = await readFile(file, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyData();
        throw error;
      }
      try {
        return { ...emptyData(), ...(JSON.parse(text) as Partial<Data>) };
      } catch {
        throw new SetupError(`The saved data in ${path.basename(file)} is damaged and was left untouched.`);
      }
    },
    async save(data) {
      await mkdir(path.dirname(file), { recursive: true });
      const temp = `${file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temp, JSON.stringify(data, null, 1));
        await replace(temp, file);
      } finally {
        await rm(temp, { force: true });
      }
    },
  });
}

/** Windows briefly refuses a rename while a virus scanner has the file open. */
async function replace(from: string, to: string, attempts = 5): Promise<void> {
  try {
    await rename(from, to);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "";
    if (attempts <= 1 || !["EPERM", "EBUSY", "EACCES"].includes(code)) throw error;
    await new Promise((done) => setTimeout(done, 40));
    await replace(from, to, attempts - 1);
  }
}

// ---- Choosing one ----

// Next.js bundles each route separately; a global keeps them on one write queue.
const shared = globalThis as typeof globalThis & { __ytdStore?: Store };

export function getStore(): Store {
  return (shared.__ytdStore ??= openStore());
}

export function openStore(env: Record<string, string | undefined> = process.env): Store {
  const pairs = [
    [env.KV_REST_API_URL, env.KV_REST_API_TOKEN],
    [env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN],
  ];
  const [url, token] = pairs.find(([u, t]) => u && t) ?? [];
  if (url && token) return new RedisStore(new Redis({ url, token }));
  if (env.VERCEL) {
    throw new SetupError(
      "No database is connected. In Vercel, open Storage, add Upstash Redis to this project, then redeploy.",
    );
  }
  return fileStore(path.join(process.cwd(), ".data", "store.json"));
}
