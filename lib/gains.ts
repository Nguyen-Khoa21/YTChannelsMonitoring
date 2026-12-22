import type { Counts, Snapshot } from "./types";

export type RangeKey = "today" | "7d" | "28d" | "all";

export const RANGES: { key: RangeKey; label: string; days: number | null }[] = [
  { key: "today", label: "Today", days: 1 },
  { key: "7d", label: "7 days", days: 7 },
  { key: "28d", label: "28 days", days: 28 },
  { key: "all", label: "Since added", days: null },
];

export type Gains = {
  subs: number | null;
  views: number | null;
  likes: number | null;
  /** The day counting really starts, which is later than asked for on new channels. */
  since: string | null;
  /** True when there is less history than the range asks for. */
  partial: boolean;
};

export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const diff = (now: number | null, then: number | null) =>
  now === null || then === null ? null : now - then;

/**
 * Current numbers minus the baseline: the closing reading of the last saved day
 * before the range, or the very first reading when the channel is newer than that.
 */
export function gains(
  counts: Counts,
  history: Snapshot[],
  today: string,
  range: RangeKey,
): Gains {
  if (history.length === 0) {
    return { subs: null, views: null, likes: null, since: null, partial: true };
  }
  const days = RANGES.find((r) => r.key === range)!.days;
  const start = days === null ? null : shiftDate(today, -(days - 1));
  const before = start === null ? undefined : history.findLast((s) => s.date < start);
  const base = before ? before.last : history[0].first;
  return {
    subs: diff(counts.subs, base.subs),
    views: diff(counts.views, base.views),
    likes: diff(counts.likes, base.likes),
    since: before ? shiftDate(before.date, 1) : history[0].date,
    partial: start !== null && !before,
  };
}
