import { after } from "next/server";
import { workDeadline } from "@/lib/instagram/live";
import { ServiceError } from "@/lib/service";
import { readBody, respond } from "../../respond";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** The user's decision about a video that had no clear match. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const deadline = workDeadline();
  return respond(async (service) => {
    const { id } = await params;
    const { itemId, ignore } = await readBody(request);
    if (ignore === true) return service.skipVideo(id);
    if (typeof itemId !== "string") throw new ServiceError(400, "Choose a file for this video.");
    await service.chooseFile(id, itemId);
    after(() => service.post(itemId, deadline));
  });
}
