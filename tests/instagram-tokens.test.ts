import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAccounts, parseTokens } from "@/lib/instagram/tokens";
import { memoryStore } from "@/lib/store";

const DAY = 86_400_000;

function setup(envTokens: string[]) {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-01-10T03:00:00Z") });
  /** Token -> account. A token that is not here is refused. */
  const valid = new Map([["one", "ig1"], ["one-b", "ig1"], ["two", "ig2"]]);
  let down = false;
  const used: string[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (down) return new Response("oops", { status: 500 });
    const url = new URL(String(input));
    const sent = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "");
    const token = url.searchParams.get("access_token") ?? sent ?? "";
    used.push(token);
    const account = valid.get(token);
    if (!account) return Response.json({ error: { code: 190, message: "expired" } }, { status: 400 });
    if (url.pathname.endsWith("/assigned_instagram_accounts")) {
      return Response.json({ data: account.split(",").map((id) => ({ id, username: `name-${id}` })) });
    }
    if (url.pathname.includes("refresh")) {
      valid.set(`${token}+`, account);
      return Response.json({ access_token: `${token}+`, token_type: "bearer", expires_in: 5_184_000 });
    }
    return Response.json({ user_id: account, username: `name-${account}`, id: account });
  });
  const store = memoryStore();
  const make = (tokens: string[]) =>
    createAccounts(store, tokens, { now: () => new Date(), fetchImpl: fetchImpl as typeof fetch });
  return {
    store, valid, used, fetchImpl, make, accounts: make(envTokens),
    pass: (ms: number) => void vi.setSystemTime(Date.now() + ms),
    setDown: (value: boolean) => void (down = value),
  };
}

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("access keys", () => {
  it("are read from one setting", () => {
    expect(parseTokens(" a, b\nc,,a ")).toEqual(["a", "b", "c"]);
    expect(parseTokens(undefined)).toEqual([]);
  });

  it("are looked up once and never stored readable", async () => {
    const t = setup(["one", "two"]);
    const expected = [{ id: "ig1", username: "name-ig1" }, { id: "ig2", username: "name-ig2" }];
    expect(await t.accounts.list()).toEqual(expected);
    expect(await t.accounts.list()).toEqual(expected);
    expect(t.fetchImpl).toHaveBeenCalledTimes(2);
    const saved = Object.values(await t.store.getRecords<{ encryptedToken: string }>("ig:tokens"));
    for (const { encryptedToken } of saved) {
      expect(Buffer.from(encryptedToken, "base64").toString("latin1")).not.toMatch(/one|two/);
    }
  });

  it("can cover several accounts, and are checked weekly without changing", async () => {
    const t = setup(["EAAx"]);
    t.valid.set("EAAx", "ig1,ig2");
    expect(await t.accounts.list()).toEqual([
      { id: "ig1", username: "name-ig1" },
      { id: "ig2", username: "name-ig2" },
    ]);
    await expect(t.accounts.getClient("ig2")).resolves.toBeDefined();
    await expect(t.accounts.getClient("ig3")).rejects.toMatchObject({ kind: "auth" });
    t.pass(DAY);
    await t.accounts.refresh();
    expect(t.used).toEqual(["EAAx", "EAAx"]);
    t.valid.clear();
    t.pass(7 * DAY);
    await t.accounts.refresh();
    expect((await t.accounts.list()).map((a) => a.error)).toEqual([expect.any(String), expect.any(String)]);
    await expect(t.accounts.getClient("ig2")).rejects.toMatchObject({ kind: "auth" });
  });

  it("that fail are listed apart and tried again after a minute", async () => {
    const t = setup(["bad", "worse", "one"]);
    const list = await t.accounts.list();
    expect(list.map((a) => a.username)).toEqual(["", "", "name-ig1"]);
    expect(new Set(list.map((a) => a.id)).size).toBe(3);
    expect(list[0].error).toMatch(/INSTAGRAM_TOKENS/);
    await t.accounts.list();
    expect(t.fetchImpl).toHaveBeenCalledTimes(3);
    t.valid.set("bad", "ig3");
    t.pass(61_000);
    expect((await t.accounts.list())[0]).toEqual({ id: "ig3", username: "name-ig3" });
  });

  it("are renewed after a day, then weekly, and the new one is used", async () => {
    const t = setup(["one"]);
    await t.accounts.list();
    await t.accounts.refresh();
    expect(t.used).toEqual(["one"]);
    t.pass(DAY);
    await t.accounts.refresh();
    t.pass(DAY);
    await t.accounts.refresh();
    expect(t.used).toEqual(["one", "one"]);
    await (await t.accounts.getClient("ig1")).accounts();
    expect(t.used.at(-1)).toBe("one+");
    t.pass(6 * DAY);
    await t.accounts.refresh();
    expect(t.used.at(-1)).toBe("one+");
    await (await t.accounts.getClient("ig1")).accounts();
    expect(t.used.at(-1)).toBe("one++");
  });

  it("survive a failed renewal, but report a dead key", async () => {
    const t = setup(["one"]);
    await t.accounts.list();
    t.pass(DAY);
    t.setDown(true);
    await t.accounts.refresh();
    expect((await t.accounts.list())[0].error).toBeUndefined();
    t.setDown(false);
    t.valid.clear();
    await t.accounts.refresh();
    expect((await t.accounts.list())[0]).toMatchObject({ username: "name-ig1", error: expect.any(String) });
    await expect(t.accounts.getClient("ig1")).rejects.toMatchObject({ kind: "auth" });
  });

  it("can be replaced: a working key wins over a dead one, and removed keys are forgotten", async () => {
    const t = setup(["one"]);
    await t.accounts.list();
    t.pass(DAY);
    t.valid.delete("one");
    await t.accounts.refresh();
    const both = t.make(["one", "one-b"]);
    expect(await both.list()).toEqual([{ id: "ig1", username: "name-ig1" }]);
    expect((await (await both.getClient("ig1")).accounts())[0].id).toBe("ig1");
    await t.make(["one-b"]).refresh();
    expect(Object.keys(await t.store.getRecords("ig:tokens"))).toHaveLength(1);
  });
});
