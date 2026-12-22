"use client";

import { useId, useState } from "react";
import { api, messageOf } from "@/components/api";
import type { InstagramData } from "@/lib/instagram/types";
import { jsonRequest, type OnDone } from "./shared";

const DATE_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Which Instagram account each YouTube channel posts to. */
export function Accounts({ data, onDone }: { data: InstagramData; onDone: OnDone }) {
  return (
    <section className="panel ig-section" aria-labelledby="accounts-title">
      <div>
        <h2 id="accounts-title">Accounts</h2>
        <p className="note">Choose where each channel&apos;s videos are posted.</p>
      </div>
      {data.channels.length === 0 ? (
        <p className="note">Add a channel on the Channels page first.</p>
      ) : (
        <ul className="ig-list">
          {data.channels.map((channel) => (
            <AccountRow key={channel.id} channel={channel} data={data} onDone={onDone} />
          ))}
        </ul>
      )}
    </section>
  );
}

function AccountRow({
  channel,
  data,
  onDone,
}: {
  channel: InstagramData["channels"][number];
  data: InstagramData;
  onDone: OnDone;
}) {
  const selectId = useId();
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const link = data.links.find((l) => l.channelId === channel.id);
  const connected = !link || data.accounts.some((a) => a.id === link.accountId);

  const choose = async (accountId: string) => {
    setSaving(accountId);
    setError(null);
    try {
      const next = await api<InstagramData>(
        "/api/instagram/links",
        jsonRequest("PUT", { channelId: channel.id, accountId: accountId || null }),
      );
      const username = next.links.find((l) => l.channelId === channel.id)?.username;
      onDone(
        next,
        username ? `${channel.title} now posts to @${username}.` : `${channel.title} no longer posts to Instagram.`,
      );
    } catch (e) {
      setError(messageOf(e));
    }
    setSaving(null);
  };

  return (
    <li className="ig-row ig-account">
      <label htmlFor={selectId} className="ig-name">{channel.title}</label>
      <select
        id={selectId}
        className="ig-select"
        value={saving ?? link?.accountId ?? ""}
        disabled={saving !== null}
        onChange={(e) => void choose(e.target.value)}
      >
        <option value="">Don&apos;t post</option>
        {link && !connected && (
          <option value={link.accountId}>@{link.username} (not connected)</option>
        )}
        {data.accounts.filter((a) => a.username).map((a) => (
          <option key={a.id} value={a.id}>@{a.username}</option>
        ))}
      </select>
      {link && (
        <p className="note">
          {connected
            ? `Posts videos published after ${DATE_TIME.format(new Date(link.linkedAt))}.`
            : `Nothing can be posted: @${link.username} has no access key in INSTAGRAM_TOKENS.`}
        </p>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
    </li>
  );
}
