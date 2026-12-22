import type { ContainerStatus, InstagramClient } from "./types";
import { InstagramError } from "./types";

const VERSION = "v27.0";

/**
 * Meta issues two kinds of key, and each works only on its own host. Newer apps offer "Unified
 * login", whose keys start with EAA; "Instagram login" keys start with IG.
 * https://developers.facebook.com/documentation/instagram-platform/overview
 */
const isUnified = (token: string) => token.startsWith("EAA");

const NO_ACCOUNTS =
  "This access key has no Instagram account. Create it again and select your Instagram account when Meta asks. " +
  "If that doesn't help, add the business_management permission first.";

const AUTH_CODES = new Set([190, 102]);
/** Server trouble, rate limits, and media Instagram has not finished fetching. */
const TEMPORARY_CODES = new Set([-2, -1, 1, 2, 4, 17, 32, 613]);

const BUSY = "Instagram is busy right now. Try again shortly.";
const UNREADABLE = "Instagram sent an unreadable reply.";

/** https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/error-codes */
const SUBCODES: Record<number, ["temporary" | "rejected", string]> = {
  2207008: ["temporary", BUSY], // the container is not visible yet
  2207027: ["temporary", "Instagram is still preparing the video."],
  2207042: ["rejected", "Instagram's daily posting limit is reached. Try again tomorrow."],
  2207050: ["rejected", "Instagram has restricted this account. Open the Instagram app and follow what it asks."],
  2207051: ["rejected", "Instagram blocked this post as possible spam. Wait a while before trying again."],
};

type GraphError = {
  message?: string;
  type?: string;
  code?: number;
  error_subcode?: number;
  error_user_title?: string;
  error_user_msg?: string;
  is_transient?: boolean;
};

const STATUS_CODES: ContainerStatus["code"][] = ["IN_PROGRESS", "FINISHED", "PUBLISHED", "ERROR", "EXPIRED"];

/** Redact all occurrences of the token from a string. */
function redact(msg: string, token: string): string {
  if (!token || !msg.includes(token)) return msg;
  return msg.split(token).join("[token]");
}

function mapGraphError(status: number, err: GraphError, token: string): InstagramError {
  const known = SUBCODES[err.error_subcode ?? 0];
  if (known) return new InstagramError(...known);

  const code = err.code ?? 0;
  if (AUTH_CODES.has(code)) {
    return new InstagramError(
      "auth",
      "The Instagram access key no longer works. Create a new one and update INSTAGRAM_TOKENS in Vercel.",
    );
  }
  if (code === 10 || (code >= 200 && code <= 299)) {
    return new InstagramError(
      "rejected",
      `The access key may not post. Create it again with the ${
        isUnified(token) ? "instagram_content_publish" : "instagram_business_content_publish"
      } permission.`,
    );
  }
  if (err.is_transient || status === 429 || status >= 500 || TEMPORARY_CODES.has(code)) {
    return new InstagramError("temporary", BUSY);
  }
  return new InstagramError(
    "rejected",
    redact(err.error_user_msg || err.message || "Instagram rejected the request.", token),
  );
}

function parse(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object") return value as Record<string, unknown>;
  } catch {
    // reported below
  }
  throw new InstagramError("temporary", UNREADABLE);
}

/**
 * Extract the id from a JSON response body received as text.
 * Handles ids that arrive as JSON numbers beyond Number.MAX_SAFE_INTEGER.
 */
function extractId(text: string): string {
  return /"id"\s*:\s*"?([^",}\s]+)/.exec(text)?.[1] ?? "";
}

