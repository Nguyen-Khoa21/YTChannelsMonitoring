import type { Counts, Snapshot } from "./types";

export type RangeKey = "today" | "yesterday" | "7d" | "28d" | "all";

export const RANGES: { key: RangeKey; label: string; days: number | null }[] = [
  { key: "today", label: "Today", days: 1 },
  { key: "yesterday", label: "Yesterday", days: 1 },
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

/** First and last day of a range, both included. "Since added" has no fixed first day. */
export function rangeDates(today: string, range: RangeKey): { start: string | null; end: string } {
  const days = RANGES.find((r) => r.key === range)!.days;
  const end = range === "yesterday" ? shiftDate(today, -1) : today;
  return { start: days === null ? null : shiftDate(end, -(days - 1)), end };
}

const diff = (now: number | null, then: number | null) =>
  now === null || then === null ? null : now - then;

/**
 * Numbers at the end of the range minus the baseline: the closing reading of the last
 * saved day before the range, or the very first reading when the channel is newer than
 * that. A range ending today uses the current numbers; one ending earlier needs a saved
 * reading for its last day.
 */
export function gains(
  counts: Counts,
  history: Snapshot[],
  today: string,
  range: RangeKey,
): Gains {
  const { start, end } = rangeDates(today, range);
  const closing = end === today ? counts : history.find((s) => s.date === end)?.last;
  if (history.length === 0 || !closing) {
    return { subs: null, views: null, likes: null, since: null, partial: true };
  }
  const before = start === null ? undefined : history.findLast((s) => s.date < start);
  const base = before ? before.last : history[0].first;
  return {
    subs: diff(closing.subs, base.subs),
    views: diff(closing.views, base.views),
    likes: diff(closing.likes, base.likes),
    since: before ? shiftDate(before.date, 1) : history[0].date,
    partial: start !== null && !before,
  };
}
