import { number } from "@/lib/format";

const W = 280;
const H = 44;
const PAD = 6;

export function Sparkline({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return <p className="note spark-empty">No {label.toLowerCase()} trend yet</p>;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const x = (i: number) => PAD + (i / (values.length - 1)) * (W - PAD * 2);
  const y = (v: number) => (hi === lo ? H / 2 : PAD + ((hi - v) / (hi - lo)) * (H - PAD * 2));
  const last = values.length - 1;
  return (
    <div
      className="spark"
      role="img"
      aria-label={`${label} went from ${number(values[0])} to ${number(values[last])}`}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <polyline points={values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} vectorEffect="non-scaling-stroke" />
      </svg>
      <span
        className="spark-dot"
        style={{ left: `${(x(last) / W) * 100}%`, top: `${(y(values[last]) / H) * 100}%` }}
      />
    </div>
  );
}