export function createInstagram(token: string, fetchImpl: typeof fetch = fetch): InstagramClient {
  const unified = isUnified(token);
  const base = unified ? "https://graph.facebook.com" : "https://graph.instagram.com";

  /** Returns the body as text, because ids can be too large for JSON numbers. */
  async function send(url: URL, init: RequestInit, timeoutMs: number): Promise<string> {
    let response: Response;
    let text: string;
    try {
      response = await fetchImpl(url.toString(), {
        ...init,
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await response.text();
    } catch {
      throw new InstagramError("temporary", "Could not reach Instagram. Try again shortly.");
    }
    if (response.ok) return text;
    let body: { error?: GraphError } | null = null;
    try {
      body = JSON.parse(text);
    } catch {
      // the status alone decides
    }
    throw mapGraphError(response.status, body?.error ?? {}, token);
  }

  function get(path: string, params: Record<string, string>): Promise<string> {
    const url = new URL(`${base}/${path}`);
    url.searchParams.set("access_token", token);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    return send(url, {}, 15_000);
  }

  function post(path: string, body: Record<string, unknown>, timeoutMs = 15_000): Promise<string> {
    return send(
      new URL(`${base}/${path}`),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, access_token: token }),
      },
      timeoutMs,
    );
  }

  async function accounts(): Promise<{ id: string; username: string }[]> {
    const text = unified
      ? await get(`${VERSION}/me/assigned_instagram_accounts`, { fields: "id,username", limit: "100" })
      : await get(`${VERSION}/me`, { fields: "user_id,username" });
    // Quote numeric ids before parsing, because they can be too large for JSON numbers.
    const obj = parse(text.replace(/("(?:user_)?id"\s*:\s*)(\d+)/g, '$1"$2"'));
    if (unified && !Array.isArray(obj.data)) throw new InstagramError("temporary", UNREADABLE);
    const found = (Array.isArray(obj.data) ? obj.data : [obj]) as Record<string, unknown>[];
    if (found.length === 0) throw new InstagramError("rejected", NO_ACCOUNTS);
    return found.map((account) => {
      const id = String(account.user_id ?? account.id ?? "");
      const username = String(account.username ?? "");
      if (!id || !username) throw new InstagramError("temporary", UNREADABLE);
      return { id, username };
    });
  }

  async function createReel(input: {
    accountId: string;
    videoUrl: string;
    caption: string;
  }): Promise<string> {
    const text = await post(`${VERSION}/${input.accountId}/media`, {
      media_type: "REELS",
      video_url: input.videoUrl,
      caption: input.caption,
    });
    const id = extractId(text);
    if (!id) throw new InstagramError("temporary", "Instagram did not return a container ID.");
    return id;
  }

  async function containerStatus(containerId: string): Promise<ContainerStatus> {
    const text = await get(`${VERSION}/${containerId}`, { fields: "status_code,status" });
    const obj = parse(text);
    const code = STATUS_CODES.find((c) => c === obj.status_code);
    if (!code) throw new InstagramError("temporary", UNREADABLE);
    const detail = obj.status ? String(obj.status) : undefined;
    return { code, ...(detail !== undefined && { detail }) };
  }

  async function publish(input: { accountId: string; containerId: string }): Promise<string> {
    const text = await post(
      `${VERSION}/${input.accountId}/media_publish`,
      { creation_id: input.containerId },
      30_000,
    );
    const id = extractId(text);
    if (!id) throw new InstagramError("temporary", "Instagram did not return a media ID.");
    return id;
  }

  async function permalink(mediaId: string): Promise<string | null> {
    const text = await get(`${VERSION}/${mediaId}`, { fields: "permalink" });
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(text);
    } catch {
      return null;
    }
    return obj.permalink ? String(obj.permalink) : null;
  }

  async function refreshToken(): Promise<string> {
    if (unified) {
      // Renewing these needs the app's secret, so they are created without an end date instead.
      await accounts();
      return token;
    }
    // This endpoint is not versioned
    const obj = parse(await get("refresh_access_token", { grant_type: "ig_refresh_token" }));
    if (typeof obj.access_token !== "string" || !obj.access_token) {
      throw new InstagramError("temporary", UNREADABLE);
    }
    return obj.access_token;
  }

  return { accounts, createReel, containerStatus, publish, permalink, refreshToken };
}
