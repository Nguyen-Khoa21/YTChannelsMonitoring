import { SetupError } from "./store";

export const DEFAULT_TIMEZONE = "Asia/Ho_Chi_Minh";

/** Today as YYYY-MM-DD in the dashboard's timezone. */
export function todayDate(
  now: Date = new Date(),
  timeZone: string = process.env.DASHBOARD_TIMEZONE?.trim() || DEFAULT_TIMEZONE,
): string {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    throw new SetupError(
      `DASHBOARD_TIMEZONE is not a known timezone. Use a name like ${DEFAULT_TIMEZONE}.`,
    );
  }
  const parts = Object.fromEntries(format.formatToParts(now).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
