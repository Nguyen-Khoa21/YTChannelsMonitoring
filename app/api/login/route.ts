import { cookies } from "next/headers";
import { authMode } from "@/lib/auth";
import { SESSION_COOKIE, SESSION_SECONDS, createSession, safeEqual } from "@/lib/session";
import { getStore } from "@/lib/store";

const MAX_ATTEMPTS = 10;
const WINDOW_SECONDS = 15 * 60;

const fail = (error: string, status: number) => Response.json({ error }, { status });

export async function POST(request: Request) {
  const expected = process.env.DASHBOARD_PASSWORD;
  if (!expected) {
    return authMode() === "open"
      ? Response.json({ ok: true })
      : fail("Set DASHBOARD_PASSWORD in your Vercel project, then redeploy.", 503);
  }

  const body = (await request.json().catch(() => null)) as { password?: unknown } | null;
  if (typeof body?.password !== "string") return fail("Enter your password.", 400);

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  try {
    const attempts = await getStore().incr(`login:${ip}`, WINDOW_SECONDS);
    if (attempts > MAX_ATTEMPTS) return fail("Too many tries. Wait 15 minutes, then try again.", 429);
  } catch (error) {
    // Without the counter there is no guessing limit, so refuse rather than allow it.
    console.error("Login limiter unavailable", error);
    return fail("The database isn't reachable. Check that Redis is connected in Vercel.", 503);
  }

  if (!safeEqual(body.password, expected)) return fail("That password isn't right.", 401);

  (await cookies()).set(SESSION_COOKIE, createSession(expected), {
    httpOnly: true,
    secure: Boolean(process.env.VERCEL),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_SECONDS,
  });
  return Response.json({ ok: true });
}
