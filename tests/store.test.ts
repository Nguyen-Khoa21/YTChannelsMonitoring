import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Redis } from "@upstash/redis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fileStore, memoryStore, openStore, RedisStore, type Store } from "@/lib/store";
import type { Channel, Counts } from "@/lib/types";

const c = (n: number): Counts => ({ subs: n, views: n * 10, likes: n });
const channel = (id: string, addedAt: string): Channel => ({ id, title: id, handle: "@x", thumbnail: "", addedAt });

/** Answers Upstash's REST protocol for the commands the store uses. */
function fakeUpstash() {
  const hashes = new Map<string, Map<string, string>>();
  const values = new Map<string, string>();
  const ttl = new Map<string, number>();
  const hash = (key: string) => hashes.get(key) ?? hashes.set(key, new Map()).get(key)!;

  function run([name, key, ...args]: string[]): unknown {
    switch (name.toLowerCase()) {
      case "hset":
        for (let i = 0; i < args.length; i += 2) hash(key).set(args[i], args[i + 1]);
        return args.length / 2;
      case "hsetnx":
        if (hash(key).has(args[0])) return 0;
        hash(key).set(args[0], args[1]);
        return 1;
      case "hgetall":
        return [...hash(key)].flat();
      case "hdel":
        return hash(key).delete(args[0]) ? 1 : 0;
      case "get":
        return values.get(key) ?? null;
      case "set": {
        const options = args.slice(1).map((a) => a.toLowerCase());
        if (options.includes("nx") && values.has(key)) return null;
        values.set(key, args[0]);
        ttl.set(key, Number(options[options.indexOf("ex") + 1]));
        return "OK";
      }
      case "eval": {
        // Only the unlock script: delete the key when it still holds the owner's token.
        const [, lockKey, owner] = args;
        if (values.get(lockKey) === owner) values.delete(lockKey);
        return 0;
      }
      case "incr":
        values.set(key, String(Number(values.get(key) ?? 0) + 1));
        return Number(values.get(key));
      case "expire":
        if (args[1]?.toLowerCase() === "nx" && ttl.has(key)) return 0;
        ttl.set(key, Number(args[0]));
        return 1;
      default:
        throw new Error(`Unexpected command ${name}`);
    }
  }

  const fetchFake = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input));
    const body = JSON.parse(String(init?.body));
    const answer = (command: unknown[]) => ({ result: run(command.map(String)) });
    return Response.json(/pipeline|multi-exec/.test(pathname) ? body.map(answer) : answer(body));
  });
  return { fetchFake, ttl };
}

let dir: string;
const upstash = fakeUpstash();
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "ytd-"));
  vi.stubGlobal("fetch", upstash.fetchFake);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

const stores: [string, () => Store][] = [
  ["memory", memoryStore],
  ["file", () => fileStore(path.join(dir, "nested", "store.json"))],
  ["redis", () => new RedisStore(new Redis({ url: "https://fake.upstash.io", token: "t", enableTelemetry: false }))],
];

