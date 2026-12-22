"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ago, fullNumber, METRICS, MISSING, number, type Metric } from "@/lib/format";
import { RANGES, type RangeKey } from "@/lib/gains";
import type { DashboardData } from "@/lib/types";
import { AddChannel } from "./AddChannel";
import { ChannelCard } from "./ChannelCard";
import { Delta } from "./Delta";
import { Segmented } from "./Segmented";
import { totals } from "./series";
import { Trend } from "./Trend";

const POLL_MS = 60_000;

/** Calls the API; a signed-out answer goes to the login page. */
async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { cache: "no-store", ...init });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new Error("The dashboard could not be reached. Check your connection.");
  }
  if (response.status === 401) {
    window.location.assign("/login");
    throw new Error("You are signed out.");
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || body === null) {
    throw new Error(body?.error ?? "Something went wrong on the server.");
  }
  return body as T;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

function Status({ updatedAt, failing }: { updatedAt: string; failing: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, [updatedAt]);
  return (
    <span className={failing ? "status status-failing" : "status"}>
      {failing ? "Not updating, last read" : "Updated"} {ago(updatedAt, now)}
    </span>
  );
}

export function Dashboard() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<RangeKey>("7d");
  const [metric, setMetric] = useState<Metric>("subs");
  const [announcement, setAnnouncement] = useState("");
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  // A newer request replaces an older one, so a slow reply cannot undo an add or remove.
  const refresh = useCallback(async () => {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    setLoading(true);
    try {
      const next = await api<DashboardData>("/api/stats", { signal: controller.signal });
      if (controller.signal.aborted) return;
      setData(next);
      setError(null);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(messageOf(e));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(timer);
      if (document.hidden) return;
      void refresh();
      timer = setInterval(() => void refresh(), POLL_MS);
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", start);
      inFlight.current?.abort();
    };
  }, [refresh]);

  const add = async (input: string) => {
    try {
      const { channel } = await api<{ channel: { title: string } }>("/api/channels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input }),
      });
      await refresh();
      setAnnouncement(`${channel.title} added`);
      return null;
    } catch (e) {
      return messageOf(e);
    }
  };

  const remove = async (id: string) => {
    try {
      await api(`/api/channels/${encodeURIComponent(id)}`, { method: "DELETE" });
      setData((d) => d && { ...d, channels: d.channels.filter((c) => c.id !== id) });
      setAnnouncement("Channel removed");
      void refresh();
      return null;
    } catch (e) {
      return messageOf(e);
    }
  };

  const signOut = async () => {
    setSignOutError(null);
    try {
      await api("/api/logout", { method: "POST" });
      window.location.assign("/login");
    } catch (e) {
      setSignOutError(messageOf(e));
    }
  };

  const total = data && data.channels.length > 0 ? totals(data.channels, data.today, range) : null;

  return (
    <div className="page">
      <header className="top">
        <h1>My channels</h1>
        <div className="top-actions">
          {data && <Status updatedAt={data.updatedAt} failing={error !== null} />}
          <button type="button" className="text-button" onClick={signOut}>Sign out</button>
        </div>
      </header>

      <main>
        <div className="sr-only" role="status">{announcement}</div>
        {signOutError && <p className="error-text" role="alert">{signOutError}</p>}
        {data?.demo && (
          <p className="banner">
            <strong>Sample data.</strong> Set <code>YOUTUBE_API_KEY</code> to see your real channels.
          </p>
        )}
        {error && (
          <div className="banner banner-error" role="alert">
            <p>{data ? `${error} Showing the last numbers read.` : error}</p>
            <button type="button" className="button" disabled={loading} onClick={() => void refresh()}>
              {loading ? "Retrying" : "Retry"}
            </button>
          </div>
        )}

        {!data && !error && <p className="loading" role="status">Loading your channels</p>}

        {data && !total && (
          <section className="panel empty">
            <h2>Add your first channel</h2>
            <p>Paste its @handle or link. Gains are counted from the day you add it.</p>
            <AddChannel onAdd={add} />
          </section>
        )}

        {data && total && (
          <>
            <Segmented
              name="range"
              label="Time range"
              options={RANGES}
              value={range}
              onChange={setRange}
            />

            <section aria-label="Totals for all channels">
              <dl className="hero">
                {METRICS.map(({ key, label }) => {
                  const value = total[key];
                  return (
                    <div key={key} className={key === "subs" ? "hero-main" : undefined}>
                      <dt>{key === "subs" ? "Total subscribers" : `Total ${label.toLowerCase()}`}</dt>
                      <dd className="hero-value" title={value === null ? undefined : fullNumber(value)}>
                        {value === null ? MISSING[key] : number(value)}
                      </dd>
                      <dd>{value !== null && <Delta value={total.gain[key]} period={total.period} />}</dd>
                    </div>
                  );
                })}
              </dl>
              {total.notes.map((n) => <p key={n} className="note">{n}</p>)}
            </section>

            <Trend
              channels={data.channels}
              today={data.today}
              range={range}
              metric={metric}
              onMetric={setMetric}
            />

            <section aria-labelledby="channels-title">
              <div className="section-head channels-head">
                <h2 id="channels-title">Channels</h2>
                <AddChannel onAdd={add} />
              </div>
              <div className="cards">
                {data.channels.map((c) => (
                  <ChannelCard
                    key={c.id}
                    channel={c}
                    today={data.today}
                    range={range}
                    metric={metric}
                    onRemove={remove}
                  />
                ))}
              </div>
            </section>
          </>
        )}
      </main>

      {total && (
        <footer className="note">
          YouTube rounds subscriber counts down from 1,000 up, so 1,234 shows as 1,230. Subscribers
          refresh every minute, views, likes and videos at least every 10 minutes.
        </footer>
      )}
    </div>
  );
}
