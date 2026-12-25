import { describe, expect, it } from "vitest";
import { buildSeries, period, runningTotals, totals } from "@/components/series";
import type { ChannelStats, Counts } from "@/lib/types";

const c = (n: number): Counts => ({ subs: n, views: n * 10, likes: n * 2 });
const TODAY = "2026-01-10";

const channel = (id: string, days: [string, number, number][], now: number) =>
  ({
    id,
    title: id,
    counts: c(now),
    history: days.map(([date, first, last]) => ({ date, first: c(first), last: c(last) })),
  }) as ChannelStats;

const a = channel("a", [["2026-01-08", 1, 3], ["2026-01-09", 4, 10], [TODAY, 11, 12]], 15);
const addedToday = channel("b", [[TODAY, 7, 7]], 9);

describe("yesterday", () => {
  it("charts the week that ends yesterday", () => {
    const { bins } = buildSeries([a], "subs", TODAY, "yesterday");
    expect(bins).toHaveLength(7);
    expect(bins.at(-1)).toMatchObject({ key: "2026-01-09", title: "Yesterday, 9 Jan", total: 7 });
    expect(buildSeries([a], "subs", TODAY, "today").bins.at(-1)).toMatchObject({ title: "Today, 10 Jan", total: 5 });
  });

  it("stops the sparkline at yesterday's close", () => {
    expect(runningTotals(a, "subs", TODAY, "yesterday")).toEqual([3, 10]);
    expect(runningTotals(a, "subs", TODAY, "today")).toEqual([10, 15]);
  });

  it("keeps current totals, and says which channels the gain leaves out", () => {
    const sum = totals([a, addedToday], TODAY, "yesterday");
    expect(sum).toMatchObject({ subs: 24, gain: { subs: 7, views: 70 }, period: "yesterday" });
    expect(sum.notes).toEqual(["1 channel has no reading for yesterday, so the gains leave it out."]);
  });

  it("names both ends when earlier days are missing", () => {
    expect(period("2026-01-09", TODAY, "yesterday")).toBe("yesterday");
    expect(period("2026-01-07", TODAY, "yesterday")).toBe("from 7 Jan to 9 Jan");
    expect(period(TODAY, TODAY, "today")).toBe("today");
  });
});
