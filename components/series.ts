import type { Metric } from "@/lib/format";
import { day } from "@/lib/format";
import { gains, RANGES, rangeDates, shiftDate, type Gains, type RangeKey } from "@/lib/gains";
import type { ChannelStats } from "@/lib/types";

export type Bin = {
  key: string;
  /** Axis label. */
  label: string;
  /** Tooltip and table label. */
  title: string;
  total: number | null;
  /** Same order as the channels passed in. */
  parts: (number | null)[];
};

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

const addUp = (values: (number | null)[]): number | null => {
  const known = values.filter((v): v is number => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};

export const sum = addUp;

/** Gain on each day that has a reading; days without one are absent. */
function dailyGains(channel: ChannelStats, metric: Metric, today: string): Map<string, number> {
  const out = new Map<string, number>();
  let previous: number | null = null;
  const days = channel.history.map((s) =>
    s.date === today ? { ...s, last: channel.counts } : s,
  );
  for (const s of days) {
    const from: number | null = previous ?? s.first[metric];
    const to = s.last[metric];
    if (from !== null && to !== null) out.set(s.date, to - from);
    if (to !== null) previous = to;
  }
  return out;
}

export type Series = { bins: Bin[]; binDays: number };

/** "Today" and "Yesterday" keep a week on screen for context. Long spans are grouped so columns stay readable. */
export function buildSeries(
  channels: ChannelStats[],
  metric: Metric,
  today: string,
  range: RangeKey,
): Series {
  const asked = RANGES.find((r) => r.key === range)!.days;
  const firstDates = channels.flatMap((c) => (c.history[0] ? [c.history[0].date] : []));
  const earliest = firstDates.length ? firstDates.sort()[0] : today;
  const span =
    asked === null ? Math.max(7, daysBetween(earliest, today) + 1) : Math.max(7, asked);
  const binDays = span <= 42 ? 1 : span <= 300 ? 7 : 28;
  const count = Math.ceil(span / binDays);
  const { end: lastDay } = rangeDates(today, range);
  const daily = channels.map((c) => dailyGains(c, metric, today));

  const bins = Array.from({ length: count }, (_, i): Bin => {
    const end = shiftDate(lastDay, -(count - 1 - i) * binDays);
    const start = shiftDate(end, -(binDays - 1));
    const parts = daily.map((days) =>
      addUp(Array.from({ length: binDays }, (_, d) => days.get(shiftDate(start, d)) ?? null)),
    );
    return {
      key: end,
      label: day(start),
      title:
        binDays > 1
          ? `${day(start, today)} to ${day(end, today)}`
          : end === today
            ? `Today, ${day(end)}`
            : end === shiftDate(today, -1)
              ? `Yesterday, ${day(end, today)}`
              : day(end, today),
      total: addUp(parts),
      parts,
    };
  });
  return { bins, binDays };
}

/** Running totals for a card's sparkline, starting from the range's baseline. */
export function runningTotals(
  channel: ChannelStats,
  metric: Metric,
  today: string,
  range: RangeKey,
): number[] {
  const { history, counts } = channel;
  if (!history.length) return [];
  const { start: asked, end } = rangeDates(today, range);
  const start = asked ?? history[0].date;
  const before = history.findLast((s) => s.date < start);
  const inside = history.filter((s) => s.date >= start && s.date <= end && s.date < today);
  return [
    (before ? before.last : history[0].first)[metric],
    ...inside.map((s) => s.last[metric]),
    ...(end === today ? [counts[metric]] : []),
  ].filter((v): v is number => v !== null);
}

/** Says what a gain is measured over, using the real start when it differs from the range. */
export function period(since: string | null, today: string, range: RangeKey): string {
  const asked = RANGES.find((r) => r.key === range)!.days;
  if (asked === null) return since ? `since ${day(since, today)}` : "";
  const { start, end } = rangeDates(today, range);
  if (since && since !== start) {
    return end === today ? `since ${day(since, today)}` : `from ${day(since, today)} to ${day(end, today)}`;
  }
  return asked === 1 ? range : `in ${asked} days`;
}

export type Totals = {
  subs: number | null;
  views: number | null;
  likes: number | null;
  gain: Record<Metric, number | null>;
  period: string;
  /** Explains anything that keeps the totals from being like for like. */
  notes: string[];
};

export function totals(channels: ChannelStats[], today: string, range: RangeKey): Totals {
  const all: Gains[] = channels.map((c) => gains(c.counts, c.history, today, range));
  const asked = RANGES.find((r) => r.key === range)!.days;
  const starts = [...new Set(all.flatMap((g) => (g.since ? [g.since] : [])))].sort();
  const notes: string[] = [];

  const short = channels.filter((_, i) => all[i].partial && all[i].since);
  if (starts.length > 1 && short.length) {
    const newest = all.flatMap((g) => (g.partial && g.since ? [g.since] : [])).sort().at(-1)!;
    notes.push(
      short.length === 1
        ? `${short[0].title} is only counted since ${day(newest, today)}.`
        : `${short.length} channels have shorter history, the newest since ${day(newest, today)}.`,
    );
  }
  const unread = range === "yesterday" ? all.filter((g) => !g.since).length : 0;
  if (unread) {
    notes.push(
      `${unread} ${unread === 1 ? "channel has" : "channels have"} no reading for yesterday, so the gains leave ${unread === 1 ? "it" : "them"} out.`,
    );
  }
  const hidden = channels.filter((c) => c.counts.subs === null).length;
  if (hidden) {
    notes.push(
      `${hidden} ${hidden === 1 ? "channel hides its" : "channels hide their"} subscribers, so the total leaves ${hidden === 1 ? "it" : "them"} out.`,
    );
  }

  const label =
    starts.length === 1
      ? period(starts[0], today, range)
      : asked === null
        ? "since added"
        : asked === 1
          ? range
          : `in ${asked} days`;

  return {
    subs: addUp(channels.map((c) => c.counts.subs)),
    views: addUp(channels.map((c) => c.counts.views)),
    likes: addUp(channels.map((c) => c.counts.likes)),
    gain: {
      subs: addUp(all.map((g) => g.subs)),
      views: addUp(all.map((g) => g.views)),
      likes: addUp(all.map((g) => g.likes)),
    },
    period: label,
    notes,
  };
}
