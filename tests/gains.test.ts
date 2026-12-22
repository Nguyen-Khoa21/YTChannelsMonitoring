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
