/** Checks a video file in the browser before it is uploaded. Only readVideoInfo needs a real browser. */
import { LIMITS } from "./types";

/** Format a duration in seconds as "m:ss". */
export function formatDuration(seconds: number): string {
  const total = Math.round(Math.max(0, seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/**
 * Turn a file name into a URL-safe name for the Blob store.
 * Keeps the extension, replaces unsafe characters with underscores, caps at 100 chars.
 */
export function safeName(fileName: string): string {
  const dotIdx = fileName.lastIndexOf(".");
  const ext = dotIdx >= 0 ? fileName.slice(dotIdx).toLowerCase() : "";
  const rawBase = dotIdx >= 0 ? fileName.slice(0, dotIdx) : fileName;
  const base = rawBase.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100 - ext.length) || "video";
  return base + ext;
}

/** The file's type, going by its extension when the browser does not know it (MOV on Windows). */
export function contentTypeOf(file: { name: string; type: string }): string {
  if (file.type) return file.type;
  if (/\.mp4$/i.test(file.name)) return "video/mp4";
  if (/\.mov$/i.test(file.name)) return "video/quicktime";
  return "";
}

/**
 * Check a file against the Instagram queue limits. Pass null for a length that is not known yet.
 * Returns an error message, or null when everything is fine.
 */
export function checkLimits(size: number, duration: number | null, contentType: string): string | null {
  if (!(LIMITS.contentTypes as readonly string[]).includes(contentType)) {
    return "Only MP4 and MOV files are supported.";
  }
  if (size > LIMITS.maxBytes) {
    return `The file is too large. The limit is ${Math.round(LIMITS.maxBytes / 1024 / 1024)} MB.`;
  }
  if (duration === null) return null;
  if (duration < LIMITS.minSeconds) {
    return `The video is too short. It must be at least ${LIMITS.minSeconds} seconds.`;
  }
  if (duration > LIMITS.maxSeconds) {
    return `The video is too long. It must be ${formatDuration(LIMITS.maxSeconds)} or shorter.`;
  }
  return null;
}

/** More top-level boxes than any normal file has; stops a crafted file from looping for long. */
const MAX_BOXES = 1000;

/**
 * Whether an MP4 or MOV keeps its index (`moov`) after the video data (`mdat`).
 * Instagram needs the index first. Reads only the box headers, however large the file.
 */
export async function hasIndexAtEnd(blob: Blob): Promise<boolean> {
  let offset = 0;
  for (let i = 0; i < MAX_BOXES && offset + 8 <= blob.size; i++) {
    const view = new DataView(await blob.slice(offset, offset + 16).arrayBuffer());
    const type = String.fromCharCode(...[4, 5, 6, 7].map((n) => view.getUint8(n)));
    if (type === "moov") return false;
    if (type === "mdat") return true;

    let size = view.getUint32(0);
    if (size === 1 && view.byteLength === 16) size = Number(view.getBigUint64(8));
    if (size < 8) return false; // runs to the end of the file, or is not a valid box
    offset += size;
  }
  return false;
}

/** Info read from a video element in the browser. */
export interface VideoInfo {
  duration: number; // seconds, with decimals
  width: number; // videoWidth
  height: number; // videoHeight
}

/**
 * Read a video file's metadata in the browser.
 * Times out after 10 seconds. Always revokes the object URL.
 * Browser-only — do not call in Node.js.
 */
export function readVideoInfo(file: File): Promise<VideoInfo> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "metadata";

    let done = false;
    const timeout = setTimeout(() => {
      if (done) return;
      done = true;
      cleanup();
      reject(new Error("The video took too long to read. Try choosing it again."));
    }, 10_000);

    function cleanup() {
      clearTimeout(timeout);
      video.src = "";
      video.load();
      URL.revokeObjectURL(url);
    }

    video.onloadedmetadata = () => {
      if (done) return;
      done = true;
      const { duration, videoWidth, videoHeight } = video;
      cleanup();
      if (!isFinite(duration) || duration <= 0) {
        reject(new Error("Could not read the video length. The file may be unsupported."));
      } else {
        resolve({ duration, width: videoWidth, height: videoHeight });
      }
    };

    video.onerror = () => {
      if (done) return;
      done = true;
      cleanup();
      reject(new Error("Could not read the video. The file may be unsupported or corrupt."));
    };

    video.src = url;
  });
}
