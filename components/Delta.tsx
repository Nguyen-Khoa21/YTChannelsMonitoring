import { signed } from "@/lib/format";

export function Delta({ value, period }: { value: number | null; period?: string }) {
  if (value === null) return <span className="delta">No gain data yet</span>;
  if (value === 0) return <span className="delta">No change{period ? ` ${period}` : ""}</span>;
  return (
    <span className="delta">
      <span className={value > 0 ? "delta-up" : "delta-down"}>
        <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true">
          <path d={value > 0 ? "M4.5 1 8.5 8h-8z" : "M4.5 8 .5 1h8z"} fill="currentColor" />
        </svg>
        {signed(value)}
      </span>
      {period ? ` ${period}` : ""}
    </span>
  );
}
