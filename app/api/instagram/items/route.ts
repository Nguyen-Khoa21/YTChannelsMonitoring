import type { NewItem } from "@/lib/instagram/types";
import { ServiceError } from "@/lib/service";
import { readBody, respond } from "../respond";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const isNewItem = (body: object): body is NewItem => {
  const { channelId, url, fileName, size, duration, title } = body as Partial<Record<keyof NewItem, unknown>>;
  return (
    typeof channelId === "string" &&
    typeof url === "string" &&
    typeof fileName === "string" &&
    typeof size === "number" &&
    typeof duration === "number" &&
    (title === null || typeof title === "string")
  );
};

export async function POST(request: Request) {
  return respond(async (service) => {
    const body = await readBody(request);
    if (!isNewItem(body)) throw new ServiceError(400, "Some details of the file are missing.");
    await service.addItem(body);
  }, 201);
}
