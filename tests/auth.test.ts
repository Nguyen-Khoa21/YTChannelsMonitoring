import { describe, expect, it } from "vitest";
import { SESSION_SECONDS, createSession, safeEqual, verifySession } from "@/lib/session";

describe("session", () => {
  const now = 1_800_000_000_000;
  const token = createSession("sample-password", now);

  it("accepts its own token until it expires", () => {
    expect(verifySession(token, "sample-password", now)).toBe(true);
    expect(verifySession(token, "sample-password", now + SESSION_SECONDS * 1000)).toBe(false);
  });

  it("rejects a token after the password changes", () => {
    expect(verifySession(token, "another-password", now)).toBe(false);
  });

  it("rejects an extended expiry and malformed tokens", () => {
    const signature = token.split(".")[1];
    expect(verifySession(`${now * 2}.${signature}`, "sample-password", now)).toBe(false);
    for (const bad of [undefined, "", ".", "abc", `${token}.x`, `NaN.${signature}`]) {
      expect(verifySession(bad, "sample-password", now)).toBe(false);
    }
  });

  it("compares strings of different lengths safely", () => {
    expect(safeEqual("a", "a")).toBe(true);
    expect(safeEqual("a", "ab")).toBe(false);
  });
});