describe.each(stores)("%s store", (_name, open) => {
  let store: Store;
  beforeAll(() => {
    store = open();
  });

  it("lists channels in the order they were added", async () => {
    expect(await store.listChannels()).toEqual([]);
    await store.saveChannel(channel("b", "2026-02-01T00:00:00Z"));
    await store.saveChannel(channel("a", "2026-01-01T00:00:00Z"));
    expect((await store.listChannels()).map((x) => x.id)).toEqual(["a", "b"]);
    expect((await store.listChannels())[0]).toEqual(channel("a", "2026-01-01T00:00:00Z"));
  });

  it("keeps the first reading of a day and moves the last", async () => {
    await store.recordSnapshot("a", "2026-01-02", c(5));
    await store.recordSnapshot("a", "2026-01-01", c(1));
    await store.recordSnapshot("a", "2026-01-01", c(2));
    await store.recordSnapshot("a", "2026-01-01", { subs: null, views: 30, likes: 3 });
    expect(await store.getHistory(["a", "none"])).toEqual({
      a: [
        { date: "2026-01-01", first: c(1), last: { subs: null, views: 30, likes: 3 } },
        { date: "2026-01-02", first: c(5), last: c(5) },
      ],
      none: [],
    });
    expect(await store.getHistory([])).toEqual({});
  });

  it("removes a channel but keeps its history", async () => {
    expect(await store.removeChannel("a")).toBe(true);
    expect(await store.removeChannel("a")).toBe(false);
    expect((await store.listChannels()).map((x) => x.id)).toEqual(["b"]);
    expect((await store.getHistory(["a"])).a).toHaveLength(2);
  });

  it("caches values and counts up", async () => {
    expect(await store.getCache("k")).toBeNull();
    await store.setCache("k", { n: 1, list: ["x"] }, 60);
    expect(await store.getCache("k")).toEqual({ n: 1, list: ["x"] });
    expect(await store.incr("login", 900)).toBe(1);
    expect(await store.incr("login", 900)).toBe(2);
  });

  it("keeps records by collection", async () => {
    expect(await store.getRecords("things")).toEqual({});
    await store.putRecord("things", "a", { n: 1, list: ["x"], none: null });
    await store.putRecord("things", "a", { n: 2 });
    expect(await store.addRecord("things", "a", { n: 3 })).toBe(false);
    expect(await store.addRecord("things", "b", { n: 4 })).toBe(true);
    await store.putRecord("others", "a", { n: 5 });
    expect(await store.getRecords("things")).toEqual({ a: { n: 2 }, b: { n: 4 } });
    expect(await store.deleteRecord("things", "a")).toBe(true);
    expect(await store.deleteRecord("things", "a")).toBe(false);
    expect(await store.getRecords("things")).toEqual({ b: { n: 4 } });
  });

  it("gives a lock to one caller, and only its owner can release it", async () => {
    const owners = await Promise.all([1, 2, 3].map(() => store.lock("job", 60)));
    const [owner] = owners.filter((o) => o !== null);
    expect(owners.filter((o) => o !== null)).toHaveLength(1);
    await store.unlock("job", "someone-else");
    expect(await store.lock("job", 60)).toBeNull();
    await store.unlock("job", owner!);
    expect(await store.lock("job", 60)).toEqual(expect.any(String));
  });
});

it("sets redis expiry times", () => {
  expect(upstash.ttl.get("ytd:cache:k")).toBe(60);
  expect(upstash.ttl.get("ytd:count:login")).toBe(900);
  expect(upstash.ttl.get("ytd:lock:job")).toBe(60);
});

describe("local store", () => {
  it("forgets expired cache entries and counters", async () => {
    vi.useFakeTimers();
    try {
      const store = memoryStore();
      await store.setCache("k", 1, 10);
      await store.incr("n", 10);
      vi.advanceTimersByTime(10_001);
      expect(await store.getCache("k")).toBeNull();
      expect(await store.incr("n", 10)).toBe(1);
      await store.lock("job", 10);
      vi.advanceTimersByTime(10_001);
      expect(await store.lock("job", 10)).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not lose simultaneous writes, and leaves no temp files", async () => {
    const file = path.join(dir, "busy", "store.json");
    const store = fileStore(file);
    await Promise.all(Array.from({ length: 25 }, (_, i) => store.saveChannel(channel(`c${i}`, `2026-01-${i + 10}`))));
    expect(await fileStore(file).listChannels()).toHaveLength(25);
    expect(await readdir(path.dirname(file))).toEqual(["store.json"]);
  });

  it("refuses to overwrite a damaged file", async () => {
    const file = path.join(dir, "bad.json");
    await writeFile(file, "{oops");
    await expect(fileStore(file).saveChannel(channel("a", "x"))).rejects.toThrow(/damaged/);
    expect(await readFile(file, "utf8")).toBe("{oops");
  });
});

describe("openStore", () => {
  it("uses either pair of Redis variables", () => {
    expect(openStore({ KV_REST_API_URL: "https://a.io", KV_REST_API_TOKEN: "t" })).toBeInstanceOf(RedisStore);
    expect(
      openStore({ UPSTASH_REDIS_REST_URL: "https://a.io", UPSTASH_REDIS_REST_TOKEN: "t", VERCEL: "1" }),
    ).toBeInstanceOf(RedisStore);
  });

  it("asks for a database on Vercel", () => {
    expect(() => openStore({ VERCEL: "1", KV_REST_API_URL: "https://a.io" })).toThrow(/Upstash/);
    expect(openStore({})).not.toBeInstanceOf(RedisStore);
  });
});
