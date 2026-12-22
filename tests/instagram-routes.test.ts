import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ signedIn: true }));
const background = vi.hoisted(() => ({ work: [] as (() => Promise<unknown>)[] }));
vi.mock("@/lib/auth", () => ({ isSignedIn: async () => auth.signedIn }));
vi.mock("next/server", () => ({ after: (work: () => Promise<unknown>) => void background.work.push(work) }));

import { DELETE, POST as itemAction } from "@/app/api/instagram/items/[id]/route";
import { POST as addItem } from "@/app/api/instagram/items/route";
import { PUT as setLink } from "@/app/api/instagram/links/route";
import { GET } from "@/app/api/instagram/route";
import { POST as upload } from "@/app/api/instagram/upload/route";
import { POST as decide } from "@/app/api/instagram/videos/[id]/route";
import { GET as confirm, POST as push } from "@/app/api/youtube/push/route";
import type { InstagramData } from "@/lib/instagram/types";
import { pushSecret, topicFor } from "@/lib/instagram/websub";

const SECRET = "a-long-random-secret";
const request = (body?: unknown) =>
  new Request("http://localhost/x", { method: "POST", ...(body !== undefined && { body: JSON.stringify(body) }) });
const at = (id: string) => ({ params: Promise.resolve({ id }) });
const read = async () => (await (await GET()).json()) as InstagramData;

beforeEach(() => {
  auth.signedIn = true;
  background.work = [];
  vi.stubEnv("YOUTUBE_API_KEY", "");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
  vi.stubEnv("CRON_SECRET", SECRET);
});
afterEach(() => vi.unstubAllEnvs());

describe("instagram routes", () => {
  it("need a sign-in", async () => {
    auth.signedIn = false;
    const responses = [
      await GET(), await setLink(request({})), await upload(request({})), await addItem(request({})),
      await DELETE(request(), at("x")), await itemAction(request({}), at("x")), await decide(request({}), at("x")),
    ];
    for (const response of responses) expect(response.status).toBe(401);
    expect(background.work).toEqual([]);
  });

  it("show every state on sample data, and checking for videos changes nothing", async () => {
    const data = await read();
    expect(data.demo).toBe(true);
    expect(data.items.map((i) => i.status).sort()).toEqual(["failed", "posted", "waiting"]);
    expect(data.unmatched).toHaveLength(1);
    await Promise.all(background.work.map((work) => work()));
    expect(await read()).toEqual(data);
  });

  it("explain bad requests", async () => {
    for (const body of [undefined, null, 5, {}, { channelId: "x" }]) {
      expect((await setLink(request(body))).status).toBe(400);
      expect((await addItem(request(body))).status).toBe(400);
      expect((await itemAction(request(body), at("sample-failed"))).status).toBe(400);
      expect((await decide(request(body), at("x"))).status).toBe(400);
    }
    expect((await DELETE(request(), at("nope"))).status).toBe(404);
    const noStorage = await upload(request({}));
    expect(noStorage.status).toBe(500);
    expect((await noStorage.json()).error).toMatch(/README/);
  });

  it("start posting after a retry or a choice, and add, link and remove", async () => {
    const before = await read();
    background.work = [];
    const retried = (await (await itemAction(request({ action: "retry" }), at("sample-failed"))).json()) as InstagramData;
    expect(retried.items.find((i) => i.id === "sample-failed")?.status).toBe("processing");
    expect(background.work).toHaveLength(1);

    const [{ videoId, channelId }] = before.unmatched;
    expect((await decide(request({ itemId: "sample-waiting" }), at(videoId))).status).toBe(200);
    expect(background.work).toHaveLength(2);

    const file = { channelId, url: "demo:1", fileName: "a.mp4", size: 5, duration: 30, title: null };
    const added = await addItem(request(file));
    expect(added.status).toBe(201);
    const item = ((await added.json()) as InstagramData).items.find((i) => i.fileName === "a.mp4")!;
    expect(((await (await DELETE(request(), at(item.id))).json()) as InstagramData).items).toHaveLength(3);

    const unlinked = (await (await setLink(request({ channelId, accountId: null }))).json()) as InstagramData;
    expect(unlinked.links).toHaveLength(1);
    expect((await addItem(request(file))).status).toBe(409);
  });

  it("name a missing API key on Vercel instead of showing sample data", async () => {
    vi.stubEnv("VERCEL", "1");
    const response = await GET();
    expect(response.status).toBe(500);
    expect((await response.json()).error).toMatch(/YOUTUBE_API_KEY/);
  });
});

describe("YouTube's notices", () => {
  const channelId = "UCaaaaaaaaaaaaaaaaaaaaaa";
  const xml = `<feed><entry><yt:videoId>abcdefghijk</yt:videoId><yt:channelId>${channelId}</yt:channelId></entry></feed>`;
  const notice = (signature?: string, body = xml) =>
    push(new Request("http://localhost/x", { method: "POST", body, headers: signature ? { "x-hub-signature": signature } : {} }));
  const sign = (secret: string) => `sha1=${createHmac("sha1", secret).update(xml).digest("hex")}`;

  it("are only acted on when signed", async () => {
    for (const signature of [undefined, "sha1=00", sign("wrong"), sign(SECRET)]) {
      expect((await notice(signature)).status).toBe(204);
    }
    vi.stubEnv("CRON_SECRET", "");
    await notice(sign(pushSecret("")));
    expect(background.work).toEqual([]);

    vi.stubEnv("CRON_SECRET", SECRET);
    expect((await notice(sign(pushSecret(SECRET)))).status).toBe(204);
    expect(background.work).toHaveLength(1);
  });

  it("are confirmed only for connected channels", async () => {
    const ask = (id: string, mode = "subscribe") =>
      confirm(new Request(`http://localhost/x?${new URLSearchParams({
        "hub.mode": mode, "hub.topic": topicFor(id), "hub.challenge": "<b>42</b>",
      })}`));
    const { links } = await read();
    const yes = await ask(links[0].channelId);
    expect(yes.status).toBe(200);
    expect(yes.headers.get("content-type")).toMatch("text/plain");
    expect(await yes.text()).toBe("<b>42</b>");
    expect((await ask(links[0].channelId, "unsubscribe")).status).toBe(404);
    expect((await ask(channelId)).status).toBe(404);
    expect((await confirm(new Request("http://localhost/x"))).status).toBe(404);
  });
});
