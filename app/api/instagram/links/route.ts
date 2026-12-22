import { ServiceError } from "@/lib/service";
import { readBody, respond } from "../respond";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function PUT(request: Request) {
  return respond(async (service) => {
    const { channelId, accountId } = await readBody(request);
    if (typeof channelId !== "string" || (accountId !== null && typeof accountId !== "string")) {
      throw new ServiceError(400, "Choose a channel and an account.");
    }
    await service.setLink(channelId, accountId);
  });
}
