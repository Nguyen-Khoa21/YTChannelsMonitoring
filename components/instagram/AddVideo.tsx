"use client";

import { useEffect, useId, useRef, useState, type DragEvent, type FormEvent } from "react";
import { upload } from "@vercel/blob/client";
import { api, messageOf } from "@/components/api";
import { LIMITS, type InstagramData, type NewItem } from "@/lib/instagram/types";
import {
  checkLimits,
  contentTypeOf,
  formatDuration,
  hasIndexAtEnd,
  readVideoInfo,
  safeName,
  type VideoInfo,
} from "@/lib/instagram/video-file";
import { jsonRequest, type OnDone } from "./shared";

const MB = 1024 * 1024;
const NO_INDEX =
  "Instagram cannot read this file, because its index is at the end. Fix it with: ffmpeg -i in.mp4 -c copy -movflags +faststart out.mp4";

type Chosen = VideoInfo & { file: File };

/** Reads and checks a file. Throws an Error written for the user when it cannot be posted. */
async function inspect(file: File): Promise<Chosen> {
  const type = contentTypeOf(file);
  const problem = checkLimits(file.size, null, type);
  if (problem) throw new Error(problem);
  const info = await readVideoInfo(file);
  const lengthProblem = checkLimits(file.size, info.duration, type);
  if (lengthProblem) throw new Error(lengthProblem);
  if (await hasIndexAtEnd(file)) throw new Error(NO_INDEX);
  return { file, ...info };
}

/** Sends the file to storage and returns its address. On sample data nothing is sent. */
async function store(
  file: File,
  demo: boolean,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
): Promise<string> {
  if (demo) {
    for (let percent = 0; percent <= 100; percent += 20) {
      onProgress(percent);
      await new Promise((resolve) => setTimeout(resolve, 300));
      signal.throwIfAborted();
    }
    return `demo:${Date.now()}-${file.name}`;
  }
  const blob = await upload(`${LIMITS.folder}${safeName(file.name)}`, file, {
    access: "public",
    handleUploadUrl: "/api/instagram/upload",
    clientPayload: JSON.stringify({ size: file.size }),
    multipart: true,
    contentType: contentTypeOf(file),
    abortSignal: signal,
    onUploadProgress: ({ percentage }) => onProgress(Math.round(percentage)),
  });
  return blob.url;
}

