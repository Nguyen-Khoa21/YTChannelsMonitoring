/** Takes one matched file through Instagram: prepare, wait, publish, clean up. */
import { InstagramError, type ContainerStatus, type InstagramClient, type StoredItem } from "./types";
import type { InstagramDeps } from "./service";

export const ITEMS = "ig:items";
/** Longer than a server function can run, so a crashed run still frees the item. */
export const ITEM_LOCK_SECONDS = 330;
export const itemLock = (id: string) => `ig:item:${id}`;

const POLL_MS = 5_000;
const BACKOFF_MS = 10_000;
const MAX_ATTEMPTS = 5;
const STUCK_MS = 60 * 60_000;
/** Instagram drops an unpublished container after this long. */
const CONTAINER_LIFE_MS = 24 * 60 * 60_000;

const PREPARE_FAILED = "Instagram could not prepare this video.";

/**
 * Works on a processing item until it is posted, has failed, or the deadline is near.
 * Whatever is unfinished stays "processing" for the next run. The container's id is saved
 * before anything is published and its status is read before every publish, so an
 * interrupted run cannot post the same Reel again.
 */
export async function postItem(deps: InstagramDeps, itemId: string, deadline: number): Promise<void> {
  const { store, now, sleep } = deps;
  const owner = await store.lock(itemLock(itemId), ITEM_LOCK_SECONDS);
  if (!owner) return; // another run has it
  try {
    const found = (await store.getRecords<StoredItem>(ITEMS))[itemId];
    if (found?.status === "processing") await run(found);
  } finally {
    await store.unlock(itemLock(itemId), owner);
  }

  async function run(item: StoredItem) {
    const save = async (changes: Partial<StoredItem>) => {
      item = { ...item, ...changes };
      await store.putRecord(ITEMS, itemId, item);
    };
    const fail = (error: string, changes: Partial<StoredItem> = {}) =>
      save({ status: "failed", error, ...changes });
    const containerAge = () => now().getTime() - Date.parse(item.containerAt ?? "");

    for (;;) {
      let wait = POLL_MS;
      try {
        const client = await deps.getClient(item.accountId!);
        if (!item.containerId) {
          if (!item.url) return await fail("The video file is no longer stored. Remove this and add the file again.");
          const containerId = await client.createReel({
            accountId: item.accountId!,
            videoUrl: item.url,
            caption: item.caption ?? "",
          });
          await save({ containerId, containerAt: now().toISOString() });
        }
        const status = await readStatus(client, item.containerId!, containerAge());
        switch (status.code) {
          case "PUBLISHED":
            return await finish(client, null);
          case "FINISHED":
            return await finish(client, await publish(client, item));
          case "ERROR":
            return await fail(status.detail ? `${PREPARE_FAILED} ${status.detail}` : PREPARE_FAILED, {
              containerId: undefined,
            });
          case "EXPIRED":
            await save({ containerId: undefined });
            throw new InstagramError("temporary", "Instagram did not finish this video in time. Try again.");
          case "IN_PROGRESS":
            if (containerAge() > STUCK_MS) {
              return await fail("Instagram spent over an hour preparing this video. Try again.", {
                containerId: undefined,
              });
            }
        }
      } catch (error) {
        // Anything else, such as the database being down, leaves the item for the next run.
        if (!(error instanceof InstagramError)) throw error;
        const attempts = (item.attempts ?? 0) + 1;
        if (error.kind !== "temporary" || attempts >= MAX_ATTEMPTS) return await fail(error.message);
        await save({ attempts });
        wait = BACKOFF_MS * 2 ** (attempts - 1);
      }
      if (now().getTime() + wait >= deadline) return;
      await sleep(wait);
    }

    async function finish(client: InstagramClient, mediaId: string | null) {
      // Saved first: nothing after this may make it look unposted.
      await save({ status: "posted", postedAt: now().toISOString(), error: undefined });
      if (mediaId) {
        const permalink = await client.permalink(mediaId).catch(() => null);
        if (permalink) await save({ permalink });
      }
      if (item.url) {
        try {
          await deps.files.remove(item.url);
          await save({ url: null });
        } catch (error) {
          console.error(`Instagram: could not delete the file of ${itemId}, the daily job will`, error);
        }
      }
    }
  }
}

/** A container Instagram no longer knows, a day after it was made, has expired. */
async function readStatus(client: InstagramClient, id: string, age: number): Promise<ContainerStatus> {
  try {
    return await client.containerStatus(id);
  } catch (error) {
    const gone = error instanceof InstagramError && error.kind === "rejected" && age > CONTAINER_LIFE_MS;
    if (gone) return { code: "EXPIRED" };
    throw error;
  }
}

/** Returns the new post's id, or null when it turns out to be published already. */
async function publish(client: InstagramClient, item: StoredItem): Promise<string | null> {
  const containerId = item.containerId!;
  try {
    return await client.publish({ accountId: item.accountId!, containerId });
  } catch (error) {
    // The post may have gone through even though the answer was an error or never came.
    const status = await client.containerStatus(containerId).catch(() => null);
    if (status?.code === "PUBLISHED") return null;
    throw error;
  }
}
