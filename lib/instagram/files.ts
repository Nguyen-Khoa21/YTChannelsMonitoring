/** Queued videos, kept in Vercel Blob until they are posted. */
import { del, head } from "@vercel/blob";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { ServiceError } from "@/lib/service";
import { LIMITS } from "./types";

/** The browser sends the file straight to Blob; this hands it a one-time permission. */
export async function authorizeUpload(request: Request, body: HandleUploadBody, storageUsed: number) {
  return handleUpload({
    request,
    body,
    onBeforeGenerateToken: async (pathname, clientPayload) => {
      const { size } = JSON.parse(clientPayload ?? "{}") as { size?: unknown };
      if (typeof size !== "number" || !(size > 0)) throw new ServiceError(400, "The file size is missing.");
      if (storageUsed + size > LIMITS.storageBytes) {
        throw new ServiceError(409, "There is not enough storage left. Remove a file from the queue first.");
      }
      const name = pathname.slice(LIMITS.folder.length);
      if (!pathname.startsWith(LIMITS.folder) || !name || name.includes("/")) {
        throw new ServiceError(400, "That file name cannot be used.");
      }
      return {
        allowedContentTypes: [...LIMITS.contentTypes],
        maximumSizeInBytes: LIMITS.maxBytes,
        addRandomSuffix: true,
        // Also clears files that were uploaded but never reached the queue.
        ttlDays: 60,
      };
    },
  });
}

export const blobFiles = {
  /** `head` only finds files in our own store. */
  async check(url: string) {
    const file = await head(url);
    if (!file.pathname.startsWith(LIMITS.folder)) throw new Error("Not a queued video.");
    return { url: file.url, size: file.size };
  },
  remove: (url: string) => del(url),
};
