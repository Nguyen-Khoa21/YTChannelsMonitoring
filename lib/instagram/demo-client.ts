import type { ContainerStatus, InstagramClient } from "./types";

type ContainerRecord = {
  createdAt: number;
  fail: boolean;
  publishedMediaId: string | null;
};

type DemoInstagramState = {
  containers: Map<string, ContainerRecord>;
};

const KEY = "__demoInstagram" as const;

function getState(): DemoInstagramState {
  const g = globalThis as typeof globalThis & { [KEY]?: DemoInstagramState };
  if (!g[KEY]) g[KEY] = { containers: new Map() };
  return g[KEY]!;
}

/** Deterministic account id derived from the username. */
function accountId(username: string): string {
  return `igdemo_${username.replace(/[^a-zA-Z0-9]/g, "_")}`;
}

/**
 * In-memory Instagram client for demo/development.
 * State lives on globalThis so separate Next.js route bundles agree.
 *
 * Container lifecycle:
 *   createReel  -> IN_PROGRESS
 *   after ~6 s  -> FINISHED (or ERROR when caption contains "[fail]")
 *   publish     -> PUBLISHED
 */
export function createDemoInstagram(username: string): InstagramClient {
  const id = accountId(username);

  async function me() {
    return { id, username };
  }

  async function createReel(input: {
    accountId: string;
    videoUrl: string;
    caption: string;
  }): Promise<string> {
    const state = getState();
    const containerId = `${id}_c${Date.now()}`;
    state.containers.set(containerId, {
      createdAt: Date.now(),
      fail: input.caption.includes("[fail]"),
      publishedMediaId: null,
    });
    return containerId;
  }

  async function containerStatus(containerId: string): Promise<ContainerStatus> {
    const state = getState();
    const rec = state.containers.get(containerId);
    if (!rec) return { code: "EXPIRED" };

    if (rec.publishedMediaId !== null) return { code: "PUBLISHED" };

    const age = Date.now() - rec.createdAt;
    if (age < 6_000) return { code: "IN_PROGRESS" };
    if (rec.fail) return { code: "ERROR", detail: "Demo error triggered by [fail] in caption." };
    return { code: "FINISHED" };
  }

  async function publish(input: {
    accountId: string;
    containerId: string;
  }): Promise<string> {
    const state = getState();
    const mediaId = `${id}_m${Date.now()}`;
    let rec = state.containers.get(input.containerId);
    if (!rec) {
      rec = { createdAt: Date.now() - 10_000, fail: false, publishedMediaId: null };
      state.containers.set(input.containerId, rec);
    }
    rec.publishedMediaId = mediaId;
    return mediaId;
  }

  async function permalink(_mediaId: string): Promise<string | null> {
    return "https://www.instagram.com/";
  }

  async function refreshToken(): Promise<{ token: string; expiresIn: number }> {
    return { token: `demo_token_${id}`, expiresIn: 60 * 24 * 60 * 60 };
  }

  return { me, createReel, containerStatus, publish, permalink, refreshToken };
}
