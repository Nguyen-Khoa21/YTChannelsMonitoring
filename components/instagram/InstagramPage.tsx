"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, messageOf } from "@/components/api";
import { Nav } from "@/components/Nav";
import type { InstagramData } from "@/lib/instagram/types";
import { Accounts } from "./Accounts";
import { AddVideo } from "./AddVideo";
import { Queue } from "./Queue";
import type { OnDone } from "./shared";
import { Unmatched } from "./Unmatched";

const SLOW_POLL_MS = 60_000;
const FAST_POLL_MS = 5_000;

/** What still has to be set up in Vercel before files can be queued. */
function SetupNotice({ setup }: { setup: InstagramData["setup"] }) {
  if (setup.accounts && setup.storage) return null;
  return (
    <div className="banner ig-setup">
      <p><strong>Finish the setup in Vercel to start posting.</strong> The steps are in the README.</p>
      <ul>
        {!setup.accounts && <li>Add your Instagram access keys as <code>INSTAGRAM_TOKENS</code>.</li>}
        {!setup.storage && <li>Connect a Blob store with a read-write token, for the video files.</li>}
      </ul>
    </div>
  );
}

export function InstagramPage() {
  const [data, setData] = useState<InstagramData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [announcement, setAnnouncement] = useState("");
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  const hasProcessing = data?.items.some((i) => i.status === "processing") ?? false;

  const refresh = useCallback(async () => {
    inFlight.current?.abort();
    const ctrl = new AbortController();
    inFlight.current = ctrl;
    setLoading(true);
    try {
      const next = await api<InstagramData>("/api/instagram", { signal: ctrl.signal });
      if (ctrl.signal.aborted) return;
      setData(next);
      setError(null);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setError(messageOf(e));
    }
    setLoading(false);
  }, []);

  // Polling: 60 s normally, 5 s while something is processing.
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(timer);
      if (document.hidden) return;
      void refresh();
      timer = setInterval(
        () => void refresh(),
        hasProcessing ? FAST_POLL_MS : SLOW_POLL_MS,
      );
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", start);
      inFlight.current?.abort();
    };
  }, [refresh, hasProcessing]);

  const handleDone: OnDone = useCallback((next, message) => {
    inFlight.current?.abort(); // an older answer must not replace this one
    setLoading(false);
    setData(next);
    setError(null);
    setAnnouncement(message);
  }, []);

  const signOut = async () => {
    setSignOutError(null);
    try {
      await api("/api/logout", { method: "POST" });
      window.location.assign("/login");
    } catch (e) {
      setSignOutError(messageOf(e));
    }
  };

  const accountErrors = data?.accounts.filter((a) => a.error) ?? [];

  return (
    <div className="page">
      <header className="top">
        <h1>Instagram queue</h1>
        <div className="top-actions">
          <Nav />
          <button type="button" className="text-button" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </header>

      <main>
        <div className="sr-only" role="status">
          {announcement}
        </div>

        {signOutError && (
          <p className="error-text" role="alert">
            {signOutError}
          </p>
        )}

        {accountErrors.length > 0 && (
          <div className="banner banner-error" role="alert">
            {accountErrors.map((a) => (
              <p key={a.id}>
                <strong>{a.username ? `@${a.username}` : "An access key"}:</strong> {a.error}
              </p>
            ))}
          </div>
        )}

        {data?.demo && (
          <p className="banner">
            <strong>Sample data.</strong> Actions are simulated and nothing is posted.
          </p>
        )}

        {error && (
          <div className="banner banner-error" role="alert">
            <p>{data ? `${error} Showing the last data read.` : error}</p>
            <button
              type="button"
              className="button"
              disabled={loading}
              onClick={() => void refresh()}
            >
              {loading ? "Retrying" : "Retry"}
            </button>
          </div>
        )}

        {!data && !error && (
          <p className="loading" role="status">
            Loading
          </p>
        )}

        {data && (
          <>
            <SetupNotice setup={data.setup} />
            <Unmatched data={data} onDone={handleDone} />
            <AddVideo data={data} onDone={handleDone} />
            <Queue data={data} onDone={handleDone} />
            <Accounts data={data} onDone={handleDone} />
          </>
        )}
      </main>
    </div>
  );
}
