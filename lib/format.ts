import type { Counts } from "./types";

export type Metric = keyof Counts;

export const METRICS: { key: Metric; label: string }[] = [
  { key: "subs", label: "Subscribers" },
  { key: "views", label: "Views" },
  { key: "likes", label: "Likes" },
];

/** Shown when YouTube gives no number, so a gap never reads as zero. */
export const MISSING: Record<Metric, string> = {
  subs: "Hidden",
  views: "Unavailable",
  likes: "Unavailable",
};

const full = new Intl.NumberFormat("en-US");
const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const axis = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const MINUS = "\u2212";

export const fullNumber = (n: number) => full.format(n).replace("-", MINUS);

/** In full below a million, so small daily changes stay visible. */
export const number = (n: number) =>
  Math.abs(n) < 1_000_000 ? fullNumber(n) : compact.format(n).replace("-", MINUS);

export const signed = (n: number) => (n > 0 ? `+${number(n)}` : number(n));

/** One style per axis: compact once any tick reaches 10,000. */
export const axisNumber = (n: number, useCompact: boolean) =>
  (useCompact ? axis.format(n) : full.format(n)).replace("-", MINUS);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-22" -> "22 Dec". The year is added only when it differs from `today`. */
export function day(date: string, today?: string): string {
  const [y, m, d] = date.slice(0, 10).split("-");
  const text = `${Number(d)} ${MONTHS[Number(m) - 1]}`;
  return today && today.slice(0, 4) !== y ? `${text} ${y}` : text;
}

export function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${number(n)} ${n === 1 ? one : many}`;
