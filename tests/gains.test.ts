import { describe, expect, it } from "vitest";
import { gains, shiftDate } from "@/lib/gains";
import { todayDate } from "@/lib/time";
import type { Counts, Snapshot } from "@/lib/types";

const c = (n: number): Counts => ({ subs: n, views: n * 10, likes: n * 2 });
const day = (date: string, first: number, last = first): Snapshot => ({ date, first: c(first), last: c(last) });

describe("gains", () => {
  const history = [day("2026-01-01", 1, 5), day("2026-01-09", 6, 10), day("2026-01-10", 11, 12)];

  it("counts today from yesterday's closing numbers", () => {
    expect(gains(c(15), history, "2026-01-10", "today")).toEqual({
      subs: 5, views: 50, likes: 10, since: "2026-01-10", partial: false,
    });
  });

  it("reaches back to the last saved day when days are missing", () => {
    expect(gains(c(15), history, "2026-01-10", "7d")).toMatchObject({ subs: 10, since: "2026-01-02", partial: false });
  });

  it("starts from the first reading when the channel is newer than the range", () => {
    expect(gains(c(15), history, "2026-01-10", "28d")).toMatchObject({ subs: 14, since: "2026-01-01", partial: true });
    expect(gains(c(15), history, "2026-01-10", "all")).toMatchObject({ subs: 14, since: "2026-01-01", partial: false });
  });

  it("starts a channel added today at zero", () => {
    expect(gains(c(7), [day("2026-01-10", 7)], "2026-01-10", "today")).toMatchObject({ subs: 0, partial: true });
  });

  it("counts yesterday between two closing readings, whatever today brings", () => {
    expect(gains(c(15), history, "2026-01-10", "yesterday")).toEqual({
      subs: 5, views: 50, likes: 10, since: "2026-01-02", partial: false,
    });
    const daily = [day("2026-01-08", 1, 3), day("2026-01-09", 4, 10), day("2026-01-10", 11, 12)];
    expect(gains(c(99), daily, "2026-01-10", "yesterday")).toMatchObject({ subs: 7, since: "2026-01-09" });
  });

  it("starts a channel added yesterday from its first reading", () => {
    const added = [day("2026-01-09", 6, 10), day("2026-01-10", 11, 12)];
    expect(gains(c(15), added, "2026-01-10", "yesterday")).toMatchObject({ subs: 4, since: "2026-01-09", partial: true });
  });

  it("has no gain for yesterday without a reading that day", () => {
    for (const saved of [[day("2026-01-10", 7)], [day("2026-01-07", 1, 5), day("2026-01-10", 7)]]) {
      expect(gains(c(9), saved, "2026-01-10", "yesterday")).toMatchObject({ subs: null, views: null, since: null });
    }
  });

  it("leaves unknown numbers unknown, and allows losses", () => {
    const base = [{ date: "2026-01-01", first: c(9), last: { ...c(9), subs: null } }];
    expect(gains({ subs: 3, views: 1, likes: null }, base, "2026-01-02", "today")).toMatchObject({
      subs: null, views: -89, likes: null,
    });
    expect(gains(c(1), [], "2026-01-01", "7d").subs).toBeNull();
  });

  it("shifts dates across months and leap days", () => {
    expect(shiftDate("2028-03-01", -1)).toBe("2028-02-29");
    expect(shiftDate("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("todayDate", () => {
  it("uses the dashboard's timezone", () => {
    const at = new Date("2026-01-01T17:30:00Z");
    expect(todayDate(at, "Asia/Ho_Chi_Minh")).toBe("2026-01-02");
    expect(todayDate(at, "UTC")).toBe("2026-01-01");
  });

  it("names the setting when the timezone is wrong", () => {
    expect(() => todayDate(new Date(), "Mars/Base")).toThrow(/DASHBOARD_TIMEZONE/);
  });
});
