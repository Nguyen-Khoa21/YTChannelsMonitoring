import { describe, expect, it } from "vitest";
import { durationFits, matchFile, normalizeTitle } from "@/lib/instagram/match";
import type { StoredItem } from "@/lib/instagram/types";

const file = (id: string, duration: number, title: string | null = null): StoredItem => ({
  id, duration, title, channelId: "UC", fileName: id, size: 1, addedAt: "", status: "waiting", url: "u",
});
const pick = (files: StoredItem[], title: string, duration: number) => {
  const match = matchFile(files, { title, duration });
  return "item" in match ? match.item.id : match.reason;
};

describe("durationFits", () => {
  it.each([
    [60.4, 60, true], [60.4, 61, true], [60.4, 59, false], [60.4, 62, false],
    [60, 60, true], [60, 61, true], [60, 59, true], [61.2, 60, false], [60.97, 61, true], [60.02, 60, true],
  ])("%d s against %d s: %s", (fileSeconds, youtube, fits) => {
    expect(durationFits(fileSeconds, youtube)).toBe(fits);
  });
});

describe("normalizeTitle", () => {
  it("ignores case, spacing and trailing hashtags", () => {
    expect(normalizeTitle("  How a  Shield Works #shorts #anime ")).toBe("how a shield works");
    expect(normalizeTitle("The #1 Rule")).toBe("the #1 rule");
  });
});

describe("matchFile", () => {
  it("prefers the file with the video's title", () => {
    const files = [file("plain", 60), file("titled", 60.2, "The Vote"), file("other", 60, "The Race")];
    expect(pick(files, "The vote #shorts", 60)).toBe("titled");
    expect(pick(files, "Something else", 60)).toBe("plain");
  });

  it("never uses a file meant for another title, or a title alone", () => {
    expect(pick([file("other", 60, "The Race")], "The Vote", 60)).toBe("no_match");
    expect(pick([file("titled", 45, "The Vote")], "The Vote", 60)).toBe("no_match");
  });

  it("does not guess", () => {
    expect(pick([], "x", 60)).toBe("no_files");
    expect(pick([file("a", 60), file("b", 60.3)], "x", 60)).toBe("several");
    expect(pick([file("a", 60, "x"), file("b", 60.3, "x")], "x", 60)).toBe("several");
  });
});
