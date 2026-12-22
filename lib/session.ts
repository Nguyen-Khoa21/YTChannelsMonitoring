import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "yt_dash_session";
export const SESSION_SECONDS = 60 * 60 * 24 * 30;

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Compares hashes so neither content nor length leaks through timing. */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b));
}

// The key comes from the password, so changing the password signs everyone out.
const sign = (expires: string, password: string) =>
  createHmac("sha256", `yt-dashboard:${password}`).update(expires).digest("base64url");

export function createSession(password: string, now = Date.now()): string {
  const expires = String(now + SESSION_SECONDS * 1000);
  return `${expires}.${sign(expires, password)}`;
}

export function verifySession(
  token: string | undefined,
  password: string,
  now = Date.now(),
): boolean {
  if (!token) return false;
  const [expires, signature, extra] = token.split(".");
  if (!expires || !signature || extra !== undefined || !/^\d+$/.test(expires)) return false;
  return Number(expires) > now && safeEqual(signature, sign(expires, password));
}
