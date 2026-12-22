import { describe, expect, it, vi } from "vitest";
import { createInstagram } from "@/lib/instagram/client";
import { InstagramError } from "@/lib/instagram/types";

const TOKEN = "test_token_123";
const ACCOUNT = "12345678901";
const CONTAINER = "99988877766";
const MEDIA = "11122233344";

type MockHandler = (url: URL, init: RequestInit | undefined) => Response | object;

function fakeInstagram(handler: MockHandler, token = TOKEN) {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const result = handler(url, init);
    return result instanceof Response ? result : Response.json(result);
  });
  return { mock, client: createInstagram(token, mock as unknown as typeof fetch) };
}

describe("Unified login keys", () => {
  const UNIFIED = "EAAunified123";
  const host = (call: unknown[]) => new URL(String(call[0])).host;

  it("use graph.facebook.com for every request", async () => {
    const { client, mock } = fakeInstagram(
      () => ({ id: "1", status_code: "FINISHED", permalink: "https://x/", data: [{ id: "1", username: "u" }] }),
      UNIFIED,
    );
    await client.accounts();
    await client.createReel({ accountId: ACCOUNT, videoUrl: "https://v.com/v.mp4", caption: "cap" });
    await client.containerStatus(CONTAINER);
    await client.publish({ accountId: ACCOUNT, containerId: CONTAINER });
    await client.permalink(MEDIA);
    expect(mock.mock.calls.map(host)).toEqual(Array(5).fill("graph.facebook.com"));
  });

  it("list every account they cover", async () => {
    const { client, mock } = fakeInstagram(
      () => new Response('{"data":[{"id":"17841400000000001","username":"a"},{"id":17841400000000003,"username":"b"}],"paging":{}}'),
      UNIFIED,
    );
    expect(await client.accounts()).toEqual([
      { id: "17841400000000001", username: "a" },
      { id: "17841400000000003", username: "b" },
    ]);
    expect(new URL(String(mock.mock.calls[0][0])).pathname).toBe("/v27.0/me/assigned_instagram_accounts");
  });

  it("explain what to do when they cover no account", async () => {
    const { client } = fakeInstagram(() => ({ data: [] }), UNIFIED);
    await expect(client.accounts()).rejects.toMatchObject({
      kind: "rejected",
      message: expect.stringContaining("business_management"),
    });
  });

  it("are checked instead of renewed, and stay the same", async () => {
    const { client, mock } = fakeInstagram(() => ({ data: [{ id: "1", username: "u" }] }), UNIFIED);
    expect(await client.refreshToken()).toBe(UNIFIED);
    expect(String(mock.mock.calls[0][0])).not.toContain("refresh_access_token");
  });

  it("name their own permission when they may not post", async () => {
    const { client } = fakeInstagram(() => Response.json({ error: { code: 10 } }, { status: 400 }), UNIFIED);
    await expect(client.accounts()).rejects.toMatchObject({ message: expect.stringContaining(" instagram_content_publish ") });
  });
});

describe("accounts", () => {
  it("returns id and username from a plain object", async () => {
    const { client } = fakeInstagram(() => ({ user_id: ACCOUNT, username: "myuser" }));
    expect(await client.accounts()).toEqual([{ id: ACCOUNT, username: "myuser" }]);
  });

  it("accepts a data-array response", async () => {
    const { client } = fakeInstagram(() => ({ data: [{ user_id: ACCOUNT, username: "u" }] }));
    expect(await client.accounts()).toMatchObject([{ id: ACCOUNT }]);
  });

  it("handles a large integer user_id without losing precision", async () => {
    // 9999999999999999 > Number.MAX_SAFE_INTEGER
    const { client } = fakeInstagram(() =>
      new Response('{"user_id":9999999999999999,"username":"u"}'),
    );
    const [{ id }] = await client.accounts();
    expect(id).toBe("9999999999999999");
  });

  it("sends access_token as a query param, never in the URL path", async () => {
    const { client, mock } = fakeInstagram(() => ({ user_id: "1", username: "u" }));
    await client.accounts();
    const [url] = mock.mock.calls[0];
    expect(new URL(String(url)).searchParams.get("access_token")).toBe(TOKEN);
    expect(String(url).replace(TOKEN, "")).not.toContain("test_token");
  });
});

describe("createReel", () => {
  it("POSTs to the media endpoint and returns the container id", async () => {
    const { client, mock } = fakeInstagram(() => ({ id: CONTAINER }));
    const result = await client.createReel({ accountId: ACCOUNT, videoUrl: "https://v.com/v.mp4", caption: "cap" });
    expect(result).toBe(CONTAINER);
    const [url, init] = mock.mock.calls[0];
    expect(String(url)).toContain(`/${ACCOUNT}/media`);
    expect(init?.method).toBe("POST");
    const body = JSON.parse(String(init?.body));
    expect(body.media_type).toBe("REELS");
    expect(body.caption).toBe("cap");
  });

  it("handles a large integer container id", async () => {
    const { client } = fakeInstagram(() =>
      new Response('{"id":9999999999999999}'),
    );
    const result = await client.createReel({ accountId: ACCOUNT, videoUrl: "https://v/v", caption: "" });
    expect(result).toBe("9999999999999999");
  });
});

describe("containerStatus", () => {
  it("returns the status code and detail", async () => {
    const { client } = fakeInstagram(() => ({ status_code: "FINISHED", status: "Video is ready" }));
    expect(await client.containerStatus(CONTAINER)).toEqual({ code: "FINISHED", detail: "Video is ready" });
  });

  it("omits detail when status field is absent", async () => {
    const { client } = fakeInstagram(() => ({ status_code: "IN_PROGRESS" }));
    const result = await client.containerStatus(CONTAINER);
    expect(result.code).toBe("IN_PROGRESS");
    expect(result.detail).toBeUndefined();
  });
});