export function AddVideo({ data, onDone }: { data: InstagramData; onDone: OnDone }) {
  const id = useId();
  const [channelChoice, setChannelChoice] = useState("");
  const [title, setTitle] = useState("");
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [reading, setReading] = useState(false);
  const [phase, setPhase] = useState<"idle" | "uploading" | "saving">("idle");
  const [progress, setProgress] = useState(0);
  /** Set once the chosen file is stored, so a failed save does not upload it again. */
  const [storedUrl, setStoredUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const latestRead = useRef(0);
  const uploadControl = useRef<AbortController | null>(null);

  const ready = data.setup.accounts && data.setup.storage;
  const busy = phase !== "idle";
  const isLinked = (channelId: string) => data.links.some((l) => l.channelId === channelId);
  const channelId = isLinked(channelChoice) ? channelChoice : "";

  const similar =
    chosen !== null &&
    data.items.some(
      (i) =>
        i.channelId === channelId &&
        i.status === "waiting" &&
        Math.abs(i.duration - chosen.duration) < 2,
    );

  useEffect(() => () => uploadControl.current?.abort(), []);

  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const choose = async (file: File | undefined) => {
    if (!file || busy || !ready) return;
    const read = ++latestRead.current;
    setChosen(null);
    setStoredUrl(null);
    setError(null);
    setReading(true);
    try {
      const next = await inspect(file);
      if (read !== latestRead.current) return;
      setChosen(next);
    } catch (e) {
      if (read !== latestRead.current) return;
      setError(messageOf(e));
    }
    setReading(false);
  };

  const drop = (e: DragEvent) => {
    e.preventDefault(); // otherwise the browser opens the file and leaves the page
    setDragging(false);
    void choose(e.dataTransfer.files[0]);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!chosen || !channelId || busy) return;
    const { file, duration } = chosen;
    const control = new AbortController();
    uploadControl.current = control;
    setError(null);
    setProgress(0);

    try {
      let url = storedUrl;
      if (!url) {
        setPhase("uploading");
        // Asked first because the upload itself only ever reports a general failure:
        // this sends a signed-out user to the login page and catches full storage.
        const { storage } = await api<InstagramData>("/api/instagram", { signal: control.signal });
        if (storage.used + file.size > storage.limit) {
          throw new Error("There is not enough storage left. Remove a file from the queue first.");
        }
        url = await store(file, data.demo, control.signal, setProgress);
        control.signal.throwIfAborted();
        setStoredUrl(url);
      }
      setPhase("saving");
      const item: NewItem = {
        channelId,
        url,
        fileName: file.name,
        size: file.size,
        duration,
        title: title.trim() || null,
      };
      const next = await api<InstagramData>("/api/instagram/items", jsonRequest("POST", item));
      setChosen(null);
      setStoredUrl(null);
      setTitle("");
      onDone(next, `${file.name} added to the queue.`);
    } catch (e) {
      if (!control.signal.aborted) setError(messageOf(e));
    }
    setPhase("idle");
  };

  return (
    <section className="panel ig-section" aria-labelledby="add-title">
      <h2 id="add-title">Add a video</h2>
      <form className="ig-form" onSubmit={(e) => void submit(e)}>
        <label className="field">
          Channel
          <select
            className="ig-select"
            value={channelId}
            disabled={busy}
            required
            onChange={(e) => setChannelChoice(e.target.value)}
          >
            <option value="">Choose a channel</option>
            {data.channels.map((c) => (
              <option key={c.id} value={c.id} disabled={!isLinked(c.id)}>
                {c.title}
                {isLinked(c.id) ? "" : " (choose its account below first)"}
              </option>
            ))}
          </select>
        </label>

        <div className="ig-file">
          <span id={`${id}-file`}>Video file</span>
          <label
            className={`ig-drop${dragging ? " ig-drop-over" : ""}`}
            data-disabled={!ready || busy || undefined}
            onDragOver={(e) => {
              e.preventDefault();
              if (ready && !busy) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={drop}
          >
            <input
              type="file"
              className="sr-only"
              accept=".mp4,.mov,video/mp4,video/quicktime"
              aria-labelledby={`${id}-file ${id}-chosen`}
              disabled={!ready || busy}
              onChange={(e) => {
                void choose(e.target.files?.[0]);
                e.target.value = ""; // lets the same file be chosen again
              }}
            />
            <span id={`${id}-chosen`} aria-live="polite">
              {reading ? (
                "Reading the file"
              ) : chosen ? (
                <>
                  <strong>{chosen.file.name}</strong>
                  <br />
                  {(chosen.file.size / MB).toFixed(1)} MB · {formatDuration(chosen.duration)}
                </>
              ) : (
                "Drop an MP4 or MOV here, or click to choose one"
              )}
            </span>
          </label>
        </div>
        {chosen && chosen.width >= chosen.height && chosen.height > 0 && (
          <p className="card-error">This video is not vertical. Reels are shown full screen in 9:16.</p>
        )}

        <div className="field">
          <label htmlFor={`${id}-title`}>YouTube title (optional)</label>
          <input
            id={`${id}-title`}
            type="text"
            value={title}
            disabled={busy}
            aria-describedby={`${id}-title-note`}
            onChange={(e) => setTitle(e.target.value)}
          />
          <p className="note" id={`${id}-title-note`}>
            Files are matched to YouTube videos by length. Add the title to match on both.
          </p>
        </div>
        {similar && (
          <p className="card-error" role="status">
            Another file in the queue has almost the same length. Add the YouTube title so they are not mixed up.
          </p>
        )}

        {phase === "uploading" ? (
          <div className="ig-uploading">
            <div className="ig-progress-row">
              <div
                className="ig-progress"
                role="progressbar"
                aria-label="Upload"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div style={{ width: `${progress}%` }} />
              </div>
              <span>{progress}%</span>
              <button type="button" className="text-button" onClick={() => uploadControl.current?.abort()}>
                Cancel
              </button>
            </div>
            <p className="note">Keep this page open until the upload finishes.</p>
          </div>
        ) : (
          <button
            type="submit"
            className="button button-primary"
            disabled={!chosen || !channelId || !ready || busy}
          >
            {phase === "saving" ? "Adding" : storedUrl ? "Try again" : "Add to queue"}
          </button>
        )}
        {error && <p className="error-text" role="alert">{error}</p>}
        <p className="note">
          {Math.round(data.storage.used / MB)} of {Math.round(data.storage.limit / MB)} MB used. Each file is
          deleted once it is posted.
        </p>
      </form>
    </section>
  );
}
