import { createHmac, timingSafeEqual } from "node:crypto";

const HUB = "https://pubsubhubbub.appspot.com/subscribe";
const CHANNEL_ID = /^UC[\w-]{22}$/;
const VIDEO_ID = /^[\w-]{11}$/;

/** YouTube Atom feed URL for a channel. */
export function topicFor(channelId: string): string {
  return `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${channelId}`;
}

/**
 * Extract the channel ID from a YouTube WebSub topic URL.
 * Accepts both /xml/feeds/videos.xml and /feeds/videos.xml paths.
 * Returns null if missing or not a valid UC... id.
 */
export function channelOfTopic(topic: string): string | null {
  const match =
    /^https:\/\/www\.youtube\.com\/(?:xml\/)?feeds\/videos\.xml\?channel_id=([\w-]+)$/.exec(topic);
  if (!match) return null;
  const id = match[1];
  return CHANNEL_ID.test(id) ? id : null;
}

/** Derive a hub secret from the cron secret so the cron secret itself is never sent out. */
export function pushSecret(cronSecret: string): string {
  return createHmac("sha256", cronSecret).update("websub").digest("hex").slice(0, 32);
}

/**
 * Send a subscribe or unsubscribe request to the PubSubHubbub hub.
 * Throws an Error on a non-2xx response.
 */
export async function requestSubscription(opts: {
  callback: string;
  channelId: string;
  secret: string;
  mode?: "subscribe" | "unsubscribe";
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const { callback, channelId, secret, mode = "subscribe", fetchImpl = fetch } = opts;

  const body = new URLSearchParams({
    "hub.callback": callback,
    "hub.topic": topicFor(channelId),
    "hub.verify": "async",
    "hub.mode": mode,
    "hub.secret": secret,
    "hub.lease_seconds": "432000", // 5 days; documented max for this hub
  });

  const response = await fetchImpl(HUB, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(
      `WebSub subscription failed (${response.status}): ${text.slice(0, 200)}`,
    );
  }
}

/**
 * Verify an X-Hub-Signature header against the request body.
 * Supports sha1, sha256, sha384, sha512. Constant-time comparison.
 * Returns false when the header is missing, malformed, or the signature is wrong.
 */
export function validSignature(
  body: string | Uint8Array,
  header: string | null,
  secret: string,
): boolean {
  if (!header) return false;

  const eqIdx = header.indexOf("=");
  if (eqIdx === -1) return false;

  const method = header.slice(0, eqIdx).toLowerCase();
  const receivedHex = header.slice(eqIdx + 1);

  const algos: Record<string, string> = {
    sha1: "sha1",
    sha256: "sha256",
    sha384: "sha384",
    sha512: "sha512",
  };
  const algo = algos[method];
  if (!algo) return false;

  if (!/^[0-9a-f]+$/i.test(receivedHex) || receivedHex.length % 2 !== 0) return false;

  const data: Buffer =
    typeof body === "string" ? Buffer.from(body, "utf-8") : Buffer.from(body);

  const expectedBuf = createHmac(algo, secret).update(data).digest();
  const receivedBuf = Buffer.from(receivedHex, "hex");

  if (receivedBuf.length !== expectedBuf.length) return false;

  return timingSafeEqual(receivedBuf, expectedBuf);
}

/**
 * Parse a YouTube WebSub Atom notification.
 * Returns up to 50 {videoId, channelId} pairs; ignores at:deleted-entry.
 * Throws if the input exceeds 1 MB.
 */
export function parseNotice(xml: string): { videoId: string; channelId: string }[] {
  if (xml.length > 1_048_576) throw new Error("WebSub notification too large.");

  const results: { videoId: string; channelId: string }[] = [];

  // Match <entry>...</entry> blocks; at:deleted-entry uses a different tag name so it is skipped
  for (const entryMatch of xml.matchAll(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/g)) {
    const entry = entryMatch[0];

    const vidMatch = /<yt:videoId>\s*([\w-]+)\s*<\/yt:videoId>/.exec(entry);
    const chanMatch = /<yt:channelId>\s*([\w-]+)\s*<\/yt:channelId>/.exec(entry);

    if (!vidMatch || !chanMatch) continue;

    const videoId = vidMatch[1];
    const channelId = chanMatch[1];

    if (!VIDEO_ID.test(videoId)) continue;
    if (!CHANNEL_ID.test(channelId)) continue;

    results.push({ videoId, channelId });
    if (results.length >= 50) break;
  }

  return results;
}
