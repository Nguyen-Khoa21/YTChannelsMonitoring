import { signed } from "@/lib/format";

const MAX = 8;

/** Which channel the gain came from. Bars share one baseline, so losses run left of it. */
export function ChannelBars({ rows }: { rows: { id: string; name: string; value: number | null }[] }) {
  const sorted = [...rows].sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
  const shown = sorted.slice(0, MAX);
  const values = shown.map((r) => r.value ?? 0);
  const lo = Math.min(0, ...values);
  const span = Math.max(0, ...values) - lo || 1;
  const zero = (-lo / span) * 100;

  return (
    <>
      <ul className="bars">
        {shown.map((r) => {
          const size = (Math.abs(r.value ?? 0) / span) * 100;
          return (
            <li key={r.id} className="bar-row">
              <span className="bar-name" title={r.name}>{r.name}</span>
              <span className="bar-value">
                {r.value === null ? "No data" : r.value === 0 ? "0" : signed(r.value)}
              </span>
              <span className="bar-track" aria-hidden="true">
                <span className="bar-zero" style={{ left: `${zero}%` }} />
                {r.value ? (
                  <span
                    className={r.value > 0 ? "bar bar-gain" : "bar bar-loss"}
                    style={{ width: `${size}%`, left: `${r.value > 0 ? zero : zero - size}%` }}
                  />
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      {sorted.length > MAX && (
        <p className="note">{sorted.length - MAX} more channels are in the table.</p>
      )}
    </>
  );
}
