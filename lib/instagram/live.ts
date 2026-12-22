/** Connects the Instagram queue to the real services, or to sample data without an API key. */
import { youtubeKey } from "@/lib/service";
import { getStore } from "@/lib/store";
import { createYouTube } from "@/lib/youtube";
import { instagramDemoDeps } from "./demo";
import { blobFiles } from "./files";
import { createInstagramService, type InstagramService } from "./service";
import { createAccounts, parseTokens } from "./tokens";
import { pushSecret, requestSubscription } from "./websub";

/** When background work that began now has to stop, inside the routes' maxDuration of 300 s. */
export const workDeadline = () => Date.now() + 260_000;

/** The secret YouTube's hub signs its notices with; null when notices are not set up. */
export const hubSecret = () => (process.env.CRON_SECRET ? pushSecret(process.env.CRON_SECRET) : null);

async function subscribe(channelId: string, mode: "subscribe" | "unsubscribe") {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const secret = hubSecret();
  if (!host || !secret) return; // the hub cannot reach a copy on this computer
  await requestSubscription({ callback: `https://${host}/api/youtube/push`, channelId, secret, mode });
}

export async function getInstagramService(): Promise<InstagramService> {
  const key = youtubeKey();
  if (!key) return createInstagramService(await instagramDemoDeps());

  const store = getStore();
  const tokens = parseTokens(process.env.INSTAGRAM_TOKENS);
  const accounts = createAccounts(store, tokens);
  return createInstagramService({
    store,
    youtube: createYouTube(key),
    accounts: accounts.list,
    getClient: accounts.getClient,
    refreshTokens: accounts.refresh,
    files: blobFiles,
    subscribe,
    setup: { accounts: tokens.length > 0, storage: Boolean(process.env.BLOB_READ_WRITE_TOKEN) },
    demo: false,
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
}
