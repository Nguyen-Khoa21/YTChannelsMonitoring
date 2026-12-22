import { describe, expect, it } from "vitest";
import { checkLimits, contentTypeOf, formatDuration, hasIndexAtEnd, safeName } from "@/lib/instagram/video-file";
import { LIMITS } from "@/lib/instagram/types";

// ---------------------------------------------------------------------------
// Helpers for building binary MP4 box headers
// ---------------------------------------------------------------------------

/** Write a big-endian uint32 into a Uint8Array at the given offset. */
function writeU32BE(arr: Uint8Array, offset: number, value: number): void {
  arr[offset] = (value >>> 24) & 0xff;
  arr[offset + 1] = (value >>> 16) & 0xff;
  arr[offset + 2] = (value >>> 8) & 0xff;
  arr[offset + 3] = value & 0xff;
}

/** Create an 8-byte MP4 box header: 4-byte size + 4-byte type. */
function boxHeader(type: string, totalSize: number): Uint8Array<ArrayBuffer> {
  const ab = new ArrayBuffer(8);
  const buf = new Uint8Array(ab);
  writeU32BE(buf, 0, totalSize);
  for (let i = 0; i < 4; i++) buf[4 + i] = type.charCodeAt(i);
  return buf;
}

/** Concatenate Uint8Arrays into a single Uint8Array<ArrayBuffer>. */
function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((s, p) => s + p.byteLength, 0);
  const ab = new ArrayBuffer(total);
  const out = new Uint8Array(ab);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

/** Zeroed byte array with an explicit ArrayBuffer backing. */
function zeros(n: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array(new ArrayBuffer(n));
}

// ---------------------------------------------------------------------------
// formatDuration
// ---------------------------------------------------------------------------

describe("formatDuration", () => {
  it("formats zero as 0:00", () => {
    expect(formatDuration(0)).toBe("0:00");
  });

  it("formats whole minutes", () => {
    expect(formatDuration(60)).toBe("1:00");
    expect(formatDuration(120)).toBe("2:00");
  });

  it("pads seconds to two digits", () => {
    expect(formatDuration(65)).toBe("1:05");
    expect(formatDuration(9)).toBe("0:09");
  });

  it("rounds to nearest second", () => {
    expect(formatDuration(65.4)).toBe("1:05");
    expect(formatDuration(65.6)).toBe("1:06");
  });

  it("handles large values", () => {
    expect(formatDuration(3600)).toBe("60:00");
    expect(formatDuration(3661)).toBe("61:01");
  });
});

// ---------------------------------------------------------------------------
// safeName
// ---------------------------------------------------------------------------

describe("safeName", () => {
  it("preserves simple names", () => {
    expect(safeName("my-video.mp4")).toBe("my-video.mp4");
  });

  it("lowercases the extension", () => {
    expect(safeName("Video.MP4")).toBe("Video.mp4");
    expect(safeName("clip.MOV")).toBe("clip.mov");
  });

  it("replaces spaces and special characters with underscores", () => {
    expect(safeName("my video (1).mp4")).toBe("my_video__1_.mp4");
  });

  it("falls back to 'video' when the base is empty", () => {
    expect(safeName(".mp4")).toBe("video.mp4");
  });

  it("handles names without extension", () => {
    const result = safeName("noext");
    expect(result).toBe("noext");
  });

  it("caps the base at 100 chars total", () => {
    const long = "a".repeat(200) + ".mp4";
    const result = safeName(long);
    expect(result.length).toBeLessThanOrEqual(100);
    expect(result.endsWith(".mp4")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// checkLimits
// ---------------------------------------------------------------------------

describe("checkLimits", () => {
  const ok = { size: 10_000, duration: 30, type: "video/mp4" };

  it("returns null for a valid file", () => {
    expect(checkLimits(ok.size, ok.duration, ok.type)).toBeNull();
  });

  it("rejects unsupported content type", () => {
    expect(checkLimits(ok.size, ok.duration, "video/avi")).toMatch(/MP4|MOV/i);
  });

  it("accepts both supported types", () => {
    expect(checkLimits(ok.size, ok.duration, "video/mp4")).toBeNull();
    expect(checkLimits(ok.size, ok.duration, "video/quicktime")).toBeNull();
  });

  it("skips the length while it is not known", () => {
    expect(checkLimits(ok.size, null, ok.type)).toBeNull();
    expect(checkLimits(LIMITS.maxBytes + 1, null, ok.type)).toMatch(/too large/i);
  });

  it("rejects files over the size limit", () => {
    expect(checkLimits(LIMITS.maxBytes + 1, ok.duration, ok.type)).toMatch(/too large/i);
  });

  it("accepts a file at exactly the size limit", () => {
    expect(checkLimits(LIMITS.maxBytes, ok.duration, ok.type)).toBeNull();
  });

  it("rejects videos under the minimum length", () => {
    expect(checkLimits(ok.size, LIMITS.minSeconds - 1, ok.type)).toMatch(/too short/i);
  });

  it("accepts a video at exactly the minimum length", () => {
    expect(checkLimits(ok.size, LIMITS.minSeconds, ok.type)).toBeNull();
  });

  it("rejects videos over the maximum length", () => {
    expect(checkLimits(ok.size, LIMITS.maxSeconds + 1, ok.type)).toMatch(/too long/i);
  });

  it("accepts a video at exactly the maximum length", () => {
    expect(checkLimits(ok.size, LIMITS.maxSeconds, ok.type)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// contentTypeOf
// ---------------------------------------------------------------------------

describe("contentTypeOf", () => {
  it("uses the browser's type when there is one", () => {
    expect(contentTypeOf({ name: "a.mov", type: "video/mp4" })).toBe("video/mp4");
  });

  it("falls back to the extension", () => {
    expect(contentTypeOf({ name: "A.MOV", type: "" })).toBe("video/quicktime");
    expect(contentTypeOf({ name: "a.mp4", type: "" })).toBe("video/mp4");
    expect(contentTypeOf({ name: "a.avi", type: "" })).toBe("");
  });
});

// ---------------------------------------------------------------------------
// hasIndexAtEnd
// ---------------------------------------------------------------------------

describe("hasIndexAtEnd", () => {
  const check = (...parts: Uint8Array<ArrayBuffer>[]) => hasIndexAtEnd(new Blob([concat(...parts)]));
  const ftyp = concat(boxHeader("ftyp", 28), zeros(20));

  it("accepts the index before the video data", async () => {
    expect(await check(ftyp, boxHeader("free", 8), boxHeader("moov", 8), boxHeader("mdat", 8))).toBe(false);
  });

  it("finds the index after the video data", async () => {
    expect(await check(ftyp, boxHeader("mdat", 8), boxHeader("moov", 8))).toBe(true);
  });

  it("looks past a first box larger than 32 KB", async () => {
    const free = concat(boxHeader("free", 100_000), zeros(99_992));
    expect(await check(ftyp, free, boxHeader("mdat", 8), boxHeader("moov", 8))).toBe(true);
    expect(await check(ftyp, free, boxHeader("moov", 8), boxHeader("mdat", 8))).toBe(false);
  });

  it("reads 64-bit box sizes", async () => {
    const size = zeros(8);
    writeU32BE(size, 4, 24);
    const free = concat(boxHeader("free", 1), size, zeros(8));
    expect(await check(ftyp, free, boxHeader("mdat", 8), boxHeader("moov", 8))).toBe(true);
  });

  it("does not object to a file it cannot read", async () => {
    expect(await check(zeros(16))).toBe(false);
    expect(await check(zeros(3))).toBe(false);
  });
});
