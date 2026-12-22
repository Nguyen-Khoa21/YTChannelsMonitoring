/** Where YouTube's notification hub reports new videos. There is no sign-in; notices are signed. */
import { after } from "next/server";
import { getInstagramService, hubSecret, workDeadline } from "@/lib/instagram/live";
import { channelOfTopic, parseNotice, validSignature } from "@/lib/instagram/websub";
import { errorResponse } from "@/lib/service";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** The hub checks that we asked for this. Repeating its challenge confirms it. */
export async function GET(request: Request) {
  try {
    const query = new URL(request.url).searchParams;
    const channelId = channelOfTopic(query.get("hub.topic") ?? "");
    const challenge = query.get("hub.challenge");
    const service = await getInstagramService();
    if (!channelId || !challenge || !(await service.wantsNotices(channelId, query.get("hub.mode") ?? ""))) {
      return new Response(null, { status: 404 });
    }
    return new Response(challenge, { headers: { "Content-Type": "text/plain" } });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  const deadline = workDeadline();
  const received = new Response(null, { status: 204 });
  try {
    const body = new Uint8Array(await request.arrayBuffer());
    const secret = hubSecret();
    // The hub expects a normal answer even for a notice we throw away.
    if (!secret || !validSignature(body, request.headers.get("x-hub-signature"), secret)) return received;
    const entries = parseNotice(new TextDecoder().decode(body));
    if (entries.length === 0) return received;
    const service = await getInstagramService();
    after(() => service.handleNotice(entries, deadline));
    return received;
  } catch (error) {
    // An error status makes the hub send the notice again later.
    return errorResponse(error);
  }
}