describe("unusable replies", () => {
  it("does not guess when the container status is unknown", async () => {
    const { client } = fakeInstagram(() => ({ status_code: "SOMETHING_NEW" }));
    await expect(client.containerStatus(CONTAINER)).rejects.toMatchObject({ kind: "temporary" });
  });

  it("does not return an empty key from a refresh", async () => {
    const { client } = fakeInstagram(() => ({ expires_in: 5184000 }));
    await expect(client.refreshToken()).rejects.toMatchObject({ kind: "temporary" });
  });

  it("does not return an account without an id", async () => {
    const { client } = fakeInstagram(() => ({ username: "u" }));
    await expect(client.accounts()).rejects.toMatchObject({ kind: "temporary" });
  });
});

describe("publish", () => {
  it("POSTs to media_publish and returns the media id", async () => {
    const { client, mock } = fakeInstagram(() => ({ id: MEDIA }));
    const result = await client.publish({ accountId: ACCOUNT, containerId: CONTAINER });
    expect(result).toBe(MEDIA);
    const [url, init] = mock.mock.calls[0];
    expect(String(url)).toContain(`/${ACCOUNT}/media_publish`);
    expect(JSON.parse(String(init?.body)).creation_id).toBe(CONTAINER);
  });
});

describe("permalink", () => {
  it("returns the permalink string", async () => {
    const { client } = fakeInstagram(() => ({ permalink: "https://www.instagram.com/p/abc/" }));
    expect(await client.permalink(MEDIA)).toBe("https://www.instagram.com/p/abc/");
  });

  it("returns null when permalink field is absent", async () => {
    const { client } = fakeInstagram(() => ({}));
    expect(await client.permalink(MEDIA)).toBeNull();
  });
});

describe("refreshToken", () => {
  it("calls the unversioned refresh endpoint", async () => {
    const { client, mock } = fakeInstagram(() => ({
      access_token: "new_token",
      token_type: "bearer",
      expires_in: 5184000,
    }));
    const result = await client.refreshToken();
    expect(result).toBe("new_token");
    const [url] = mock.mock.calls[0];
    expect(String(url)).toContain("refresh_access_token");
    expect(String(url)).not.toContain("v27.0");
    expect(String(url)).toMatch(/^https:\/\/graph\.instagram\.com\//);
  });
});

describe("error mapping", () => {
  function failWith(code: number, extra?: Partial<{ is_transient: boolean; error_subcode: number; message: string }>) {
    return fakeInstagram(() =>
      Response.json({ error: { code, message: "err", ...extra } }, { status: 400 }),
    ).client.accounts();
  }

  it("maps code 190 to auth", async () => {
    const err = await failWith(190).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstagramError);
    expect((err as InstagramError).kind).toBe("auth");
  });

  it("maps code 102 to auth", async () => {
    const err = await failWith(102).catch((e: unknown) => e);
    expect((err as InstagramError).kind).toBe("auth");
  });

  it("maps is_transient to temporary", async () => {
    const err = await failWith(99, { is_transient: true }).catch((e: unknown) => e);
    expect((err as InstagramError).kind).toBe("temporary");
  });

  it("maps code 4 to temporary", async () => {
    const err = await failWith(4).catch((e: unknown) => e);
    expect((err as InstagramError).kind).toBe("temporary");
  });

  it("maps code 10 to rejected with permission message", async () => {
    const err = await failWith(10).catch((e: unknown) => e);
    expect((err as InstagramError).kind).toBe("rejected");
    expect((err as InstagramError).message).toContain("instagram_business_content_publish");
  });

  it("maps code 200-299 to rejected with permission message", async () => {
    const err = await failWith(200).catch((e: unknown) => e);
    expect((err as InstagramError).kind).toBe("rejected");
    expect((err as InstagramError).message).toContain("instagram_business_content_publish");
  });

  it.each([
    [9, 2207042, "rejected", "daily"],
    [25, 2207050, "rejected", "restricted"],
    // Code 4 alone is a rate limit; with this subcode a retry would make things worse.
    [4, 2207051, "rejected", "spam"],
    [24, 2207008, "temporary", ""],
    [9007, 2207027, "temporary", "preparing"],
  ])("maps code %i with subcode %i to %s", async (code, error_subcode, kind, text) => {
    const err = await failWith(code, { error_subcode }).catch((e: unknown) => e);
    expect((err as InstagramError).kind).toBe(kind);
    expect((err as InstagramError).message).toContain(text);
  });

  it("maps HTTP 429 to temporary", async () => {
    const { client } = fakeInstagram(() => Response.json({}, { status: 429 }));
    await expect(client.accounts()).rejects.toMatchObject({ kind: "temporary" });
  });

  it("maps 5xx to temporary", async () => {
    const { client } = fakeInstagram(() => Response.json({}, { status: 503 }));
    const err = await client.accounts().catch((e: unknown) => e);
    expect((err as InstagramError).kind).toBe("temporary");
  });

  it("maps a network failure to temporary", async () => {
    const badFetch = vi.fn(async () => { throw new Error("ECONNREFUSED"); });
    const client = createInstagram(TOKEN, badFetch as unknown as typeof fetch);
    const err = await client.accounts().catch((e: unknown) => e);
    expect((err as InstagramError).kind).toBe("temporary");
  });

  it("never includes the token in an error message", async () => {
    const { client } = fakeInstagram(() =>
      Response.json(
        { error: { code: 999, message: `bad token ${TOKEN}` } },
        { status: 400 },
      ),
    );
    const err = await client.accounts().catch((e: unknown) => e);
    expect((err as InstagramError).message).not.toContain(TOKEN);
  });
});
