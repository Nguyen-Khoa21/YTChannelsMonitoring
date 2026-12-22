import { createHash, timingSafeEqual } from "node:crypto";
import { errorResponse, json, saveDailySnapshots } from "@/lib/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const digest = (text: string) => createHash("sha256").update(text).digest();

/** Vercel calls this once a day with CRON_SECRET as a bearer token. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const sent = request.headers.get("authorization") ?? "";
  if (!secret || !timingSafeEqual(digest(sent), digest(`Bearer ${secret}`))) {
    return json({ error: "Not allowed." }, 401);
  }
  try {
    return json({ ok: true, saved: await saveDailySnapshots() });
  } catch (error) {
    return errorResponse(error);
  }
}
