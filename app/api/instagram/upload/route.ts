import type { HandleUploadBody } from "@vercel/blob/client";
import { isSignedIn } from "@/lib/auth";
import { authorizeUpload } from "@/lib/instagram/files";
import { getInstagramService } from "@/lib/instagram/live";
import { errorResponse, json } from "@/lib/service";
import { SetupError } from "@/lib/store";
import { readBody } from "../respond";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    if (!(await isSignedIn())) return json({ error: "Please sign in." }, 401);
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      throw new SetupError("No file storage is connected. The README explains how to add it in Vercel.");
    }
    const body = (await readBody(request)) as unknown as HandleUploadBody;
    const service = await getInstagramService();
    return json(await authorizeUpload(request, body, await service.storageUsed()));
  } catch (error) {
    return errorResponse(error);
  }
}
