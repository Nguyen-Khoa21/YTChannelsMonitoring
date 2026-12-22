import { after } from "next/server";
import { workDeadline } from "@/lib/instagram/live";
import { ServiceError } from "@/lib/service";
import { readBody, respond } from "../../respond";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Context = { params: Promise<{ id: string }> };

export async function DELETE(_request: Request, { params }: Context) {
  return respond(async (service) => service.deleteItem((await params).id));
}

export async function POST(request: Request, { params }: Context) {
  const deadline = workDeadline();
  return respond(async (service) => {
    if ((await readBody(request)).action !== "retry") throw new ServiceError(400, "Unknown action.");
    const { id } = await params;
    await service.retryItem(id);
    after(() => service.post(id, deadline));
  });
}
