"use client";

import { useId, useState } from "react";
import { api, messageOf } from "@/components/api";
import type { InstagramData, UnmatchedVideo } from "@/lib/instagram/types";
import { formatDuration } from "@/lib/instagram/video-file";
import { focusQueue, jsonRequest, type OnDone } from "./shared";

const REASONS: Record<UnmatchedVideo["reason"], string> = {
  no_files: "No file was queued for it.",
  no_match: "No queued file matches its length and title.",
  several: "More than one queued file could match.",
};

/** New YouTube videos that were not posted because no single file clearly belongs to them. */
export function Unmatched({ data, onDone }: { data: InstagramData; onDone: OnDone }) {
  if (data.unmatched.length === 0) return null;
  return (
    <section className="panel ig-section" aria-labelledby="unmatched-title">
      <div>
        <h2 id="unmatched-title">Needs your choice</h2>
        <p className="note">These videos are on YouTube but were not posted to Instagram.</p>
      </div>
      <ul className="ig-list">
        {data.unmatched.map((video) => (
          <UnmatchedRow key={video.videoId} video={video} data={data} onDone={onDone} />
        ))}
      </ul>
    </section>
  );
}

function UnmatchedRow({
  video,
  data,
  onDone,
}: {
  video: UnmatchedVideo;
  data: InstagramData;
  onDone: OnDone;
}) {
  const selectId = useId();
  const [choice, setChoice] = useState("");
  const [pending, setPending] = useState<"post" | "skip" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const channel = data.channels.find((c) => c.id === video.channelId);
  const link = data.links.find((l) => l.channelId === video.channelId);
  const files = data.items.filter(
    (i) => i.channelId === video.channelId && i.status === "waiting",
  );
  // The chosen file may have been removed or posted since.
  const itemId = files.some((f) => f.id === choice) ? choice : "";

  const send = async (action: "post" | "skip") => {
    setPending(action);
    setError(null);
    try {
      const next = await api<InstagramData>(
        `/api/instagram/videos/${encodeURIComponent(video.videoId)}`,
        jsonRequest("POST", action === "post" ? { itemId } : { ignore: true }),
      );
      onDone(next, action === "post" ? `Posting ${video.title}.` : `${video.title} skipped.`);
      focusQueue();
    } catch (e) {
      setError(messageOf(e));
    }
    setPending(null);
  };

  return (
    <li className="ig-row">
      <div>
        <a
          className="ig-name"
          href={`https://www.youtube.com/watch?v=${encodeURIComponent(video.videoId)}`}
          target="_blank"
          rel="noreferrer"
        >
          {video.title}
        </a>
        <p className="note">
          {channel?.title ?? "Removed channel"} · {formatDuration(video.duration)} · {REASONS[video.reason]}
        </p>
      </div>

      {!link ? (
        <p className="note">Choose an Instagram account for this channel under Accounts to post it.</p>
      ) : files.length === 0 ? (
        <p className="note">To post it, add its file below, then choose it here.</p>
      ) : null}

      <div className="ig-choice">
        {link && files.length > 0 && (
          <>
            <label htmlFor={selectId} className="sr-only">
              File to post for {video.title}
            </label>
            <select
              id={selectId}
              className="ig-select"
              value={itemId}
              disabled={pending !== null}
              onChange={(e) => setChoice(e.target.value)}
            >
              <option value="">Choose a file</option>
              {files.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.fileName} ({formatDuration(f.duration)})
                </option>
              ))}
            </select>
            <button
              type="button"
              className="button button-primary"
              disabled={pending !== null || !itemId}
              onClick={() => void send("post")}
            >
              {pending === "post" ? "Posting" : `Post to @${link.username}`}
            </button>
          </>
        )}
        <button
          type="button"
          className="button"
          disabled={pending !== null}
          aria-label={`Skip ${video.title}`}
          onClick={() => void send("skip")}
        >
          {pending === "skip" ? "Skipping" : "Skip"}
        </button>
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
    </li>
  );
}
