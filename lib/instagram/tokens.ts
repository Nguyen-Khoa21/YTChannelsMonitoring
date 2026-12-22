/**
 * The access keys in INSTAGRAM_TOKENS. A Unified login key can cover several accounts, an
 * Instagram login key covers one.
 *
 * Instagram login tokens are replaced when they are renewed, and the environment variable cannot be changed
 * from here, so the current one is kept in the database. It is encrypted with the original from
 * the environment, so a copy of the database alone reveals nothing.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { Store } from "@/lib/store";
import { createInstagram } from "./client";
import { InstagramError, type InstagramAccount, type InstagramClient } from "./types";

const TOKENS = "ig:tokens";
const DAY = 86_400_000;
const RENEW_EVERY_MS = 7 * DAY;
/** A key that could not connect is not tried again on every page refresh. */
const FAILURE_SECONDS = 60;

const NO_KEY = "This Instagram account has no working access key. Create a new one and update INSTAGRAM_TOKENS in Vercel.";

type TokenRecord = {
  accounts: { id: string; username: string }[];
  encryptedToken: string;
  tokenKnownSince: string; // ISO
  lastRefreshedAt?: string; // ISO
  /** Set when Instagram says the token no longer works. */
  error?: string;
};

const sha256 = (text: string) => createHash("sha256").update(text);
const recordKey = (envToken: string) => sha256(envToken).digest("hex");
const cipherKey = (envToken: string) => sha256(`ytd-ig-token:${envToken}`).digest();

function encrypt(token: string, envToken: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cipherKey(envToken), iv);
  const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

function decrypt(encrypted: string, envToken: string): string {
  const bytes = Buffer.from(encrypted, "base64");
  const decipher = createDecipheriv("aes-256-gcm", cipherKey(envToken), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
}

export const parseTokens = (value: string | undefined): string[] => [
  ...new Set((value ?? "").split(/[\s,]+/).filter(Boolean)),
];

export function createAccounts(
  store: Store,
  envTokens: string[],
  { now = () => new Date(), fetchImpl }: { now?: () => Date; fetchImpl?: typeof fetch } = {},
) {
  const readRecords = () => store.getRecords<TokenRecord>(TOKENS);

  async function lookUp(envToken: string): Promise<InstagramAccount[]> {
    const key = recordKey(envToken);
    const failureKey = `ig:key-failure:${key}`;
    const unknown = (error: string) => [{ id: `unknown:${key.slice(0, 8)}`, username: "", error }];

    const failure = await store.getCache<string>(failureKey);
    if (failure) return unknown(failure);
    try {
      const accounts = await createInstagram(envToken, fetchImpl).accounts();
      const record: TokenRecord = {
        accounts,
        encryptedToken: encrypt(envToken, envToken),
        tokenKnownSince: now().toISOString(),
      };
      await store.putRecord(TOKENS, key, record);
      return accounts;
    } catch (error) {
      if (!(error instanceof InstagramError)) throw error;
      await store.setCache(failureKey, error.message, FAILURE_SECONDS);
      return unknown(error.message);
    }
  }

  return {
    /** One per account. A key that never connected is listed with an error and no username. */
    async list(): Promise<InstagramAccount[]> {
      if (envTokens.length === 0) return [];
      const records = await readRecords();
      const found = await Promise.all(
        envTokens.map(async (envToken): Promise<InstagramAccount[]> => {
          const record = records[recordKey(envToken)];
          if (!record) return lookUp(envToken);
          const { error } = record;
          return record.accounts.map((account) => ({ ...account, ...(error && { error }) }));
        }),
      );
      const accounts = new Map<string, InstagramAccount>();
      for (const account of found.flat()) {
        const other = accounts.get(account.id);
        if (!other || (other.error && !account.error)) accounts.set(account.id, account);
      }
      return [...accounts.values()];
    },

    async getClient(accountId: string): Promise<InstagramClient> {
      const records = await readRecords();
      for (const envToken of envTokens) {
        const record = records[recordKey(envToken)];
        if (!record || record.error || !record.accounts.some(({ id }) => id === accountId)) continue;
        return createInstagram(decrypt(record.encryptedToken, envToken), fetchImpl);
      }
      throw new InstagramError("auth", NO_KEY);
    },

    /**
     * Instagram login tokens last 60 days and can be renewed once they are a day old. Unified login
     * tokens stay the same, so this only notices when one stopped working.
     */
    async refresh(): Promise<void> {
      const records = await readRecords();
      const current = new Map(envTokens.map((envToken) => [recordKey(envToken), envToken]));
      for (const [key, record] of Object.entries(records)) {
        const envToken = current.get(key);
        if (!envToken) {
          await store.deleteRecord(TOKENS, key);
          continue;
        }
        const age = now().getTime() - Date.parse(record.lastRefreshedAt ?? record.tokenKnownSince);
        if (age < (record.lastRefreshedAt ? RENEW_EVERY_MS : DAY)) continue;
        try {
          const token = await createInstagram(decrypt(record.encryptedToken, envToken), fetchImpl).refreshToken();
          await store.putRecord(TOKENS, key, {
            ...record,
            encryptedToken: encrypt(token, envToken),
            lastRefreshedAt: now().toISOString(),
            error: undefined,
          });
        } catch (error) {
          console.error(`Instagram, renewing the key of ${record.accounts.map((a) => a.username).join(", ")}:`, error);
          // Otherwise the current token still works and tomorrow's run tries again.
          if (error instanceof InstagramError && error.kind === "auth") {
            await store.putRecord(TOKENS, key, { ...record, error: error.message });
          }
        }
      }
    },
  };
}
