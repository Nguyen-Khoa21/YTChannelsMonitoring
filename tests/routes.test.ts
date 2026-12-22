import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ signedIn: true }));
vi.mock("@/lib/auth", () => ({ isSignedIn: async () => auth.signedIn }));

import { DELETE } from "@/app/api/channels/[id]/route";
import { POST } from "@/app/api/channels/route";
import { GET as cron } from "@/app/api/cron/route";
import { GET as stats } from "@/app/api/stats/route";

const SECRET = "a-long-random-secret";
const cronRequest = (authorization?: string) =>
  new Request("http://localhost/api/cron", { headers: authorization ? { authorization } : {} });
const add = (body: string) => POST(new Request("http://localhost/api/channels", { method: "POST", body }));
const remove = (id: string) => DELETE(new Request("http://localhost"), { params: Promise.resolve({ id }) });

beforeEach(() => {
  auth.signedIn = true;
  vi.stubEnv("YOUTUBE_API_KEY", "");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("CRON_SECRET", SECRET);
});
afterEach(() => vi.unstubAllEnvs());

describe("cron", () => {
  it.each([undefined, "", "Bearer ", "Bearer wrong", SECRET])("refuses %j", async (header) => {
    expect((await cron(cronRequest(header))).status).toBe(401);
  });

  it("refuses everyone when no secret is set", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await cron(cronRequest("Bearer "))).status).toBe(401);
    expect((await cron(cronRequest("Bearer undefined"))).status).toBe(401);
  });

  it("saves with the right secret", async () => {
    const response = await cron(cronRequest(`Bearer ${SECRET}`));
    expect(await response.json()).toEqual({ ok: true, saved: 3 });
  });
});

describe("dashboard routes", () => {
  it("need a sign-in", async () => {
    auth.signedIn = false;
    for (const response of [await stats(), await add("{}"), await remove("x")]) {
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: expect.any(String) });
    }
  });

  it("read, add and remove", async () => {
    const response = await stats();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.json()).channels).toHaveLength(3);

    const added = await add(JSON.stringify({ input: "@new" }));
    expect(added.status).toBe(201);
    const { channel } = await added.json();
    expect((await add(JSON.stringify({ input: "@new" }))).status).toBe(409);
    expect((await (await stats()).json()).channels).toHaveLength(4);
    expect(await (await remove(channel.id)).json()).toEqual({ ok: true });
    expect((await remove(channel.id)).status).toBe(404);
  });

  it("explain bad requests", async () => {
    for (const body of ["not json", "null", '{"input":5}', '{"input":""}']) {
      expect((await add(body)).status).toBe(400);
    }
    expect((await add(JSON.stringify({ input: "@missing" }))).status).toBe(404);
  });

  it("name a wrong setting", async () => {
    vi.stubEnv("DASHBOARD_TIMEZONE", "Nope/Nope");
    const response = await stats();
    expect(response.status).toBe(500);
    expect((await response.json()).error).toMatch(/DASHBOARD_TIMEZONE/);
  });
});
