import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  channelOfTopic,
  parseNotice,
  pushSecret,
  requestSubscription,
  topicFor,
  validSignature,
} from "@/lib/instagram/websub";

const CH = "UCaaaaaaaaaaaaaaaaaaaaa1";

describe("topicFor / channelOfTopic", () => {
  it("round-trips a channel id", () => {
    expect(channelOfTopic(topicFor(CH))).toBe(CH);
  });

  it("accepts the alternate /feeds/videos.xml path", () => {
    expect(channelOfTopic(`https://www.youtube.com/feeds/videos.xml?channel_id=${CH}`)).toBe(CH);
  });

  it("returns null for invalid channel ids", () => {
    expect(channelOfTopic("https://www.youtube.com/xml/feeds/videos.xml?channel_id=bad")).toBeNull();
    expect(channelOfTopic("https://www.youtube.com/xml/feeds/videos.xml?channel_id=UCshort")).toBeNull();
    expect(channelOfTopic("https://example.com")).toBeNull();
  });
});

describe("pushSecret", () => {
  it("produces a 32-char hex string", () => {
    const s = pushSecret("cron-secret");
    expect(s).toHaveLength(32);
    expect(/^[0-9a-f]+$/.test(s)).toBe(true);
  });

  it("is deterministic", () => {
    expect(pushSecret("abc")).toBe(pushSecret("abc"));
  });

  it("differs from the input", () => {
    const cron = "my-cron-secret";
    expect(pushSecret(cron)).not.toBe(cron);
    expect(pushSecret(cron)).not.toContain(cron);
  });
});

describe("requestSubscription", () => {
  it("POSTs form data to the hub and resolves on 2xx", async () => {
    const mockFetch = vi.fn(async () => new Response("", { status: 202 }));
    await requestSubscription({ callback: "https://cb/", channelId: CH, secret: "s", fetchImpl: mockFetch as unknown as typeof fetch });
    expect(mockFetch).toHaveBeenCalledOnce();
    const calls = mockFetch.mock.calls as unknown as [string, RequestInit][];
    const [url, init] = calls[0];
    expect(String(url)).toContain("pubsubhubbub");
    expect(String(init?.body)).toContain("hub.mode=subscribe");
    expect(String(init?.body)).toContain(encodeURIComponent(CH));
  });

  it("throws on non-2xx", async () => {
    const mockFetch = vi.fn(async () => new Response("bad", { status: 422 }));
    await expect(
      requestSubscription({ callback: "https://cb/", channelId: CH, secret: "s", fetchImpl: mockFetch as unknown as typeof fetch }),
    ).rejects.toThrow(/422/);
  });

  it("sends unsubscribe mode when specified", async () => {
    const mockFetch = vi.fn(async () => new Response("", { status: 200 }));
    await requestSubscription({ callback: "https://cb/", channelId: CH, secret: "s", mode: "unsubscribe", fetchImpl: mockFetch as unknown as typeof fetch });
    const calls2 = mockFetch.mock.calls as unknown as [string, RequestInit][];
    expect(String(calls2[0][1]?.body)).toContain("hub.mode=unsubscribe");
  });
});

describe("validSignature", () => {
  function sign(body: string, secret: string, algo = "sha256"): string {
    const mac = createHmac(algo, secret).update(Buffer.from(body, "utf-8")).digest("hex");
    return `${algo}=${mac}`;
  }

  it("accepts a correct sha256 signature", () => {
    const body = "hello world";
    expect(validSignature(body, sign(body, "secret"), "secret")).toBe(true);
  });

  it("accepts sha1, sha384, sha512", () => {
    const body = "data";
    for (const algo of ["sha1", "sha384", "sha512"]) {
      expect(validSignature(body, sign(body, "s", algo), "s")).toBe(true);
    }
  });

  it("rejects a wrong signature", () => {
    expect(validSignature("body", sign("other", "secret"), "secret")).toBe(false);
  });

  it("rejects a null header", () => {
    expect(validSignature("body", null, "secret")).toBe(false);
  });

  it("rejects malformed headers", () => {
    expect(validSignature("body", "noequalssign", "secret")).toBe(false);
    expect(validSignature("body", "md5=abc123", "secret")).toBe(false);
    expect(validSignature("body", "sha256=xyz", "secret")).toBe(false); // non-hex
  });

  it("works on Uint8Array body", () => {
    const body = new TextEncoder().encode("bytes");
    const mac = createHmac("sha256", "s").update(Buffer.from(body)).digest("hex");
    expect(validSignature(body, `sha256=${mac}`, "s")).toBe(true);
  });
});

describe("parseNotice", () => {
  const VID = "dQw4w9WgXcQ";

  function entry(videoId: string, channelId: string): string {
    return `<entry><yt:videoId>${videoId}</yt:videoId><yt:channelId>${channelId}</yt:channelId></entry>`;
  }

  it("parses a simple notification", () => {
    const xml = `<feed>${entry(VID, CH)}</feed>`;
    expect(parseNotice(xml)).toEqual([{ videoId: VID, channelId: CH }]);
  });

  it("ignores at:deleted-entry elements", () => {
    const xml = `<feed><at:deleted-entry><yt:videoId>${VID}</yt:videoId><yt:channelId>${CH}</yt:channelId></at:deleted-entry>${entry(VID, CH)}</feed>`;
    expect(parseNotice(xml)).toHaveLength(1);
  });

  it("filters entries with invalid ids", () => {
    const xml = `<feed>${entry("short", CH)}${entry(VID, "UCbad")}${entry(VID, CH)}</feed>`;
    expect(parseNotice(xml)).toHaveLength(1);
  });

  it("caps at 50 entries", () => {
    const xml = `<feed>${Array.from({ length: 60 }, () => entry(VID, CH)).join("")}</feed>`;
    expect(parseNotice(xml)).toHaveLength(50);
  });

  it("throws when input exceeds 1 MB", () => {
    expect(() => parseNotice("x".repeat(1_048_577))).toThrow();
  });

  it("returns empty array for empty feed", () => {
    expect(parseNotice("<feed></feed>")).toEqual([]);
  });
});
