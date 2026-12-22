"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { axisNumber, signed } from "@/lib/format";
import type { Bin } from "./series";

const HEIGHT = 232;
const TOP = 12;
const BOTTOM = 28;
const TOOLTIP = 208;
const MAX_ROWS = 6;

function ticksFor(values: number[]): number[] {
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const raw = Math.max(1, (hi - lo) / 4);
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw)!;
  const from = Math.floor(lo / step);
  const to = Math.max(Math.ceil(hi / step), from + 1);
  return Array.from({ length: to - from + 1 }, (_, i) => (from + i) * step);
}

/** Square at the baseline, 4px rounded at the data end, for gains and losses alike. */
function columnPath(x: number, w: number, zero: number, end: number): string {
  const r = Math.min(4, w / 2, Math.abs(end - zero));
  const s = end < zero ? 1 : -1;
  return `M${x} ${zero}V${end + s * r}Q${x} ${end} ${x + r} ${end}H${x + w - r}Q${x + w} ${end} ${x + w} ${end + s * r}V${zero}Z`;
}

export function ColumnChart({
  bins,
  names,
  label,
  highlightLast,
}: {
  bins: Bin[];
  names: string[];
  label: string;
  highlightLast: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const active = picked !== null && picked < bins.length ? picked : null;
  const ticks = ticksFor(bins.flatMap((b) => (b.total === null ? [] : [b.total])));
  const useCompact = ticks.some((t) => Math.abs(t) >= 10_000);
  const tickText = ticks.map((t) => axisNumber(t, useCompact));
  const left = Math.max(...tickText.map((t) => t.length)) * 7 + 12;
  const plot = Math.max(0, width - left);
  const band = plot / bins.length;
  const bar = Math.min(24, Math.max(2, band - Math.max(2, band * 0.3)));
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const y = (v: number) => TOP + ((hi - v) / (hi - lo)) * (HEIGHT - TOP - BOTTOM);
  const center = (i: number) => left + band * (i + 0.5);
  // Dates count back from today so the newest column is always named.
  const every = Math.max(1, Math.ceil(54 / (band || 1)));

  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left - left;
    if (band > 0) setPicked(Math.min(bins.length - 1, Math.max(0, Math.floor(x / band))));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const last = bins.length - 1;
    const at = active ?? last;
    const next =
      e.key === "ArrowLeft" ? Math.max(0, at - 1)
      : e.key === "ArrowRight" ? Math.min(last, at + 1)
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : e.key === "Escape" ? null
      : undefined;
    if (next === undefined) return;
    e.preventDefault();
    setPicked(next);
  };

  const bin = active === null ? null : bins[active];
  const rows = bin
    ? bin.parts
        .map((value, i) => ({ name: names[i], value, i }))
        .filter((r): r is { name: string; value: number; i: number } => r.value !== null)
        .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
    : [];
  const x = active === null ? 0 : center(active);
  const wanted = x < left + plot / 2 ? x + band / 2 + 8 : x - band / 2 - 8 - TOOLTIP;

  return (
    <div
      ref={box}
      className="chart"
      style={{ height: HEIGHT }}
      tabIndex={0}
      role="group"
      aria-roledescription="chart"
      aria-label={`${label}. Use the left and right arrow keys to read each column.`}
      onPointerMove={pick}
      onPointerDown={pick}
      onPointerLeave={(e) => e.pointerType === "mouse" && setPicked(null)}
      onFocus={(e) => {
        if (e.currentTarget.matches(":focus-visible")) setPicked((p) => p ?? bins.length - 1);
      }}
      onBlur={() => setPicked(null)}
      onKeyDown={onKeyDown}
    >
      {width > 0 && (
        <svg width={width} height={HEIGHT} aria-hidden="true">
          {active !== null && (
            <rect className="chart-band" x={left + band * active} y={TOP} width={band} height={HEIGHT - TOP - BOTTOM} />
          )}
          {ticks.map((t, i) => (
            <g key={t}>
              <line className={t === 0 ? "chart-zero" : "chart-grid"} x1={left} x2={width} y1={Math.round(y(t)) + 0.5} y2={Math.round(y(t)) + 0.5} />
              <text className="chart-text" x={left - 8} y={y(t)} dy="0.32em" textAnchor="end">
                {tickText[i]}
              </text>
            </g>
          ))}
          {bins.map((b, i) =>
            b.total ? (
              <path
                key={b.key}
                className={highlightLast && i < bins.length - 1 ? "chart-column chart-column-context" : "chart-column"}
                d={columnPath(center(i) - bar / 2, bar, y(0), y(b.total))}
              />
            ) : null,
          )}
          {bins.map((b, i) => {
            if ((bins.length - 1 - i) % every !== 0) return null;
            const atEdge = center(i) + 22 > width;
            const beforeStart = center(i) - 22 < 0;
            return (
              <text
                key={b.key}
                className="chart-text"
                x={atEdge ? width : beforeStart ? 0 : center(i)}
                y={HEIGHT - 8}
                textAnchor={atEdge ? "end" : beforeStart ? "start" : "middle"}
              >
                {b.label}
              </text>
            );
          })}
        </svg>
      )}
      <div className="sr-only" aria-live="polite">
        {bin ? `${bin.title}: ${bin.total === null ? "no reading" : signed(bin.total)}` : ""}
      </div>
      {bin && width > 0 && (
        <div
          className="tooltip"
          aria-hidden="true"
          style={{ width: TOOLTIP, left: Math.max(0, Math.min(width - TOOLTIP, wanted)) }}
        >
          <div className="tooltip-title">{bin.title}</div>
          <div className="tooltip-total">
            {bin.total === null ? "No reading" : bin.total === 0 ? "No change" : signed(bin.total)}
          </div>
          {names.length > 1 &&
            rows.slice(0, MAX_ROWS).map((r) => (
              <div key={r.i} className="tooltip-row">
                <strong>{signed(r.value)}</strong>
                <span>{r.name}</span>
              </div>
            ))}
          {names.length > 1 && rows.length > MAX_ROWS && (
            <div className="tooltip-row">
              <span>{rows.length - MAX_ROWS} more in the table</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
