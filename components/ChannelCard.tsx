"use client";

import { useEffect, useRef, useState } from "react";
import { day, fullNumber, METRICS, MISSING, number, plural, type Metric } from "@/lib/format";
import { gains, type RangeKey } from "@/lib/gains";
import type { ChannelStats } from "@/lib/types";
import { orderVideos, VIDEO_ORDERS, type VideoOrder } from "@/lib/videos";
import { Delta } from "./Delta";
import { Segmented } from "./Segmented";
import { period, runningTotals } from "./series";
import { Sparkline } from "./Sparkline";

export function ChannelCard({
  channel,
  today,
  range,
  metric,
  onRemove,
}: {
  channel: ChannelStats;
  today: string;
  range: RangeKey;
  metric: Metric;
  /** Resolves to an error message, or null when it worked. */
  onRemove: (id: string) => Promise<string | null>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [order, setOrder] = useState<VideoOrder>("latest");
  const removeButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirming) keepButton.current?.focus();
  }, [confirming]);

  const gain = gains(channel.counts, channel.history, today, range);
  const url = `https://www.youtube.com/channel/${channel.id}`;
  const metricLabel = METRICS.find((m) => m.key === metric)!.label;
  const videos = orderVideos(channel.videos, order);

  const cancel = () => {
    setConfirming(false);
    setRemoveError(null);
    requestAnimationFrame(() => removeButton.current?.focus());
  };

  const remove = async () => {
    setRemoving(true);
    setRemoveError(null);
    const message = await onRemove(channel.id);
    if (message) {
      setRemoveError(message);
      setRemoving(false);
    }
  };

  return (
    <article className="panel card" aria-labelledby={`channel-${channel.id}`}>
      <header className="card-head">
        <img src={channel.thumbnail} alt="" width={44} height={44} referrerPolicy="no-referrer" />
        <div className="card-name">
          <h3 id={`channel-${channel.id}`}>
            <a href={url} target="_blank" rel="noreferrer">{channel.title}</a>
          </h3>
          <p className="note">
            {channel.handle ? `${channel.handle}, ` : ""}
            {plural(channel.videoCount, "video")}
          </p>
        </div>
        {!confirming && (
          <button
            ref={removeButton}
            type="button"
            className="text-button"
            aria-label={`Remove ${channel.title}`}
            onClick={() => setConfirming(true)}
          >
            Remove
          </button>
        )}
      </header>

      {confirming && (
        <div
          className="confirm"
          role="group"
          aria-label={`Remove ${channel.title}`}
          onKeyDown={(e) => e.key === "Escape" && !removing && cancel()}
        >
          <p>Remove this channel? Its history is kept, so you can add it back later.</p>
          {removeError && <p className="error-text" role="alert">{removeError}</p>}
          <div className="confirm-actions">
            <button type="button" className="button button-danger" disabled={removing} onClick={remove}>
              {removing ? "Removing" : "Remove"}
            </button>
            <button ref={keepButton} type="button" className="button" disabled={removing} onClick={cancel}>
              Keep it
            </button>
          </div>
        </div>
      )}

      {channel.error && <p className="card-error" role="status">{channel.error}</p>}

      <dl className="card-stats">
        {METRICS.map(({ key, label }) => {
          const value = channel.counts[key];
          return (
            <div key={key}>
              <dt>{label}</dt>
              <dd className={value === null ? "stat-value stat-missing" : "stat-value"} title={value === null ? undefined : fullNumber(value)}>
                {value === null ? MISSING[key] : number(value)}
              </dd>
              <dd>{value !== null && <Delta value={gain[key]} />}</dd>
            </div>
          );
        })}
      </dl>
      <p className="note">
        {gain.since
          ? `Gains ${period(gain.since, today, range)}.`
          : range === "yesterday"
            ? "No reading for yesterday."
            : "Gains start with the next reading."}
        {channel.likesPartial && " Likes cover the newest uploads only."}
      </p>

      <div className="card-trend">
        <span className="note">{metricLabel}</span>
        <Sparkline values={runningTotals(channel, metric, today, range)} label={metricLabel} />
      </div>

      <div className="videos-head">
        <h4>Videos</h4>
        {channel.videos.length > 1 && (
          <Segmented
            name={`videos-${channel.id}`}
            label={`Order of ${channel.title} videos`}
            options={VIDEO_ORDERS}
            value={order}
            onChange={setOrder}
          />
        )}
      </div>
      {videos.length ? (
        <ul className="videos">
          {videos.map((v) => (
            <li key={v.id}>
              <img src={v.thumbnail} alt="" width={80} height={45} loading="lazy" referrerPolicy="no-referrer" />
              <div>
                <a href={`https://www.youtube.com/watch?v=${v.id}`} target="_blank" rel="noreferrer" title={v.title}>
                  {v.title}
                </a>
                <p className="note">
                  {plural(v.views, "view")}, {v.likes === null ? "likes hidden" : plural(v.likes, "like")}, {day(v.publishedAt, today)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="note">No public videos yet.</p>
      )}
    </article>
  );
}
