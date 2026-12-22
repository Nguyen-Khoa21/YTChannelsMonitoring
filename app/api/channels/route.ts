import { isSignedIn } from "@/lib/auth";
import { addChannel, errorResponse, json } from "@/lib/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    if (!(await isSignedIn())) return json({ error: "Please sign in." }, 401);
    const body = (await request.json().catch(() => null)) as { input?: unknown } | null;
    if (typeof body?.input !== "string") {
      return json({ error: "Enter a channel's @handle or paste a link to its page." }, 400);
    }
    return json({ channel: await addChannel(body.input) }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
