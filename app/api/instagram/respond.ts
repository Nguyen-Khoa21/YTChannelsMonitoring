import { isSignedIn } from "@/lib/auth";
import { getInstagramService } from "@/lib/instagram/live";
import type { InstagramService } from "@/lib/instagram/service";
import { errorResponse, json } from "@/lib/service";

/** For signed-in users only. Makes the change, then answers with the whole page's data. */
export async function respond(change: (service: InstagramService) => Promise<void> | void, status = 200) {
  try {
    if (!(await isSignedIn())) return json({ error: "Please sign in." }, 401);
    const service = await getInstagramService();
    await change(service);
    return json(await service.getData(), status);
  } catch (error) {
    return errorResponse(error);
  }
}

/** The request's JSON object, or an empty one for anything else. */
export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
}
