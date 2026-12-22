import { createHash, timingSafeEqual } from "node:crypto";
import { getInstagramService, workDeadline } from "@/lib/instagram/live";
import { errorResponse, json, saveDailySnapshots } from "@/lib/service";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const digest = (text: string) => createHash("sha256").update(text).digest();

/** Vercel calls this once a day with CRON_SECRET as a bearer token. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const sent = request.headers.get("authorization") ?? "";
  if (!secret || !timingSafeEqual(digest(sent), digest(`Bearer ${secret}`))) {
    return json({ error: "Not allowed." }, 401);
  }
  const deadline = workDeadline();
  // Side by side, so trouble in one never costs the other its daily run.
  const [saved, instagram] = await Promise.allSettled([
    saveDailySnapshots(),
    getInstagramService().then((service) => service.runDaily(deadline)),
  ]);
  if (instagram.status === "rejected") console.error("Daily Instagram run:", instagram.reason);
  if (saved.status === "rejected") return errorResponse(saved.reason);
  return json({ ok: true, saved: saved.value });
}
