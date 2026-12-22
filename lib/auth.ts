import "server-only";
import { cookies } from "next/headers";
import { SESSION_COOKIE, verifySession } from "./session";

/** "open" only happens on your own computer; a hosted copy always needs a password. */
export function authMode(): "password" | "open" | "unconfigured" {
  if (process.env.DASHBOARD_PASSWORD) return "password";
  return process.env.VERCEL || process.env.NODE_ENV === "production" ? "unconfigured" : "open";
}

export async function isSignedIn(): Promise<boolean> {
  const mode = authMode();
  if (mode !== "password") return mode === "open";
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return verifySession(token, process.env.DASHBOARD_PASSWORD!);
}
