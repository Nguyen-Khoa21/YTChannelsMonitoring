"use client";

import { useEffect, useRef, useState } from "react";
import { api, messageOf } from "@/components/api";
import type { InstagramData, QueueItem } from "@/lib/instagram/types";
import { formatDuration } from "@/lib/instagram/video-file";
import { focusQueue, jsonRequest, QUEUE_TITLE_ID, type OnDone } from "./shared";

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

export function Queue({ data, onDone }: { data: InstagramData; onDone: OnDone }) {
  return (
    <section className="panel ig-section" aria-labelledby={QUEUE_TITLE_ID}>
      <h2 id={QUEUE_TITLE_ID} tabIndex={-1}>Queue</h2>
      {data.items.length === 0 ? (
        <div className="ig-empty">
          <p>No files yet. To post your next video to Instagram as well:</p>
          <ol>
            <li>Under Accounts, choose which Instagram account the channel posts to.</li>
            <li>Add the finished video file above.</li>
            <li>Publish the video on YouTube as usual. The file is then posted as a Reel.</li>
          </ol>
        </div>
      ) : (
        <ul className="ig-list">
          {data.items.map((item) => (
            <QueueRow
              key={item.id}
              item={item}
              channelTitle={data.channels.find((c) => c.id === item.channelId)?.title ?? "Removed channel"}
              onDone={onDone}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function statusText(item: QueueItem): string {
  switch (item.status) {
    case "waiting":
      return "Waiting for YouTube";
    case "processing":
      return item.username ? `Posting to @${item.username}` : "Posting";
    case "posted":
      return "Posted";
    case "failed":
      return "Not posted";
  }
}

function QueueRow({
  item,
  channelTitle,
  onDone,
}: {
  item: QueueItem;
  channelTitle: string;
  onDone: OnDone;
}) {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState<"remove" | "retry" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);

  // A file that starts posting can no longer be removed.
  const removable = item.status !== "processing";
  const asking = confirming && removable;

  useEffect(() => {
    if (asking) keepButton.current?.focus();
  }, [asking]);

  const send = async (action: "remove" | "retry") => {
    setPending(action);
    setError(null);
    try {
      const next = await api<InstagramData>(
        `/api/instagram/items/${encodeURIComponent(item.id)}`,
        action === "remove" ? { method: "DELETE" } : jsonRequest("POST", { action: "retry" }),
      );
      onDone(next, action === "remove" ? `${item.fileName} removed.` : `Trying ${item.fileName} again.`);
      focusQueue();
    } catch (e) {
      setError(messageOf(e));
    }
    setPending(null);
  };

  const keep = () => {
    setConfirming(false);
    setError(null);
    requestAnimationFrame(() => removeButton.current?.focus());
  };

  return (
    <li className="ig-row">
      <div className="ig-row-head">
        <div>
          <p className="ig-name">{item.fileName}</p>
          <p className="note">
            {channelTitle} · {formatDuration(item.duration)}
            {item.videoTitle
              ? ` · ${item.videoTitle}`
              : item.title
                ? ` · Only for “${item.title}”`
                : ""}
          </p>
        </div>
        <span className={`ig-status ig-status-${item.status}`}>{statusText(item)}</span>
      </div>

      {item.status === "posted" && (
        <p className="note">
          {item.postedAt && DATE.format(new Date(item.postedAt))}
          {item.postedAt && item.permalink && " · "}
          {item.permalink && (
            <a className="ig-link" href={item.permalink} target="_blank" rel="noreferrer">
              View on Instagram
            </a>
          )}
        </p>
      )}
      {item.status === "failed" && item.error && <p className="card-error">{item.error}</p>}

      {asking ? (
        <div
          className="confirm"
          role="group"
          aria-label={`Remove ${item.fileName}`}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !pending) keep();
          }}
        >
          <p>
            {item.status === "posted"
              ? "Remove this from the list? The Reel stays on Instagram."
              : "Remove this file? It will not be posted to Instagram."}
          </p>
          <div className="confirm-actions">
            <button
              type="button"
              className="button button-danger"
              disabled={pending !== null}
              onClick={() => void send("remove")}
            >
              {pending === "remove" ? "Removing" : "Remove"}
            </button>
            <button ref={keepButton} type="button" className="button" disabled={pending !== null} onClick={keep}>
              Keep
            </button>
          </div>
        </div>
      ) : (
        removable && (
          <div className="ig-row-actions">
            {item.status === "failed" && (
              <button
                type="button"
                className="button"
                disabled={pending !== null}
                aria-label={`Try posting ${item.fileName} again`}
                onClick={() => void send("retry")}
              >
                {pending === "retry" ? "Trying again" : "Try again"}
              </button>
            )}
            <button
              ref={removeButton}
              type="button"
              className="text-button"
              disabled={pending !== null}
              aria-label={`Remove ${item.fileName}`}
              onClick={() => setConfirming(true)}
            >
              Remove
            </button>
          </div>
        )
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
    </li>
  );
}
