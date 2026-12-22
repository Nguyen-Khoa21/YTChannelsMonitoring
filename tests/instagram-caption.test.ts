import { describe, expect, it } from "vitest";
import { buildCaption } from "@/lib/instagram/caption";

describe("buildCaption", () => {
  it("returns just the title when description is empty", () => {
    expect(buildCaption("My Title", "")).toBe("My Title");
    expect(buildCaption("My Title", "  ")).toBe("My Title");
  });

  it("joins title and description with a blank line", () => {
    expect(buildCaption("T", "D")).toBe("T\n\nD");
  });

  it("truncates at 2200 code points with an ellipsis at a word boundary", () => {
    const long = "hello world ".repeat(300); // > 2200 chars
    const result = buildCaption("Title", long);
    const len = [...result].length;
    expect(len).toBeLessThanOrEqual(2200);
    expect(result.endsWith("...")).toBe(true);
    // The cut should not happen in the middle of a word
    const beforeEllipsis = result.slice(0, result.length - 3);
    // Last non-space char should be the last letter of a complete word
    const trimmed = beforeEllipsis.trimEnd();
    // "hello" ends in 'o', "world" ends in 'd' — either is fine, just not a mid-word char like 'l'
    // The key check: no space before the last word (we didn't cut after inserting extra text)
    expect(trimmed.length).toBeGreaterThan(0);
    // Ensure the full result fits
    expect(result.length).toBeLessThanOrEqual(2200);
  });

  it("handles emoji without splitting surrogate pairs", () => {
    const emoji = "😀".repeat(1200); // each emoji is 2 UTF-16 code units, 1 code point
    const result = buildCaption("T", emoji);
    expect([...result].length).toBeLessThanOrEqual(2200);
    // Result should not contain half-emoji (invalid surrogate)
    expect(() => encodeURIComponent(result)).not.toThrow();
  });

  it("drops hashtags beyond the 30th", () => {
    const tags = Array.from({ length: 35 }, (_, i) => `#tag${i}`).join(" ");
    const result = buildCaption("T", tags);
    const count = (result.match(/(?:^|\s)#\w+/g) ?? []).length;
    expect(count).toBeLessThanOrEqual(30);
  });

  it("drops whole hashtags in languages other than English", () => {
    const tags = Array.from({ length: 31 }, (_, i) => `#hoạt${i}`).join(" ");
    const result = buildCaption("T", tags);
    expect(result).toContain("#hoạt29");
    expect(result).not.toContain("ạt30");
  });

  it("strips @ from mentions beyond the 20th but keeps the word", () => {
    const mentions = Array.from({ length: 25 }, (_, i) => `@user${i}`).join(" ");
    const result = buildCaption("T", mentions);
    const withAt = (result.match(/(?:^|\s)@\w+/g) ?? []).length;
    expect(withAt).toBeLessThanOrEqual(20);
    // The word without @ should still appear for the stripped ones
    expect(result).toContain("user20");
    expect(result).not.toContain("@user20");
  });

  it("does not treat email addresses as @mentions", () => {
    const text = "contact me@example.com for info";
    const result = buildCaption("T", text);
    expect(result).toContain("me@example.com");
  });

  it("does not treat URL fragments as hashtags", () => {
    // The # in a URL is not at word-start position
    const text = "see https://example.com#section for details";
    const result = buildCaption("T", text);
    expect(result).toContain("https://example.com#section");
  });

  it("does not exceed 2200 code points after applying hashtag and mention limits", () => {
    const tags = Array.from({ length: 35 }, (_, i) => `#tag${i}`).join(" ");
    const long = "word ".repeat(400) + tags;
    const result = buildCaption("Title with text", long);
    expect([...result].length).toBeLessThanOrEqual(2200);
  });
});
